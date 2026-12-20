import fs from 'node:fs';
import path from 'node:path';
import { loadCatalog, loadDeferred, loadProject, resolveTemplate, SgError } from '../lib/project.js';
import { exists, readText, writeJson, writeText, writeYaml, nowIso } from '../lib/fsutil.js';
import { parseFrontmatter, updateFrontmatter } from '../lib/frontmatter.js';
import { allFeatures } from '../lib/features.js';
import {
  active, approvedFile, areaDiagram, areaDir, areaOverviewFile, areaStamp, diffCount, diffOutline, featuresByGroup, loadOutline,
  outlineFile, outlineIndex, overviewStates, pendingOverviews, rootOverviewFile, rootStamp, systemDiagram, validateOutline,
  validatePlacement,
} from '../lib/outline.js';
import { checkDiagrams, checkRefs, checkTables, meaningfulLines, parseSections } from './check.js';
import { tr } from '../lib/locale.js';
import { AREA, GROUP } from '../lib/outline.js';

/** A trailing remark in the brackets of the document language; '' when there is none. */
const paren = (x) => (x ? tr(`（${x}）`, ` (${x})`) : '');

const USAGE = `usage: spec-gen outline check [A-xx|root] | summary | diff | approve [--skeleton] | diagram [A-xx] | status | packet <A-xx|root> | stamp <A-xx|root>`;

export async function run(_cmd, { positionals, flags }) {
  const p = loadProject();
  const [sub, id] = positionals;
  if (!sub) throw new SgError(USAGE);
  const o = loadOutline(p);
  if (!o) throw new SgError(`${p.rel(outlineFile(p))} not found (run /sg-plan: outline stage)`);
  switch (sub) {
    case 'check':
      return id ? checkOverviewCmd(p, o, id, flags) : checkCmd(p, o, flags);
    case 'summary':
      return summaryCmd(p, o, flags);
    case 'diff':
      return diffCmd(p, o, flags);
    case 'approve':
      return approveCmd(p, o, flags);
    case 'diagram':
      return diagramCmd(p, o, id);
    case 'status':
      return statusCmd(p, o, flags);
    case 'packet':
      return packetCmd(p, o, id);
    case 'stamp':
      return stampCmd(p, o, id, flags);
    default:
      throw new SgError(USAGE);
  }
}

const cfg = (p) => p.config.outline ?? {};

/**
 * Structure of outline.yaml, and — once the catalog has features — their placement in the 中項目.
 * `placement: false` checks the structure only (a skeleton approved while the catalog is about to be updated).
 */
export function outlineCheck(p, o, { placement: withPlacement = true, catalog = loadCatalog(p) } = {}) {
  const s = validateOutline(o, cfg(p));
  let placement = null;
  if (withPlacement && catalog.features.length) {
    placement = validatePlacement(o, catalog, cfg(p));
    s.errors.push(...placement.errors);
    s.warnings.push(...placement.warnings);
  }
  for (const [id, x] of outlineIndex(o)) if (x.kind === 'group' && !id.startsWith(`${x.area.id}-`)) s.warnings.push(`${id}: placed under ${x.area.id} (moved; IDs are never renumbered)`);
  return { ok: !s.errors.length, catalog: !!placement, errors: s.errors, warnings: s.warnings };
}

function checkCmd(p, o, flags) {
  const r = outlineCheck(p, o);
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else {
    const n = o.areas.filter(active);
    console.log(`outline: ${r.ok ? 'PASS' : 'FAIL'}  ${tr('大項目', 'areas')} ${n.length}  ${tr('中項目', 'groups')} ${n.reduce((s, a) => s + a.groups.filter(active).length, 0)}${r.catalog ? '  (with feature placement)' : ''}`);
    for (const e of r.errors) console.log(`  ✖ ${e}`);
    for (const w of r.warnings.slice(0, 30)) console.log(`  ⚠ ${w}`);
  }
  return r.ok ? 0 : 1;
}

/** Tree with feature counts and bases, the system diagram, and the changes since the last approval. */
export function outlineSummary(p, o) {
  const catalog = loadCatalog(p);
  const byGroup = featuresByGroup(catalog);
  const approved = exists(approvedFile(p)) ? loadOutline(p, approvedFile(p)) : null;
  const rows = [];
  for (const a of o.areas.filter(active)) {
    for (const g of a.groups.filter(active)) {
      const feats = byGroup.get(g.id) ?? [];
      const basis = { both: 0, 'docs-only': 0, 'code-only': 0 };
      for (const f of feats) basis[f.basis ?? 'both'] = (basis[f.basis ?? 'both'] ?? 0) + 1;
      rows.push({ area: a.id, area_title: a.title, id: g.id, title: g.title, summary: g.summary ?? '', origin: g.origin ?? null, features: feats.map((f) => f.id), basis });
    }
  }
  const out = {
    areas: o.areas.filter(active).length,
    groups: rows.length,
    features: catalog.features.filter(active).length,
    unplaced: catalog.features.filter((f) => active(f) && !f.outline).map((f) => f.id),
    out_of_scope: [...outlineIndex(o).values()].filter((x) => !active(x.node)).map((x) => ({ id: x.node.id, title: x.node.title, note: x.node.note ?? '' })),
    rows,
    diff: approved ? diffOutline(approved, o) : null,
    approved_at: approved?.approved_at ?? null,
  };
  return { ...out, diagram: systemDiagram(o, o.title ?? p.config.project.name, byGroup) };
}

function summaryCmd(p, o, flags) {
  const s = outlineSummary(p, o);
  if (flags.json) {
    console.log(JSON.stringify(s, null, 2));
    return 0;
  }
  const L = [`${tr('大項目', 'Areas')} ${s.areas} / ${tr('中項目', 'groups')} ${s.groups}${s.features ? ` / ${tr('機能', 'features')} ${s.features}` : ''}`, '', s.diagram, ''];
  const withFeatures = s.features > 0;
  L.push(withFeatures ? tr('| 大項目 | 中項目 | 概要 | 由来 | 機能数 | 資料とコード（both / docs-only / code-only） |', '| Area | Group | Summary | Origin | Features | Documents and code (both / docs-only / code-only) |') : tr('| 大項目 | 中項目 | 概要 | 由来 |', '| Area | Group | Summary | Origin |'));
  L.push(withFeatures ? '|---|---|---|---|---:|---|' : '|---|---|---|---|');
  let last = null;
  for (const r of s.rows) {
    const area = r.area === last ? '' : `${r.area} ${r.area_title}`;
    last = r.area;
    const base = `| ${area} | ${r.id} ${r.title} | ${r.summary.replace(/\|/g, '\\|')} | ${r.origin ?? ''} |`;
    L.push(withFeatures ? `${base} ${r.features.length} | ${r.basis.both} / ${r.basis['docs-only']} / ${r.basis['code-only']} |` : base);
  }
  if (s.unplaced.length) L.push('', `${tr('中項目の無い機能', 'Features without a group')}: ${s.unplaced.join(', ')}`);
  if (s.out_of_scope.length) L.push('', `${tr('対象外', 'Out of scope')}: ${s.out_of_scope.map((x) => `${x.id} ${x.title}${paren(x.note)}`).join(tr('、', ', '))}`);
  if (s.diff) L.push('', tr(`承認済みの骨子（${s.approved_at ?? '日時不明'}）からの変更: ${diffCount(s.diff) ? '' : 'なし'}`, `Changes since the approved skeleton (${s.approved_at ?? 'date unknown'}): ${diffCount(s.diff) ? '' : 'none'}`), ...diffLines(s.diff));
  console.log(L.join('\n'));
  return 0;
}

function diffLines(d) {
  return [
    ...d.added.map((x) => `- ${tr('追加', 'added')} ${x.id} ${x.title}${paren(x.origin && `${tr('由来', 'origin')}: ${x.origin}`)}`),
    ...d.removed.map((x) => `- ${tr('削除・対象外', 'removed / out of scope')} ${x.id} ${x.title}${paren(x.note)}`),
    ...d.renamed.map((x) => `- ${tr('改名', 'renamed')} ${x.id} ${x.from} → ${x.to}`),
    ...d.moved.map((x) => `- ${tr('移動', 'moved')} ${x.id} ${x.title}: ${x.from} → ${x.to}`),
  ];
}

function diffCmd(p, o, flags) {
  if (!exists(approvedFile(p))) throw new SgError('no approved outline yet (`spec-gen outline approve` records it)');
  const d = diffOutline(loadOutline(p, approvedFile(p)), o);
  if (flags.json) console.log(JSON.stringify(d, null, 2));
  else console.log(diffCount(d) ? diffLines(d).join('\n') : '(no changes since the approved outline)');
  return 0;
}

/**
 * `--skeleton`: the skeleton approval of the outline stage (G1c). The catalog is filled or updated after it, so only the
 * structure must pass; the catalog approval (G2), `--resolve` and the outline review approve with the placement too.
 */
function approveCmd(p, o, flags = {}) {
  const r = outlineCheck(p, o, { placement: !flags.skeleton });
  if (!r.ok) throw new SgError(`outline has errors — fix them first:\n  - ${r.errors.join('\n  - ')}`);
  writeYaml(approvedFile(p), { ...o, approved_at: nowIso() }, '# The outline as last approved by a human (written by `spec-gen outline approve`; the diff base). Do not edit.');
  console.log(`outline approved: ${p.rel(approvedFile(p))}`);
  return 0;
}

function diagramCmd(p, o, id) {
  const byGroup = featuresByGroup(loadCatalog(p));
  if (!id) {
    console.log(systemDiagram(o, o.title ?? p.config.project.name, byGroup));
    return 0;
  }
  const a = o.areas.find((x) => x.id === id);
  if (!a) throw new SgError(`${id}: no such ${AREA()} in outline.yaml`);
  console.log(areaDiagram(a, byGroup));
  return 0;
}

function statusCmd(p, o, flags) {
  const st = overviewStates(p, o, allFeatures(p));
  const pending = pendingOverviews(st);
  if (flags.json) {
    console.log(JSON.stringify({ ...st, pending: pending.map((x) => x.id) }, null, 2));
    return 0;
  }
  for (const a of st.areas) console.log(`${a.id.padEnd(6)} ${a.state.padEnd(8)} ${a.title}  (features ${a.features}${a.open.length ? `, not done: ${a.open.join(', ')}` : ''})`);
  console.log(`${'root'.padEnd(6)} ${st.root.state.padEnd(8)} system overview`);
  console.log(`— to write now: ${pending.map((x) => x.id).join(', ') || '(none)'}`);
  return 0;
}

// ---------------------------------------------------------------- overview packets, checks and stamps

const target = (p, o, id) => {
  if (id === 'root') return { id: 'root', file: rootOverviewFile(p), dir: path.dirname(rootOverviewFile(p)), template: 'system-overview' };
  const a = o.areas.find((x) => x.id === id && active(x));
  if (!a) throw new SgError(`${id ?? '?'}: no such active ${AREA()} in outline.yaml (or use root)`);
  return { id: a.id, area: a, file: areaOverviewFile(p, a), dir: areaDir(p, a), template: 'area-overview' };
};
const reviewFile = (t) => path.join(t.dir, t.id === 'root' ? 'overview-review.md' : 'review.md');
const packetFile = (t) => path.join(t.dir, t.id === 'root' ? 'overview-packet.md' : 'packet.md');

/** The sections of a spec the overview writer needs (its 概要 and 処理の流れ), without the rest. */
function specExcerpt(specPath, ids = ['overview', 'flow']) {
  if (!specPath || !exists(specPath)) return tr('（仕様書なし）', '(no spec)');
  const secs = parseSections(parseFrontmatter(readText(specPath)).body);
  return secs.filter((s) => ids.includes(s.id)).map((s) => s.body.trim()).join('\n\n') || tr('（概要・処理の流れの章なし）', '(no overview or flow section)');
}

function packetCmd(p, o, id) {
  if (!id) throw new SgError('usage: spec-gen outline packet <A-xx|root>');
  const t = target(p, o, id);
  const catalog = loadCatalog(p);
  const byGroup = featuresByGroup(catalog);
  const feats = new Map(allFeatures(p).map((f) => [f.id, f]));
  const specOf = (id) => feats.get(id)?.spec ?? '';
  const dws = loadDeferred(p).items.filter((d) => d.status !== 'resolved');
  // an item raised before the catalog existed (documents, module designs) names no feature: the specs that cite it tell
  const cites = new Map([...feats.values()].map((f) => [f.id, new Set(f.hasSpec ? readText(f.spec).match(/\bDW-\d{3,}\b/g) : [])]));
  const featuresOf = (d) => [...new Set([...(d.features ?? []), ...[...cites].filter(([, set]) => set.has(d.id)).map(([f]) => f)])].sort();
  const openItems = (list) => (list.length ? list.map((d) => `- ${d.id} [${d.type}] ${d.title}${paren(featuresOf(d).join(', '))}`) : [tr('- なし', '- None')]);
  const L = [];
  if (t.id === 'root') {
    L.push(tr(`# システム全体の概要 — 作業パケット（生成。編集しない）`, `# System overview — work packet (generated; do not edit)`), '', tr(`書く文書: \`${p.rel(t.file)}\`（テンプレート: system-overview）`, `Document to write: \`${p.rel(t.file)}\` (template: system-overview)`), '');
    L.push(tr('## 全体構成図（このまま、または簡略化して「全体構成」に使う）', '## Structure diagram (use it in "Overall structure", as is or simplified)'), '', systemDiagram(o, o.title ?? p.config.project.name, byGroup), '');
    for (const a of o.areas.filter(active)) {
      const f = areaOverviewFile(p, a);
      const purpose = exists(f) ? (parseSections(parseFrontmatter(readText(f)).body).find((s) => s.id === 'purpose')?.body.trim() ?? '') : tr('（未作成）', '(not written yet)');
      L.push(`## ${a.id} ${a.title}`, '', `- ${tr('概要書', 'Overview')}: \`${p.rel(f)}\``, `- ${tr('中項目', 'Groups')}: ${a.groups.filter(active).map((g) => `${g.id} ${g.title}`).join(tr('、', ', '))}`, '', purpose, '');
    }
    L.push(tr('## 未解決事項（open の DW すべて）', '## Open items (all open DWs)'), '', ...openItems(dws), '');
  } else {
    const a = t.area;
    L.push(tr(`# ${a.id} ${a.title} — 概要書の作業パケット（生成。編集しない）`, `# ${a.id} ${a.title} — overview work packet (generated; do not edit)`), '', tr(`書く文書: \`${p.rel(t.file)}\`（テンプレート: area-overview）`, `Document to write: \`${p.rel(t.file)}\` (template: area-overview)`), '', a.summary ?? '', '');
    L.push(tr('## 構成図（このまま、または簡略化して「機能の構成」に使う）', '## Structure diagram (use it in "Feature structure", as is or simplified)'), '', areaDiagram(a, byGroup), '');
    const ids = [];
    for (const g of a.groups.filter(active)) {
      L.push(`## ${g.id} ${g.title}`, '', g.summary ?? '', '');
      if (g.includes) L.push(`- ${tr('含む', 'Includes')}: ${g.includes}`);
      if (g.excludes) L.push(`- ${tr('含まない', 'Excludes')}: ${g.excludes}`);
      L.push('', tr('| 機能 | 概要 | 優先度 | 資料とコード | 状態 |', '| Feature | Summary | Priority | Documents and code | Status |'), '|---|---|---|---|---|');
      const list = byGroup.get(g.id) ?? [];
      for (const f of list) L.push(`| ${f.id} ${f.title} | ${(f.summary ?? '').replace(/\|/g, '\\|')} | ${f.priority ?? ''} | ${f.basis ?? ''} | ${feats.get(f.id)?.status ?? 'not scaffolded'} |`);
      L.push('');
      for (const f of list) {
        ids.push(f.id);
        L.push(`### ${f.id} ${f.title}${paren(`${tr('仕様書', 'spec')}: \`${specOf(f.id) ? p.rel(specOf(f.id)) : '—'}\``)}`, '', specExcerpt(specOf(f.id)), '');
      }
    }
    const cross = catalog.features.filter((f) => active(f) && ids.includes(f.id) && (f.depends_on ?? []).some((d) => !ids.includes(d)));
    if (cross.length) {
      L.push(tr('## 他の大項目の機能への依存', '## Dependencies on features of other areas'), '');
      for (const f of cross) L.push(`- ${f.id} → ${(f.depends_on ?? []).filter((d) => !ids.includes(d)).join(', ')}`);
      L.push('');
    }
    const open = dws.filter((d) => featuresOf(d).some((x) => ids.includes(x)));
    L.push(tr('## 未解決事項（この大項目の機能に関係する open の DW）', '## Open items (open DWs about features of this area)'), '', ...openItems(open), '');
  }
  writeText(packetFile(t), L.join('\n'));
  console.log(p.rel(packetFile(t)));
  return 0;
}

/** Deterministic check of an overview: template sections, diagrams, every child mentioned, references resolve. */
export function checkOverview(p, o, id) {
  const t = target(p, o, id);
  const errors = [];
  const warnings = [];
  const stats = { sections: 0, diagrams: 0, refs: { code: 0, src: 0, run: 0, decision: 0 }, dw: 0 };
  if (!exists(t.file)) return { id: t.id, ok: false, errors: [`overview not found: ${p.rel(t.file)}`], warnings, stats };
  const raw = readText(t.file);
  const { body } = parseFrontmatter(raw);
  const offset = raw.split('\n').length - body.split('\n').length;
  const tpl = parseSections(readText(resolveTemplate(p, t.template)));
  const secs = parseSections(body);
  stats.sections = secs.length;
  const byId = new Map(secs.map((s) => [s.id, s]));
  for (const s of tpl.filter((x) => x.required)) {
    const got = byId.get(s.id);
    if (!got) errors.push(`missing required section "${s.id}" (keep the <!-- sg:section --> markers from the template)`);
    else if (!meaningfulLines(got.body).length) errors.push(`section "${s.id}" is empty`);
  }
  if (/\{\{[^}]+\}\}/.test(body)) errors.push('unreplaced template placeholder {{…}}');
  checkDiagrams(tpl, secs, { errors, stats });
  checkTables(body, offset, errors);
  const mentions = (x) => new RegExp(`(?<![\\w-])${x}(?![\\w-])`).test(body);
  if (t.id === 'root') {
    for (const a of o.areas.filter(active)) if (!mentions(a.id)) errors.push(`${AREA()} ${a.id} ${a.title} is not mentioned`);
  } else {
    const byGroup = featuresByGroup(loadCatalog(p));
    for (const g of t.area.groups.filter(active)) {
      if (!mentions(g.id)) errors.push(`${GROUP()} ${g.id} ${g.title} is not mentioned`);
      for (const f of byGroup.get(g.id) ?? []) if (!mentions(f.id)) errors.push(`feature ${f.id} ${f.title} (${g.id}) is not mentioned`);
    }
  }
  checkRefs(p, body, offset, { errors, warnings, stats });
  return { id: t.id, ok: !errors.length, checked_at: new Date().toISOString(), errors, warnings, stats };
}

function checkOverviewCmd(p, o, id, flags) {
  const r = checkOverview(p, o, id);
  const t = target(p, o, id);
  if (exists(t.dir)) writeJson(path.join(t.dir, t.id === 'root' ? 'overview-check.json' : 'check.json'), r);
  if (flags.json) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`${r.id} overview: ${r.ok ? 'PASS' : 'FAIL'}  sections ${r.stats.sections}  diagrams ${r.stats.diagrams}`);
    for (const e of r.errors) console.log(`  ✖ ${e}`);
    for (const w of r.warnings.slice(0, 20)) console.log(`  ⚠ ${w}`);
  }
  return r.ok ? 0 : 1;
}

/**
 * Mark an overview as reviewed against its current children: needs a passing check and a passing review written after
 * the overview's last change. `outline status` reports it stale as soon as a child spec or the outline changes.
 */
function stampCmd(p, o, id, flags) {
  if (!id) throw new SgError('usage: spec-gen outline stamp <A-xx|root> [--force]');
  const t = target(p, o, id);
  const r = checkOverview(p, o, id);
  if (!r.ok && !flags.force) throw new SgError(`${t.id}: overview check fails — run \`spec-gen outline check ${t.id}\``);
  const rv = reviewFile(t);
  if (!flags.force) {
    if (!exists(rv)) throw new SgError(`${t.id}: no review (${p.rel(rv)}) — run the overview review first`);
    const v = parseFrontmatter(readText(rv)).data.verdict;
    if (v !== 'pass') throw new SgError(`${t.id}: review verdict is "${v}", not pass`);
    if (fs.statSync(rv).mtimeMs < fs.statSync(t.file).mtimeMs) throw new SgError(`${t.id}: the overview changed after its review — review it again`);
  }
  const stamp = t.id === 'root' ? rootStamp(p, o) : areaStamp(t.area, loadCatalog(p), new Map(allFeatures(p).map((f) => [f.id, f])));
  writeText(t.file, updateFrontmatter(readText(t.file), { stamp, stamped_at: nowIso() }));
  console.log(`${t.id}: stamped ${stamp}`);
  return 0;
}
