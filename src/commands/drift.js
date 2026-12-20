import path from 'node:path';
import { featureDirs, loadCatalog, loadItems, loadProject, loadRegistry, loadState, normalizeFeatureId, SgError } from '../lib/project.js';
import { exists, nowIso, readText, withLock, writeJson, writeText, writeYaml } from '../lib/fsutil.js';
import { exclusionFor, loadInventory, loadScope, modulesFor, NON_CODE_EXT, parseCodeRefs, parseRef, scanRoot } from '../lib/inventory.js';
import { changedLines, shiftLine, touchesRange } from '../lib/git.js';
import { UNIT_KINDS } from '../lib/inventory-patterns.js';
import { allFeatures, DRIFT_FILE, setFeatureStatus } from '../lib/features.js';
import { asBaseline, diffSnapshots, driftCount, loadBaseline, snapshotPath, takeSnapshot } from '../lib/snapshot.js';
import { codeRoots, sourcePath } from './source.js';
import { docStates, recordDocs } from '../lib/docbase.js';
import { EV_RE } from './check.js';
import { buildInventory, ignoreDir, langOf } from './code.js';
import { scaffoldModules } from './feature.js';
import { loadOutline, outlineIndex } from '../lib/outline.js';
import { tr } from '../lib/locale.js';
import { AREA, GROUP } from '../lib/outline.js';

// `spec-gen drift [--json]`            what changed in the code and the documents since their baselines, and what it affects
// `spec-gen drift apply [--all] [--only M-001,F-012,modules,outline,catalog]`
//                                      reopen only the affected work (or the part a human picked), then move the baseline forward
// `spec-gen drift accept`              adopt the current code and documents as the baseline without reopening anything
//
// Reopening rules (deterministic; /sg-plan's drift stage shows the report and asks the human first):
//   modules   done → revising (new cycle) when one of their files changed / was removed / was added
//   design    files that no module's paths cover → design.modules + modules_approved back to pending
//   catalog   new entry units, or removed units a feature lists → survey.coverage_review + catalog_approved pending
//   features  done → revising (new cycle) / approved → planned when plan.md or spec.md cites a changed part of the code
// Line level: when the baseline recorded a git HEAD for the root, a citation `ev:code:f#La-Lb` counts only if the
// changed lines overlap a..b; citations whose lines merely moved are renumbered in place (plan/spec/design.md,
// features.yaml). Whole-file citations, added/removed files, files uncommitted at the baseline and roots without
// git stay file level. Items in progress (drafting/reviewing/revising) are always judged file level and never rewritten.
// Documents (docs-snapshot.json, recorded when a source is digested): a changed document goes back to `registered` and
// init.documents to pending (re-read and confirmed in /sg-init); features citing it (`ev:src:SRC-xxx`) reopen like above,
// and the catalog is reopened when one exists. Websites are tracked through their `source fetch` snapshot.
// Outline: nodes of outline/outline.yaml whose `evidence` cites a changed document → outline.hypothesis (re-run the
// lenses of those documents) + outline.skeleton_approved pending, so the human reviews the skeleton before the catalog;
// outline/drift.md lists the documents and nodes (removed when outline.skeleton_approved is done).
// Each reopened item gets drift.md (the touched files / documents) for its writer; it is removed when the item is done again.
// When the catalog is reopened, survey/drift.md says why (new entry units, changed documents).
export async function run(_cmd, { positionals, flags }) {
  const p = loadProject();
  const [sub] = positionals;
  if (!sub || sub === 'status') return report(p, flags);
  if (sub === 'apply') return withLock(path.join(p.locks, 'drift'), () => apply(p, flags));
  if (sub === 'accept') return withLock(path.join(p.locks, 'drift'), () => accept(p));
  throw new SgError('usage: spec-gen drift [--json] | drift apply [--all] [--only <ids,modules,outline,catalog>] | drift accept');
}

function roots(p) {
  const rs = codeRoots(p);
  if (!rs.length) throw new SgError('no code source registered');
  const missing = rs.filter((r) => !exists(r.abs));
  if (missing.length) throw new SgError(`code source not found on this machine: ${missing.map((r) => r.id).join(', ')} (spec-gen source locate)`);
  return rs;
}

const isCodeFile = (file) => {
  const ext = file.includes('.') ? file.split('.').pop().toLowerCase() : '';
  return !!langOf(ext) && !NON_CODE_EXT.has(ext);
};
const key = (x) => `${x.root}\0${x.file}`;
// a code citation in Markdown (`ev:code:...`) or YAML (evidence: [ev:code:...])
const EV_CODE_ANY = /ev:code:([^\s`'",\])]+)/g;

/** Renumber the citations whose lines only moved; returns the new text and how many changed. */
export function remapText(text, classify) {
  let n = 0;
  const out = text.replace(EV_CODE_ANY, (whole, ref) => {
    const parsed = parseRef(ref);
    const c = classify(parsed);
    if (c?.effect !== 'shift') return whole;
    const a = shiftLine(c.h, parsed.a);
    const b = shiftLine(c.h, parsed.b);
    n++;
    return `ev:code:${parsed.root ? `${parsed.root}/` : ''}${parsed.file}#L${a}${b !== a ? `-L${b}` : ''}`;
  });
  return { text: out, n };
}

/** The full drift analysis. `all` treats every current file as changed (re-investigate everything). */
export function analyze(p, { all = false } = {}) {
  const rs = roots(p);
  const base = loadBaseline(p);
  const cur = takeSnapshot(rs, { prev: base, ignoreDir });
  const scope = loadScope(p);

  // documents: read sources whose content moved since they were digested
  const docs = docStates(p, sourcePath);
  const docsChanged = docs.filter((d) => (all ? d.state !== 'missing' : d.state === 'changed'));
  const changedIds = new Set(docsChanged.map((d) => d.s.id));

  const diff = !base && !all
    ? { added: [], removed: [], changed: [] } // no code baseline yet: only documents can drift
    : all
    ? {
        added: [],
        removed: [],
        changed: Object.entries(cur.roots).flatMap(([root, files]) => Object.keys(files).map((file) => ({ root, file }))).filter((x) => !exclusionFor(scope, x)),
      }
    : diffSnapshots(base, cur, scope);
  const kindOf = new Map([...diff.added.map((x) => [key(x), 'added']), ...diff.removed.map((x) => [key(x), 'removed']), ...diff.changed.map((x) => [key(x), 'changed'])]);
  const touched = [...diff.added, ...diff.removed, ...diff.changed];

  // modules: which module owns each touched file; added code files no module covers need a new partition
  const modules = loadItems(p, 'module');
  const moduleStatus = new Map(allFeatures(p, 'module').map((m) => [m.id, m.status]));
  const moduleHits = new Map();
  const unassigned = [];
  for (const f of touched) {
    const ms = modules.length ? modulesFor(modules, f) : [];
    for (const m of ms) moduleHits.set(m, [...(moduleHits.get(m) ?? []), f]);
    if (modules.length && !ms.length && kindOf.get(key(f)) === 'added' && isCodeFile(f.file)) unassigned.push(f);
  }

  // line level: the changed line ranges since the baseline commit, per root (git), else file level
  const level = {};
  const lines = {};
  for (const r of rs) {
    const g = !all && base?.git?.[r.id];
    const hunks = g ? changedLines(r.abs, g.head) : null;
    level[r.id] = hunks ? 'line' : 'file';
    if (hunks) lines[r.id] = { hunks, dirty: new Set(g.dirty ?? []) };
  }
  const hunksFor = (t) => {
    const l = lines[t.root];
    if (!l || kindOf.get(key(t)) !== 'changed' || l.dirty.has(t.file)) return null;
    return l.hunks.get(t.file) ?? null;
  };
  const byFile = new Map();
  for (const f of touched) byFile.set(f.file, [...(byFile.get(f.file) ?? []), f]);
  /** affects: the cited lines changed (or we cannot tell) / shift: only their position moved / none */
  const classify = (ref) => {
    const t = (byFile.get(ref.file) ?? []).find((x) => !ref.root || ref.root === x.root);
    if (!t) return null;
    const h = hunksFor(t);
    if (!h || ref.a === null || touchesRange(h, ref.a, ref.b)) return { t, effect: 'affects' };
    if (shiftLine(h, ref.a) !== ref.a || shiftLine(h, ref.b) !== ref.b) return { t, effect: 'shift', h };
    return { t, effect: 'none' };
  };
  const IN_FLIGHT = ['drafting', 'reviewing', 'revising'];

  // features: plan.md / spec.md cite a changed part of the code, or a changed document
  const featureHits = new Map();
  const srcRefs = (text) => [...text.matchAll(EV_RE)].filter((m) => m[1] === 'src').map((m) => m[2].split('#')[0]);
  const remap = [];
  const featStatus = new Map(allFeatures(p).map((f) => [f.id, f.status]));
  const moduleStatusById = new Map(allFeatures(p, 'module').map((m) => [m.id, m.status]));
  for (const fd of featureDirs(p, 'feature')) {
    const inFlight = IN_FLIGHT.includes(featStatus.get(fd.id));
    const hit = new Map();
    const srcHit = new Set();
    for (const file of [fd.plan, fd.spec]) {
      if (!exists(file)) continue;
      let shifted = 0;
      for (const id of srcRefs(readText(file))) if (changedIds.has(id)) srcHit.add(id);
      for (const ref of parseCodeRefs(readText(file))) {
        const c = classify(ref);
        if (!c) continue;
        if (c.effect === 'affects' || inFlight) hit.set(key(c.t), c.t);
        else if (c.effect === 'shift') shifted++;
      }
      if (shifted && !inFlight) remap.push({ id: fd.id, file, refs: shifted });
    }
    if (hit.size || srcHit.size) featureHits.set(fd.id, { files: [...hit.values()], sources: [...srcHit] });
  }
  // module designs and the catalog only need their moved citations renumbered (modules reopen by ownership above)
  for (const fd of featureDirs(p, 'module')) {
    if (IN_FLIGHT.includes(moduleStatusById.get(fd.id)) || !exists(fd.spec)) continue;
    const shifted = parseCodeRefs(readText(fd.spec)).filter((ref) => classify(ref)?.effect === 'shift').length;
    if (shifted) remap.push({ id: fd.id, file: fd.spec, refs: shifted });
  }
  if (exists(p.catalog)) {
    const shifted = [...readText(p.catalog).matchAll(EV_CODE_ANY)].filter((m) => classify(parseRef(m[1]))?.effect === 'shift').length;
    if (shifted) remap.push({ id: 'features.yaml', file: p.catalog, refs: shifted });
  }

  // entry units: rescan (read-only) and compare with the last inventory
  const old = loadInventory(p)?.units ?? null;
  let units = null;
  if (old && touched.length) {
    const fresh = rs.flatMap((r) => scanRoot(r, p.config, { langOf, ignoreDir }).units);
    const oldIds = new Set(old.map((u) => u.id));
    const newIds = new Set(fresh.map((u) => u.id));
    const catalog = loadCatalog(p).features;
    const listed = new Set(catalog.flatMap((f) => f.units ?? []));
    units = {
      added_entries: fresh.filter((u) => UNIT_KINDS[u.kind]?.entry && !oldIds.has(u.id) && !exclusionFor(scope, u)),
      removed: old.filter((u) => !newIds.has(u.id)),
    };
    units.removed_listed = units.removed.filter((u) => listed.has(u.id));
    units.has_catalog = catalog.length > 0;
  }

  // outline nodes (大項目 / 中項目) built on a changed document: the skeleton is reviewed again
  const outlineNodes = [];
  for (const [id, x] of outlineIndex(loadOutline(p))) {
    const cited = [...JSON.stringify(x.node.evidence ?? []).matchAll(/ev:src:([^\s`'",\])#]+)/g)].map((m) => m[1]);
    const hit = [...new Set(cited.filter((s) => changedIds.has(s)))];
    if (hit.length) outlineNodes.push({ id, kind: x.kind, title: x.node.title, sources: hit });
  }

  const status = (m, id) => m.get(id) ?? 'unscaffolded';
  const hasCatalog = loadCatalog(p).features.length > 0;
  const codeCatalogStale = !!units?.has_catalog && (units.added_entries.length > 0 || units.removed_listed.length > 0);
  return {
    baseline: base ? { taken_at: base.taken_at } : null,
    current: cur,
    roots: rs,
    level,
    remap,
    classify,
    hunksFor,
    all,
    files: diff,
    total: driftCount(diff),
    modules: [...moduleHits].map(([id, files]) => ({ id, status: status(moduleStatus, id), files })),
    unassigned,
    features: [...featureHits].map(([id, h]) => ({ id, status: status(featStatus, id), files: h.files, sources: h.sources })),
    units,
    outline: outlineNodes,
    docs: { changed: docsChanged, untracked: docs.filter((d) => d.state === 'untracked'), missing: docs.filter((d) => d.state === 'missing') },
    // only meaningful once a catalog exists (before that, the survey stage will see every entry anyway)
    catalog_reasons: { code: codeCatalogStale, docs: hasCatalog && docsChanged.length > 0 },
    catalog_stale: codeCatalogStale || (hasCatalog && docsChanged.length > 0),
  };
}

const summary = (r) => ({
  baseline: r.baseline?.taken_at ?? null,
  total: r.total,
  level: r.level ?? {},
  shifted_refs: (r.remap ?? []).reduce((n, x) => n + x.refs, 0),
  added: r.files?.added.length ?? 0,
  removed: r.files?.removed.length ?? 0,
  changed: r.files?.changed.length ?? 0,
  modules: (r.modules ?? []).map((m) => ({ id: m.id, status: m.status, files: m.files.length })),
  unassigned: (r.unassigned ?? []).map((f) => `${f.root}/${f.file}`),
  features: (r.features ?? []).map((f) => ({ id: f.id, status: f.status, files: f.files.length, sources: f.sources })),
  documents: {
    changed: r.docs.changed.map((d) => ({ id: d.s.id, type: d.s.type, title: d.s.title, since: d.since ?? null })),
    untracked: r.docs.untracked.map((d) => d.s.id),
    missing: r.docs.missing.map((d) => d.s.id),
  },
  added_entries: (r.units?.added_entries ?? []).map((u) => ({ id: u.id, kind: u.kind, name: u.name, at: `${u.root}/${u.file}#L${u.line}` })),
  removed_listed_units: (r.units?.removed_listed ?? []).map((u) => u.id),
  outline: r.outline ?? [],
  catalog_stale: !!r.catalog_stale,
});

function report(p, flags) {
  const r = analyze(p);
  const s = summary(r);
  if (flags.json) {
    console.log(JSON.stringify(s, null, 2));
    return 0;
  }
  if (!r.baseline) {
    console.log('no code baseline snapshot yet.');
    console.log(exists(p.inventory)
      ? '  the code was analysed by an older version: `spec-gen drift accept` adopts the current code as the baseline,\n  `spec-gen drift apply --all` reopens everything for re-investigation'
      : '  it is recorded by the first `spec-gen code inventory` (/sg-plan design stage)');
  } else {
    console.log(`code since ${s.baseline}: ${s.total} file(s) — added ${s.added}, removed ${s.removed}, changed ${s.changed}`);
    const list = (xs) => xs.slice(0, 15).map((x) => `${x.root}/${x.file}`).join(', ') + (xs.length > 15 ? ` … +${xs.length - 15}` : '');
    for (const k of ['added', 'removed', 'changed']) if (r.files[k].length) console.log(`  ${k.padEnd(8)} ${list(r.files[k])}`);
    if (s.total) {
      console.log(`modules   ${s.modules.map((m) => `${m.id}(${m.status}, ${m.files})`).join(' ') || '—'}`);
      if (s.unassigned.length) console.log(`  new code files outside every module: ${s.unassigned.length} → module partition needs review`);
      console.log(`level     ${Object.entries(s.level).map(([id, l]) => `${id}:${l === 'line' ? 'line (git)' : 'file'}`).join(' ')}`);
    }
  }
  const d = s.documents;
  console.log(`documents ${d.changed.length} changed${d.changed.length ? `: ${d.changed.map((x) => `${x.id}(${x.type} "${x.title}")`).join(' ')} → re-read in /sg-init` : ''}`);
  if (d.untracked.length) console.log(`  read before baselines existed (recorded on accept/apply): ${d.untracked.join(', ')}`);
  if (d.missing.length) console.log(`  not found on this machine (not judged; spec-gen source locate): ${d.missing.join(', ')}`);
  if (!s.total && !d.changed.length) return 0;
  const why = (f) => [f.files ? `${f.files} file(s)` : '', f.sources?.length ? f.sources.join('+') : ''].filter(Boolean).join(', ');
  console.log(`features  ${s.features.map((f) => `${f.id}(${f.status}, ${why(f)})`).join(' ') || '—'}`);
  if (s.shifted_refs) console.log(`citations ${s.shifted_refs} citation(s) only moved — their line numbers are updated on apply (${[...new Set(r.remap.map((x) => x.id))].join(', ')})`);
  if (r.units) {
    console.log(`entries   +${s.added_entries.length} new entry unit(s), ${r.units.removed.length} unit(s) gone (${s.removed_listed_units.length} listed in features.yaml)`);
    for (const u of s.added_entries.slice(0, 15)) console.log(`  + ${u.id} ${u.kind} \`${u.name}\` ${u.at}`);
  }
  if (s.outline.length) console.log(`outline   ${s.outline.length} node(s) cite a changed document: ${s.outline.slice(0, 10).map((x) => `${x.id}(${x.sources.join('+')})`).join(' ')} → skeleton review (outline hypothesis → skeleton_approved)`);
  if (r.catalog_reasons.code || r.catalog_reasons.docs || r.units?.has_catalog) {
    const reasons = [r.catalog_reasons.code && 'entry units', r.catalog_reasons.docs && 'documents'].filter(Boolean).join(' + ');
    console.log(s.catalog_stale ? `catalog   needs update — ${reasons} (survey coverage_review → catalog_approved)` : 'catalog   up to date');
  }
  return 0;
}

function driftNote(r, files, sources = []) {
  const L = [
    tr('# コード・資料の変更（drift）', '# Code and document changes (drift)'),
    '',
    `<!-- generated by \`spec-gen drift apply\` at ${nowIso()}; removed automatically when this item is done -->`,
    '',
    r.all
      ? tr('全体の再調査として、すべてのコードと資料を変更扱いにしています。', 'Full re-investigation: all code and documents are treated as changed.')
      : tr('前回の解析から、次のコード・資料が変わりました。該当する記述をいまの内容に合わせて更新してください（行番号の根拠も確認する）。', 'The code and documents below changed since the last analysis. Update the statements they affect to the current content (check the cited line numbers too).'),
  ];
  if (files.length) {
    L.push('', tr(`## コード（前回の解析: ${r.baseline?.taken_at ?? '—'}）`, `## Code (last analysis: ${r.baseline?.taken_at ?? '—'})`), '', tr('| 変更 | ファイル | 変わった行（前回の行番号） |', '| Change | File | Changed lines (previous numbering) |'), '|---|---|---|');
    const kind = (f) => (r.files.added.some((x) => key(x) === key(f)) ? tr('追加', 'added') : r.files.removed.some((x) => key(x) === key(f)) ? tr('削除', 'removed') : tr('変更', 'changed'));
    const ranges = (f) => {
      const h = r.hunksFor?.(f);
      if (!h) return tr('（ファイル全体）', '(whole file)');
      return h.map((x) => (x.oldCount === 0 ? tr(`L${x.oldStart} の後に ${x.newCount} 行追加`, `${x.newCount} lines added after L${x.oldStart}`) : `L${x.oldStart}${x.oldCount > 1 ? `-L${x.oldStart + x.oldCount - 1}` : ''}${x.newCount === 0 ? tr(' 削除', ' removed') : tr(' 変更', ' changed')}`)).join(', ');
    };
    for (const f of files.slice(0, 200)) L.push(`| ${kind(f)} | \`${f.root}/${f.file}\` | ${ranges(f)} |`);
    if (files.length > 200) L.push('', tr(`… ほか ${files.length - 200} 件`, `… ${files.length - 200} more`));
  }
  if (sources.length) {
    const byId = new Map(r.docs.changed.map((d) => [d.s.id, d]));
    L.push('', tr('## 資料', '## Documents'), '', tr('内容が変わった資料です。ダイジェストは /sg-init で読み直されます。`ev:src:` の記述を、新しいダイジェストに合わせて確認してください。', 'The content of these documents changed. /sg-init reads them again into new digests; check the `ev:src:` statements against the new digests.'), '', tr('| 資料 | 種別 | 題名 | 前回読んだ時点 |', '| Document | Type | Title | Last read |'), '|---|---|---|---|');
    for (const id of sources) {
      const d = byId.get(id);
      L.push(`| ${id} | ${d?.s.type ?? ''} | ${d?.s.title ?? ''} | ${d?.since ?? '—'} |`);
    }
  }
  return `${L.join('\n')}\n`;
}

function surveyNote(r, reasons) {
  const L = [tr('# 機能一覧の見直し（drift）', '# Feature catalog review (drift)'), '', `<!-- generated by \`spec-gen drift apply\` at ${nowIso()}; removed when survey.catalog_approved is done -->`, ''];
  if (reasons.code) {
    L.push(tr('## コードの入口の増減', '## Entry points added or removed'), '', tr('`npx spec-gen coverage --gate catalog` で未対応の入口を確認し、既存の機能に割り当てるか新しい機能にする。', 'List the unmapped entry points with `npx spec-gen coverage --gate catalog`, then assign each to an existing feature or make a new one.'), '');
    for (const u of r.units?.added_entries ?? []) L.push(`- ${tr('追加', 'added')}: ${u.id} ${u.kind} \`${u.name}\` \`${u.root}/${u.file}#L${u.line}\``);
    for (const u of r.units?.removed_listed ?? []) L.push(`- ${tr('消えた（features.yaml の units にある）', 'gone (still listed in units of features.yaml)')}: ${u.id} ${u.kind} \`${u.name}\``);
    L.push('');
  }
  if (reasons.docs) {
    L.push(tr('## 内容が変わった資料', '## Changed documents'), '', tr('ダイジェストを読み直した後、これらの資料について docs-to-catalog の網羅性レビューを行い、追加・変更・廃止された機能を反映する。', 'After the digests are re-read, run the docs-to-catalog coverage review for these documents and reflect features that were added, changed or discontinued.'), '');
    for (const d of r.docs.changed) L.push(tr(`- ${d.s.id} ${d.s.type} 「${d.s.title}」`, `- ${d.s.id} ${d.s.type} "${d.s.title}"`));
    L.push('');
  }
  return `${L.join('\n')}\n`;
}

function outlineNote(r) {
  const L = [tr('# 骨子の見直し（drift）', '# Skeleton review (drift)'), '', `<!-- generated by \`spec-gen drift apply\` at ${nowIso()}; removed when outline.skeleton_approved is done -->`, ''];
  L.push(tr('骨子（大項目・中項目）の根拠になった資料の内容が変わりました。ダイジェストを読み直した後、これらの資料の観点だけ仮説を作り直し（outline hypothesis）、', 'Documents the skeleton (areas and groups) is based on have changed. After the digests are re-read, redo the hypothesis for these documents only (outline hypothesis);'), tr('骨子の変更案を人が確認してから機能一覧を更新します。', 'a human confirms the proposed skeleton changes before the feature catalog is updated.'), '');
  const ids = [...new Set(r.outline.flatMap((x) => x.sources))];
  const byId = new Map(r.docs.changed.map((d) => [d.s.id, d]));
  L.push(tr('## 内容が変わった資料', '## Changed documents'), '', tr('| 資料 | 種別 | 題名 |', '| Document | Type | Title |'), '|---|---|---|');
  for (const id of ids) L.push(`| ${id} | ${byId.get(id)?.s.type ?? ''} | ${byId.get(id)?.s.title ?? ''} |`);
  L.push('', tr('## その資料を根拠にする骨子の項目', '## Skeleton items based on those documents'), '', tr('| 項目 | 種別 | 名前 | 資料 |', '| Item | Level | Name | Documents |'), '|---|---|---|---|');
  for (const x of r.outline) L.push(`| ${x.id} | ${x.kind === 'area' ? AREA() : GROUP()} | ${x.title ?? ''} | ${x.sources.join(', ')} |`);
  return `${L.join('\n')}\n`;
}

const SURVEY_NOTE = (p) => path.join(p.ws, 'survey', 'drift.md');
export const OUTLINE_NOTE = (p) => path.join(p.ws, 'outline', 'drift.md');

/**
 * `--only` picks part of the drift to reopen: module / feature / document ids, plus `modules`
 * (re-partition: design.modules + modules_approved), `outline` (outline.hypothesis + skeleton_approved) and `catalog`
 * (survey.coverage_review + catalog_approved).
 * Everything else is treated as "no update needed" — the baselines still move past it.
 * Validated before anything is written, so a typo never applies half a selection.
 */
export function parseOnly(value, r) {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !value.trim()) throw new SgError('--only needs a list, e.g. --only M-001,F-012,SRC-003,outline,catalog');
  const affected = new Set([...r.modules.map((m) => m.id), ...r.features.map((f) => f.id), ...r.docs.changed.map((d) => d.s.id)]);
  const sel = { ids: new Set(), modules: false, catalog: false, outline: false };
  for (const raw of value.split(',').map((x) => x.trim()).filter(Boolean)) {
    const word = raw.toLowerCase();
    if (word === 'modules' || word === 'catalog' || word === 'outline') {
      const applies = { modules: r.all || r.unassigned.length > 0, catalog: r.all || r.catalog_stale, outline: r.outline.length > 0 }[word];
      const why = { modules: 'no new code file outside the modules', catalog: 'the catalog is up to date', outline: 'no outline node cites a changed document' }[word];
      if (!applies) throw new SgError(`--only ${word}: nothing to reopen (${why})`);
      sel[word] = true;
      continue;
    }
    const src = /^SRC-?(\d+)$/i.exec(raw);
    const id = src ? `SRC-${src[1].padStart(3, '0')}` : normalizeFeatureId(raw);
    if (!affected.has(id)) throw new SgError(`--only ${id}: not affected by this drift (affected: ${[...affected].join(', ') || 'none'})`);
    sel.ids.add(id);
  }
  return sel;
}

async function apply(p, flags) {
  const r = analyze(p, { all: !!flags.all });
  if (!r.baseline && !r.all && !r.docs.changed.length && !r.docs.untracked.length) {
    throw new SgError('no baseline snapshot: `spec-gen drift accept` (adopt the current code) or `spec-gen drift apply --all` (re-investigate everything)');
  }
  const only = parseOnly(flags.only, r);
  const picked = (id) => !only || only.ids.has(id);
  const done = { modules: [], features: [], replanned: [], untouched: [], steps: [], skipped: [], renumbered: 0, sources: [] };
  const docIds = r.docs.changed.map((d) => d.s.id);
  const note = r.all ? 'drift: full re-investigation' : `drift since ${r.baseline?.taken_at ?? 'document baselines'}`;
  if (r.total || docIds.length) {
    if (r.total && exists(p.inventory)) await buildInventory(p);
    if (r.total && loadItems(p, 'module').length) scaffoldModules(p, { refresh: true, quiet: true });

    const dirs = new Map([...featureDirs(p, 'module'), ...featureDirs(p, 'feature')].map((f) => [f.id, f]));
    for (const m of r.modules) {
      const f = dirs.get(m.id);
      if (!f) continue;
      if (!picked(m.id)) {
        done.skipped.push(m.id);
        continue;
      }
      writeText(path.join(f.dir, DRIFT_FILE), driftNote(r, m.files));
      if (m.status === 'done') {
        setFeatureStatus(p, f, 'revising', { note, newCycle: true });
        done.modules.push(m.id);
      } else done.untouched.push(`${m.id}(${m.status})`);
    }
    for (const x of r.features) {
      const f = dirs.get(x.id);
      if (!f) continue;
      if (!picked(x.id)) {
        done.skipped.push(x.id);
        continue;
      }
      writeText(path.join(f.dir, DRIFT_FILE), driftNote(r, x.files, x.sources));
      if (x.status === 'done') {
        setFeatureStatus(p, f, 'revising', { note, newCycle: true });
        done.features.push(x.id);
      } else if (x.status === 'approved') {
        setFeatureStatus(p, f, 'planned', { note: `${note} — re-check the plan before approving again` });
        done.replanned.push(x.id);
      } else done.untouched.push(`${x.id}(${x.status})`);
    }

    // citations whose lines only moved: renumber in place (items in progress were left out by analyze)
    for (const x of r.remap) {
      const write = () => {
        const { text, n } = remapText(readText(x.file), r.classify);
        if (n) {
          writeText(x.file, text);
          done.renumbered += n;
        }
      };
      if (x.file === p.catalog) await withLock(path.join(p.locks, 'catalog'), write);
      else write();
    }

    // changed documents go back to `registered`: /sg-init re-reads them and the human confirms the new digest
    const reread = docIds.filter(picked);
    for (const id of docIds) if (!reread.includes(id)) done.skipped.push(id);
    if (reread.length) {
      await withLock(path.join(p.locks, 'registry'), () => {
        const reg = loadRegistry(p);
        for (const s of reg.sources) {
          if (!reread.includes(s.id)) continue;
          s.status = 'registered';
          s.note = `${s.note ? `${s.note} / ` : ''}${note}: content changed, re-read`;
        }
        writeYaml(p.registry, reg, '# Source registry. Edit via `spec-gen source add|set`.');
      });
      done.sources.push(...reread);
    }

    await withLock(path.join(p.locks, 'state'), () => {
      const state = loadState(p);
      const reopen = (phase, steps, closed = ['done']) => {
        for (const st of steps) if (closed.includes(state.steps[phase]?.[st])) {
          state.steps[phase][st] = 'pending';
          state.history.push({ at: nowIso(), set: `${phase}.${st}`, to: 'pending', note });
          done.steps.push(`${phase}.${st}`);
        }
      };
      // also when the step was skipped: documents registered later still need /sg-init to re-read them
      if (reread.length) reopen('init', ['documents'], ['done', 'skipped']);
      if ((r.unassigned.length || r.all) && (!only || only.modules)) reopen('design', ['modules', 'modules_approved']);
      else if (r.unassigned.length || r.all) done.skipped.push('modules');
      // the skeleton rests on the changed documents: review it (hypothesis of those documents → approval) before the catalog
      if (r.outline.length && (!only || only.outline)) {
        reopen('outline', ['hypothesis', 'skeleton_approved']);
        if (done.steps.includes('outline.skeleton_approved')) writeText(OUTLINE_NOTE(p), outlineNote(r));
      } else if (r.outline.length) done.skipped.push('outline');
      if ((r.catalog_stale || r.all) && (!only || only.catalog)) {
        reopen('survey', ['coverage_review', 'catalog_approved', 'pages', 'pages_approved']);
        if (done.steps.includes('survey.coverage_review')) writeText(SURVEY_NOTE(p), surveyNote(r, r.all ? { code: true, docs: true } : r.catalog_reasons));
      } else if (r.catalog_stale || r.all) done.skipped.push('catalog');
      const first = ['init', 'outline', 'design', 'survey'].find((ph) => done.steps.some((st) => st.startsWith(`${ph}.`)));
      if (first || done.modules.length || done.features.length || done.replanned.length) {
        state.phase = first ?? 'build';
        state.history.push({ at: nowIso(), phase: state.phase, note });
      }
      writeYaml(p.state, state, '# spec-gen session state — updated via `spec-gen state set`');
    });
  }
  // baselines move: the code; documents not re-read (unpicked, or read before baselines existed).
  // Re-read documents get their new baseline when they are digested again.
  if (r.baseline || r.all) writeJson(snapshotPath(p), asBaseline(r.current, r.roots));
  const adopt = [...r.docs.changed.filter((d) => !done.sources.includes(d.s.id)), ...r.docs.untracked];
  if (adopt.length) await withLock(path.join(p.locks, 'docs-baseline'), () => recordDocs(p, adopt.map((d) => ({ id: d.s.id, files: d.current }))));

  const followup = followupOf(p, done);
  const out = {
    total: r.total,
    followup,
    reopened_modules: done.modules,
    reopened_features: done.features,
    replanned: done.replanned,
    reread_sources: done.sources,
    reopened_steps: done.steps,
    not_reopened: done.untouched,
    skipped: done.skipped,
    renumbered_citations: done.renumbered,
  };
  if (flags.json) console.log(JSON.stringify(out, null, 2));
  else {
    console.log(r.total || docIds.length ? `drift applied (${r.total} code file(s), ${docIds.length} document(s))` : 'no drift; baselines refreshed');
    if (done.sources.length) console.log(`  documents → re-read in /sg-init: ${done.sources.join(', ')}`);
    if (done.modules.length) console.log(`  modules  → revising: ${done.modules.join(', ')}`);
    if (done.steps.length) console.log(`  steps    → pending: ${done.steps.join(', ')}`);
    if (done.replanned.length) console.log(`  features → planned (re-approve): ${done.replanned.join(', ')}`);
    if (done.features.length) console.log(`  features → revising: ${done.features.join(', ')}`);
    if (done.untouched.length) console.log(`  in progress / not written yet (drift.md added, status kept): ${done.untouched.join(', ')}`);
    if (done.skipped.length) console.log(`  not picked by --only (treated as no update needed): ${done.skipped.join(', ')}`);
    if (done.renumbered) console.log(`  citations renumbered (lines moved, content unchanged): ${done.renumbered}`);
    if (followup.work.length) {
      console.log(followup.inline
        ? `  follow-up: in this session (small: ${followup.work.join(' → ')}), then /sg-run`
        : `  follow-up: stage by stage (/clear → /sg-plan) — ${followup.reason}`);
    }
  }
  return 0;
}

/**
 * What the reopened work needs before /sg-run, and whether it is small enough to do in the drift session itself
 * (re-read documents → rebuild module designs → light catalog update) instead of one session per stage.
 */
export function followupOf(p, done) {
  const cfg = p.config.drift ?? {};
  const maxDocs = cfg.inline_max_documents ?? 5;
  const maxModules = cfg.inline_max_modules || p.config.build.parallel;
  const repartition = done.steps.includes('design.modules');
  const outline = done.steps.includes('outline.skeleton_approved');
  const catalog = done.steps.includes('survey.coverage_review');
  const work = [
    done.sources.length && `documents ${done.sources.length}`,
    outline && 'outline review',
    repartition && 'module partition',
    done.modules.length && `module designs ${done.modules.length}`,
    catalog && 'catalog',
  ].filter(Boolean);
  const why = [
    cfg.inline === false && 'drift.inline is off',
    outline && 'the outline cites changed documents and needs its own review and approval',
    repartition && 'new code outside every module needs a partition and its approval',
    done.sources.length > maxDocs && `${done.sources.length} documents to re-read (> ${maxDocs})`,
    done.modules.length > maxModules && `${done.modules.length} module designs to update (> ${maxModules})`,
  ].filter(Boolean);
  return {
    work,
    inline: work.length > 0 && why.length === 0,
    ...(why.length ? { reason: why.join('; ') } : {}),
    documents: done.sources,
    modules: done.modules,
    outline,
    catalog,
    then_run: { replanned: done.replanned, revising: done.features },
  };
}

async function accept(p) {
  const base = loadBaseline(p);
  const cur = takeSnapshot(roots(p), { prev: base, ignoreDir });
  writeJson(snapshotPath(p), asBaseline(cur, roots(p)));
  const docs = docStates(p, sourcePath).filter((d) => d.state === 'changed' || d.state === 'untracked');
  if (docs.length) await withLock(path.join(p.locks, 'docs-baseline'), () => recordDocs(p, docs.map((d) => ({ id: d.s.id, files: d.current }))));
  console.log(`baseline ${base ? 'moved' : 'recorded'}: ${cur.taken_at}${docs.length ? `; documents: ${docs.map((d) => d.s.id).join(', ')}` : ''} (nothing reopened)`);
  return 0;
}
