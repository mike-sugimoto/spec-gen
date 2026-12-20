import fs from 'node:fs';
import path from 'node:path';
import { featureDirs, loadCatalog, loadProject, SgError } from '../lib/project.js';
import { ensureDir, exists, readText, readYaml, withLock, writeText, writeYaml } from '../lib/fsutil.js';
import { estimateTokens, fmtTokens } from '../lib/tokens.js';
import { validateCatalog } from './feature.js';
import { tr } from '../lib/locale.js';

// `spec-gen catalog plan [--json]`   decide how /sg-plan survey merges the per-lens extracts into features.yaml:
//                                    one sg-catalog-integrator (single), or one per shard in parallel (sharded)
// `spec-gen catalog merge [--json]`  combine the shard catalogs (survey/catalog-parts/*.yaml) into features.yaml,
//                                    give IDs, and list what the final integrator pass must settle
//                                    (survey/merge-candidates.md: duplicate candidates, document rows no feature took)
//
// Sharding (deterministic): code lenses (code, code-*, design-*) are packed into shards by estimated tokens. A row of a
// document lens goes to every shard whose extracts or module designs cite the same `ev:src:SRC-xxx#anchor` (the design
// writers fill 「資料での記載」 with those anchors); rows no shard cites go to `docs` shards (docs-only candidates).
// Only a new catalog is built this way: once features are scaffolded, the catalog is updated incrementally.

const PARTS = (p) => path.join(p.ws, 'survey', 'catalog-parts');
const EXTRACTS = (p) => path.join(p.ws, 'survey', 'extracts');
const CANDIDATES = (p) => path.join(p.ws, 'survey', 'merge-candidates.md');
const ROW_RE = /^\|\s*\d+\s*\|/;
const ANCHOR_RE = /ev:src:(SRC-\d+#[^\s`'",\])|]+)/g;
const M_RE = /\bM-\d{3,}\b/g;

export async function run(_cmd, { positionals, flags }) {
  const p = loadProject();
  const [sub] = positionals;
  if (sub === 'plan') return withLock(path.join(p.locks, 'catalog'), () => plan(p, flags));
  if (sub === 'merge') return withLock(path.join(p.locks, 'catalog'), () => merge(p, flags));
  throw new SgError('usage: spec-gen catalog plan [--json] | catalog merge [--json]');
}

export const isCodeLens = (lens) => lens === 'code' || /^(code|design)-/.test(lens);

/** survey/extracts/*.md (README.md is the skip log), with lens, tokens and table rows. */
export function loadExtracts(p) {
  const dir = EXTRACTS(p);
  if (!exists(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md') && f !== 'README.md')
    .sort()
    .map((f) => {
      const text = readText(path.join(dir, f));
      const lens = text.match(/^lens:\s*(\S+)/m)?.[1] ?? f.replace(/\.md$/, '');
      return { file: path.join(dir, f), lens, text, tokens: estimateTokens(text), rows: text.split('\n').filter((l) => ROW_RE.test(l.trim())).map((l) => l.trim()) };
    });
}

const anchorsIn = (text) => new Set([...String(text).matchAll(ANCHOR_RE)].map((m) => m[1]));

/** Pack items into groups of at most `budget` tokens, in order (an item over budget gets a group of its own). */
function pack(items, budget) {
  const groups = [];
  let cur = null;
  for (const it of items) {
    if (!cur || (cur.tokens + it.tokens > budget && cur.items.length)) {
      cur = { items: [], tokens: 0 };
      groups.push(cur);
    }
    cur.items.push(it);
    cur.tokens += it.tokens;
  }
  return groups;
}

export function planShards(p) {
  const budget = p.config.survey?.merge_max_tokens ?? 60000;
  const extracts = loadExtracts(p);
  const tokens = extracts.reduce((n, e) => n + e.tokens, 0);
  if (!extracts.length) throw new SgError('no extracts in survey/extracts/ (run the survey extract step first)');
  if (tokens <= budget) return { mode: 'single', tokens, budget, reason: 'the extracts fit one integrator' };
  if (loadCatalog(p).features.length) {
    return { mode: 'single', tokens, budget, reason: 'features.yaml already has features: update it incrementally (sharded merge builds a new catalog only)' };
  }
  const code = extracts.filter((e) => isCodeLens(e.lens));
  const docs = extracts.filter((e) => !isCodeLens(e.lens));
  if (!code.length) return { mode: 'single', tokens, budget, reason: 'no code lens to shard by (document lenses only)' };

  const designs = new Map(featureDirs(p, 'module').filter((m) => exists(m.spec)).map((m) => [m.id, readText(m.spec)]));
  // code extracts take at most 60% of a shard: the document rows matched to it fill the rest
  const shards = pack(code, Math.floor(budget * 0.6)).map((g, i) => {
    const text = g.items.map((e) => e.text).join('\n');
    const modules = [...new Set([...text.matchAll(M_RE), ...g.items.flatMap((e) => [...path.basename(e.file).matchAll(M_RE)])].map((m) => m[0]))].filter((id) => designs.has(id)).sort();
    const anchors = anchorsIn(text + modules.map((id) => designs.get(id)).join('\n'));
    return { id: `part-${String(i + 1).padStart(2, '0')}`, kind: 'code', extracts: g.items, modules, anchors, rows: [], tokens: g.tokens };
  });
  const unmatched = [];
  for (const e of docs) {
    for (const row of e.rows) {
      const refs = anchorsIn(row);
      const hit = shards.filter((s) => [...refs].some((a) => s.anchors.has(a)));
      for (const s of hit) s.rows.push({ lens: e.lens, row });
      if (!hit.length) unmatched.push({ lens: e.lens, row, tokens: estimateTokens(row) });
    }
  }
  for (const s of shards) s.tokens += estimateTokens(s.rows.map((r) => r.row).join('\n'));
  const docShards = pack(unmatched, budget).map((g, i) => ({
    id: `docs-${String(i + 1).padStart(2, '0')}`,
    kind: 'docs',
    extracts: [],
    modules: [],
    rows: g.items,
    tokens: g.tokens,
  }));
  return { mode: 'sharded', tokens, budget, shards: [...shards, ...docShards] };
}

function plan(p, flags) {
  const r = planShards(p);
  if (r.mode === 'sharded') {
    const dir = PARTS(p);
    fs.rmSync(dir, { recursive: true, force: true }); // a new plan: earlier parts no longer match
    ensureDir(dir);
    for (const s of r.shards) {
      s.input = p.rel(path.join(dir, `${s.id}.input.md`));
      s.output = p.rel(path.join(dir, `${s.id}.yaml`));
      writeText(path.join(dir, `${s.id}.input.md`), shardInput(p, s));
    }
  }
  const out = {
    mode: r.mode,
    tokens: r.tokens,
    budget: r.budget,
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.shards
      ? { shards: r.shards.map((s) => ({ id: s.id, kind: s.kind, input: s.input, output: s.output, extracts: s.extracts.map((e) => p.rel(e.file)), modules: s.modules, doc_rows: s.rows.length, tokens: s.tokens })) }
      : {}),
  };
  if (flags.json) console.log(JSON.stringify(out, null, 2));
  else if (r.mode === 'single') console.log(`single: ${fmtTokens(r.tokens)} tokens of extracts — ${r.reason}`);
  else {
    console.log(`sharded: ${fmtTokens(r.tokens)} tokens of extracts > ${fmtTokens(r.budget)} → ${out.shards.length} shard(s)`);
    for (const s of out.shards) console.log(`  ${s.id} ${s.kind.padEnd(4)} ${fmtTokens(s.tokens).padEnd(7)} extracts:${s.extracts.length} modules:${s.modules.join(',') || '-'} doc rows:${s.doc_rows}  → ${s.output}`);
  }
  return 0;
}

function shardInput(p, s) {
  const lines = [
    '---',
    `shard: ${s.id}`,
    `kind: ${s.kind}`,
    `output: ${s.output}`,
    `extracts: [${s.extracts.map((e) => p.rel(e.file)).join(', ')}]`,
    `modules: [${s.modules.join(', ')}]`,
    `doc_rows: ${s.rows.length}`,
    '---',
    '',
    `# ${tr('統合の入力', 'Merge input')}: ${s.id}`,
    '',
    s.kind === 'code'
      ? '<!-- Merge the extracts above (and the module designs) with the document rows below. The rows were matched to this shard\n     because they cite the same ev:src anchors as these extracts or modules. Write features without IDs to `output`. -->'
      : '<!-- Document rows that no code shard cites (docs-only candidates: unimplemented, retired, or named differently in code).\n     Write features without IDs to `output`; mark them basis: docs-only unless the row itself shows code. -->',
    '',
    tr('## 資料の行', '## Document rows'),
    '',
  ];
  if (!s.rows.length) lines.push(tr('（なし）', '(none)'));
  else {
    lines.push(tr('| 観点 | 元の行（# / 機能名 / 概要 / カテゴリ案 / 根拠 / 備考） |', '| Lens | Original row (# / feature / summary / category idea / evidence / notes) |'), '|---|---|');
    for (const r of s.rows) lines.push(`| ${r.lens} | ${r.row.replace(/^\||\|$/g, '').trim().replaceAll('|', tr('／', '/'))} |`);
  }
  return `${lines.join('\n')}\n`;
}

const normTitle = (t) => String(t ?? '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');

/** Combine shard catalogs, give IDs, and find what one final integrator pass must settle. */
export function mergeParts(parts, docRows) {
  const features = [];
  let n = 0;
  for (const part of parts) {
    for (const f of part.features ?? []) {
      const { id: _id, key: _key, ...rest } = f;
      features.push({ id: `F-${String(++n).padStart(3, '0')}`, ...rest, part: part.id });
    }
  }
  const pairs = new Map();
  const add = (a, b, why) => {
    if (a.id === b.id) return;
    const k = [a.id, b.id].sort().join(' ');
    if (!pairs.has(k)) pairs.set(k, { a: a.id < b.id ? a : b, b: a.id < b.id ? b : a, why: new Set() });
    pairs.get(k).why.add(why);
  };
  const by = (keyOf) => {
    const m = new Map();
    for (const f of features) for (const k of keyOf(f)) (m.get(k) ?? m.set(k, []).get(k)).push(f);
    return m;
  };
  for (const [u, fs] of by((f) => f.units ?? [])) for (let i = 1; i < fs.length; i++) add(fs[0], fs[i], `${tr('同じ入口', 'same entry point')} ${u}`);
  for (const [a, fs] of by((f) => anchorsIn((f.evidence ?? []).join(' ')))) {
    const parts = new Set(fs.map((f) => f.part));
    if (parts.size > 1) for (let i = 1; i < fs.length; i++) if (fs[i].part !== fs[0].part) add(fs[0], fs[i], `${tr('同じ資料', 'same document')} ${a}`);
  }
  for (const [t, fs] of by((f) => [normTitle(f.title)].filter(Boolean))) for (let i = 1; i < fs.length; i++) add(fs[0], fs[i], tr(`同じ名前「${fs[0].title}」`, `same name "${fs[0].title}"`));
  const cited = anchorsIn(features.map((f) => (f.evidence ?? []).join(' ')).join(' '));
  const unmatched = docRows.filter((r) => {
    const refs = anchorsIn(r.row);
    return refs.size && ![...refs].some((a) => cited.has(a));
  });
  return { features, duplicates: [...pairs.values()].map((x) => ({ a: x.a.id, b: x.b.id, why: [...x.why] })), unmatched };
}

function merge(p, flags) {
  const dir = PARTS(p);
  const files = exists(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.yaml')).sort() : [];
  if (!files.length) throw new SgError('no shard catalogs in survey/catalog-parts/*.yaml (run `spec-gen catalog plan` and the shard integrators first)');
  if (featureDirs(p, 'feature').length) throw new SgError('features are already scaffolded: update features.yaml incrementally instead of merging shards');
  const planned = fs.readdirSync(dir).filter((f) => f.endsWith('.input.md')).map((f) => f.replace(/\.input\.md$/, ''));
  const missing = planned.filter((id) => !files.includes(`${id}.yaml`));
  if (missing.length) throw new SgError(`shard catalog(s) not written yet: ${missing.join(', ')}`);
  const parts = files.map((f) => ({ id: f.replace(/\.yaml$/, ''), ...(readYaml(path.join(dir, f), { features: [] }) ?? { features: [] }) }));
  const docRows = loadExtracts(p).filter((e) => !isCodeLens(e.lens)).flatMap((e) => e.rows.map((row) => ({ lens: e.lens, row })));
  const r = mergeParts(parts, docRows);
  const replaced = loadCatalog(p).features.length;
  writeYaml(p.catalog, { features: r.features }, tr('# 機能一覧（SSOT）。`spec-gen catalog merge` が shard の結果から作成。sg-catalog-integrator が merge-candidates.md を解消し、人が承認する。', '# Feature catalog (SSOT). Built by `spec-gen catalog merge` from the shards; sg-catalog-integrator settles merge-candidates.md, then a human approves it.'));
  writeText(CANDIDATES(p), candidatesMd(r));
  const errors = validateCatalog({ features: r.features });
  const out = { features: r.features.length, parts: parts.length, duplicates: r.duplicates, unmatched_doc_rows: r.unmatched.length, replaced, errors, candidates: p.rel(CANDIDATES(p)) };
  if (flags.json) console.log(JSON.stringify(out, null, 2));
  else {
    console.log(`merged ${parts.length} shard(s) → ${r.features.length} feature(s) in ${p.rel(p.catalog)}${replaced ? ` (replaced ${replaced})` : ''}`);
    console.log(`  duplicate candidates: ${r.duplicates.length}, document rows no feature cites: ${r.unmatched.length} → ${out.candidates}`);
    for (const e of errors) console.log(`  ✖ ${e}`);
  }
  return errors.length ? 1 : 0;
}

function candidatesMd(r) {
  const out = [
    tr('# 統合の残り（catalog merge）', '# Left to settle (catalog merge)'),
    '',
    '<!-- sg-catalog-integrator: settle only these. Duplicates: fold the later ID into the earlier and delete it from',
    '     features.yaml (no feature is scaffolded yet). Rows: add to a feature (evidence) or make a docs-only feature. -->',
    '',
    tr('## 重複の候補', '## Possible duplicates'),
    '',
  ];
  if (!r.duplicates.length) out.push(tr('なし', 'None'));
  else out.push(tr('| 機能 A | 機能 B | 理由 |', '| Feature A | Feature B | Reason |'), '|---|---|---|', ...r.duplicates.map((d) => `| ${d.a} | ${d.b} | ${d.why.join(tr('、', ', '))} |`));
  out.push('', tr('## どの機能にも引用されていない資料の行', '## Document rows no feature cites'), '');
  if (!r.unmatched.length) out.push(tr('なし', 'None'));
  else out.push(tr('| 観点 | 元の行 |', '| Lens | Original row |'), '|---|---|', ...r.unmatched.map((u) => `| ${u.lens} | ${u.row.replace(/^\||\|$/g, '').trim().replaceAll('|', tr('／', '/'))} |`));
  return `${out.join('\n')}\n`;
}
