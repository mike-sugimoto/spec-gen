import path from 'node:path';
import { featureDirs, loadCatalog, loadItems, loadProject, SgError } from '../lib/project.js';
import { exists, readText, writeJson, writeText } from '../lib/fsutil.js';
import { exclusionFor, kindScopedEntryFor, loadInventory, loadScope, modulesFor, parseCodeRefs, refCovers, unitsCoveredByText } from '../lib/inventory.js';
import { UNIT_KINDS } from '../lib/inventory-patterns.js';
import { fmtTokens } from '../lib/tokens.js';
import { tr } from '../lib/locale.js';

// `spec-gen coverage [--gate design|catalog] [--json]`
// Mechanical coverage of the code-unit inventory:
//   assignment  every source file and unit belongs to exactly one module (modules.yaml), or is excluded with a reason
//   design      every unit of a module is described in that module's design.md
//   features    every entry unit (screen/route/job/...) is covered by at least one feature
//               (features.yaml evidence/units, plan.md or spec.md refs), or is excluded with a reason
export async function run(_cmd, { flags }) {
  const p = loadProject();
  const r = computeCoverage(p);
  writeJson(path.join(p.ws, 'survey', 'coverage', 'code-units.json'), r);
  writeText(path.join(p.ws, 'survey', 'coverage', 'code-units.md'), toMarkdown(r));
  if (flags.json) console.log(JSON.stringify(summaryOnly(r), null, 2));
  else print(r, p);
  const gate = flags.gate;
  if (!gate) return 0;
  if (!['design', 'catalog'].includes(gate)) throw new SgError('--gate must be design|catalog');
  const fails = gateFailures(r, gate, p.config);
  for (const f of fails) console.log(`✖ gate ${gate}: ${f}`);
  if (!fails.length) console.log(`✔ gate ${gate}: ok`);
  return fails.length ? 1 : 0;
}

export function computeCoverage(p) {
  const inv = loadInventory(p);
  if (!inv) throw new SgError('no inventory yet — run `spec-gen code inventory`');
  const scope = loadScope(p);
  const modules = loadItems(p, 'module');
  const moduleDocs = new Map(featureDirs(p, 'module').map((m) => [m.id, exists(m.spec) ? readText(m.spec) : null]));

  // --- module assignment of files
  const files = { total: inv.files.length, excluded: 0, assigned: 0, unassigned: [], overlapping: [], unassigned_kind_scoped: 0 };
  const filesPerModule = {};
  const tokensPerModule = {};
  for (const f of inv.files) {
    if (exclusionFor(scope, f)) {
      files.excluded++;
      continue;
    }
    const ms = modulesFor(modules, f);
    if (!ms.length) {
      files.unassigned.push(`${f.root}:${f.file}`);
      if (kindScopedEntryFor(scope, f)) files.unassigned_kind_scoped++;
    } else {
      files.assigned++;
      filesPerModule[ms[0]] = (filesPerModule[ms[0]] ?? 0) + 1;
      tokensPerModule[ms[0]] = (tokensPerModule[ms[0]] ?? 0) + (f.tokens ?? 0);
      if (ms.length > 1) files.overlapping.push({ file: `${f.root}:${f.file}`, modules: ms });
    }
  }

  // --- feature evidence: catalog evidence + explicit units + plan/spec refs
  const catalog = loadCatalog(p).features.filter((f) => !f.out_of_scope);
  const featureRefs = new Map(catalog.map((f) => [f.id, { refs: parseCodeRefs((f.evidence ?? []).map((e) => `\`${e}\``).join(' ')), units: new Set(f.units ?? []) }]));
  for (const f of featureDirs(p, 'feature')) {
    const entry = featureRefs.get(f.id) ?? { refs: [], units: new Set() };
    for (const file of [f.plan, f.spec]) if (exists(file)) entry.refs.push(...parseCodeRefs(readText(file)));
    featureRefs.set(f.id, entry);
  }

  // --- units
  const units = inv.units.map((u) => {
    const ex = exclusionFor(scope, u);
    const ms = modulesFor(modules, u);
    const doc = ms.length ? moduleDocs.get(ms[0]) : null;
    const inDesign = doc ? unitsCoveredByText(doc, [u]).length > 0 : false;
    const features = [...featureRefs.entries()].filter(([, e]) => e.units.has(u.id) || e.refs.some((r) => refCovers(r, u))).map(([id]) => id);
    return { ...u, entry: UNIT_KINDS[u.kind]?.entry ?? false, excluded: ex ? ex.reason : null, modules: ms, in_design: inDesign, features };
  });
  const live = units.filter((u) => !u.excluded);
  const entries = live.filter((u) => u.entry);
  const withDocs = live.filter((u) => u.modules.length && moduleDocs.get(u.modules[0]));
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 100);
  const byModule = modules.map((m) => {
    const mine = live.filter((u) => u.modules[0] === m.id);
    return { id: m.id, title: m.title, files: filesPerModule[m.id] ?? 0, tokens: tokensPerModule[m.id] ?? 0, units: mine.length, in_design: mine.filter((u) => u.in_design).length, has_doc: !!moduleDocs.get(m.id) };
  });
  return {
    generated_at: new Date().toISOString(),
    inventory_at: inv.generated_at,
    scope_problems: scope.problems,
    files,
    units: {
      total: units.length,
      excluded: units.length - live.length,
      unassigned: live.filter((u) => !u.modules.length).map(slim),
      design: { documented_modules: [...moduleDocs.values()].filter(Boolean).length, covered: withDocs.filter((u) => u.in_design).length, of: withDocs.length, pct: pct(withDocs.filter((u) => u.in_design).length, withDocs.length), missing: withDocs.filter((u) => !u.in_design).map(slim) },
      features: { covered: entries.filter((u) => u.features.length).length, of: entries.length, pct: pct(entries.filter((u) => u.features.length).length, entries.length), missing: entries.filter((u) => !u.features.length).map(slim) },
    },
    modules: byModule,
    all: units,
  };
}

const slim = (u) => ({ id: u.id, kind: u.kind, name: u.name, at: `${u.root}/${u.file}#L${u.line}`, modules: u.modules });

function gateFailures(r, gate, config) {
  const fails = [...r.scope_problems];
  if (gate === 'design') {
    if (r.files.unassigned.length) fails.push(`${r.files.unassigned.length} source file(s) belong to no module (add paths in design/modules.yaml or exclude them in sources/code/scope.yaml with a reason)`);
    if (r.files.unassigned_kind_scoped) {
      fails.push(`${r.files.unassigned_kind_scoped} of them match a scope.yaml entry with \`kinds\` — that excludes only units of those kinds, not the files; add an entry with the same \`paths\` and no \`kinds\` to exclude the files`);
    }
    if (r.units.unassigned.length) fails.push(`${r.units.unassigned.length} unit(s) belong to no module`);
    if (r.files.overlapping.length) fails.push(`${r.files.overlapping.length} file(s) match more than one module (paths must not overlap)`);
  } else {
    const min = config.coverage?.min_entry_coverage ?? 1;
    if (r.units.features.pct / 100 < min) {
      fails.push(`feature coverage of entry units ${r.units.features.pct}% < ${min * 100}% — ${r.units.features.missing.length} entry unit(s) are in no feature (map them in features.yaml, or exclude in scope.yaml with a reason)`);
    }
  }
  return fails;
}

function summaryOnly(r) {
  const { all: _all, ...rest } = r;
  return rest;
}

/** Rough reading budget for one subagent (tokens of source). Shown as a guide when approving the module split. */
const TOKEN_BUDGET = 150_000;
const pct = (t) => Math.round((t / TOKEN_BUDGET) * 100);
const sizeNote = (t) => (t > TOKEN_BUDGET ? tr(`⚠ 大きい（上限の ${pct(t)}%）`, `⚠ large (${pct(t)}% of the limit)`) : `${pct(t)}%`);

function print(r, p) {
  const u = r.units;
  console.log(`coverage (inventory ${r.inventory_at})`);
  console.log(`  files    ${r.files.total} total, ${r.files.assigned} in modules, ${r.files.excluded} excluded, ${r.files.unassigned.length} unassigned${r.files.overlapping.length ? `, ${r.files.overlapping.length} overlapping` : ''}`);
  console.log(`  units    ${u.total} total, ${u.excluded} excluded, ${u.unassigned.length} unassigned`);
  console.log(`  design   ${u.design.covered}/${u.design.of} units described (${u.design.pct}%) in ${u.design.documented_modules} module design(s)`);
  for (const m of r.modules) console.log(`  module   ${m.id} ${m.title}: ${m.files} files, ${fmtTokens(m.tokens)} tokens, ${m.units} units`);
  console.log(`  features ${u.features.covered}/${u.features.of} entry units covered (${u.features.pct}%)`);
  for (const pr of r.scope_problems) console.log(`  ✖ ${pr}`);
  console.log(`  report   ${p.rel(path.join(p.ws, 'survey', 'coverage', 'code-units.md'))}`);
}

function toMarkdown(r) {
  const u = r.units;
  const L = [
    tr('# コード単位の網羅性', '# Coverage of code units'),
    '',
    tr(`- 集計: ${r.generated_at}（インベントリ: ${r.inventory_at}）`, `- Generated: ${r.generated_at} (inventory: ${r.inventory_at})`),
    tr(`- ソースファイル: ${r.files.total}（モジュール所属 ${r.files.assigned} / 対象外 ${r.files.excluded} / 未所属 ${r.files.unassigned.length}）`, `- Source files: ${r.files.total} (in modules ${r.files.assigned} / excluded ${r.files.excluded} / unassigned ${r.files.unassigned.length})`),
    tr(`- コード単位: ${u.total}（対象外 ${u.excluded} / 未所属 ${u.unassigned.length}）`, `- Code units: ${u.total} (excluded ${u.excluded} / unassigned ${u.unassigned.length})`),
    tr(`- 詳細設計での記載: ${u.design.covered}/${u.design.of}（${u.design.pct}%）`, `- Described in module designs: ${u.design.covered}/${u.design.of} (${u.design.pct}%)`),
    tr(`- 機能での網羅（入口のみ）: ${u.features.covered}/${u.features.of}（${u.features.pct}%）`, `- Covered by features (entry points only): ${u.features.covered}/${u.features.of} (${u.features.pct}%)`),
    '',
    tr('## モジュール別', '## By module'),
    '',
    tr('> 用語: ソースファイル = 解析対象の 1 ファイル / ユニット = ファイル内の検査単位（画面・ルート・ジョブ・テーブルなど）。トークンは文字数からの概算です。', '> Terms: source file = one analysed file / unit = something checked inside a file (screen, route, job, table, ...). Tokens are estimated from the number of characters.'),
    tr(`> 1 モジュール = 設計書 1 冊を 1 つのサブエージェントが読む量の目安: 約 ${TOKEN_BUDGET / 1000}k トークン以内。超えるモジュールは分割を検討してください。`, `> One module = one design document, read by one subagent: keep it within about ${TOKEN_BUDGET / 1000}k tokens. Consider splitting larger modules.`),
    '',
    tr('| モジュール | ソースファイル数 | 推定トークン | ユニット数 | 設計書に記載済みのユニット | 設計書 | 規模 |', '| Module | Source files | Est. tokens | Units | Units described | Design | Size |'),
    '|---|---:|---:|---:|---:|---|---|',
    ...r.modules.map((m) => `| ${m.id} ${m.title} | ${m.files} | ${fmtTokens(m.tokens)} | ${m.units} | ${m.in_design} | ${m.has_doc ? tr('あり', 'yes') : tr('未作成', 'not written')} | ${sizeNote(m.tokens)} |`),
  ];
  const table = (title, list) => {
    if (!list.length) return;
    L.push('', `## ${title} (${list.length})`, '', tr('| ID | 種別 | 名前 | 場所 | モジュール |', '| ID | Kind | Name | Location | Module |'), '|---|---|---|---|---|');
    for (const x of list.slice(0, 300)) L.push(`| ${x.id} | ${x.kind} | \`${x.name.replace(/\|/g, '\\|')}\` | \`${x.at}\` | ${x.modules.join(', ')} |`);
    if (list.length > 300) L.push('', `… ${list.length - 300} more in code-units.json`);
  };
  table(tr('機能に対応していない入口', 'Entry points mapped to no feature'), u.features.missing);
  table(tr('詳細設計に記載がない単位', 'Units not described in a module design'), u.design.missing);
  table(tr('どのモジュールにも属さない単位', 'Units in no module'), u.unassigned);
  if (r.files.unassigned.length) {
    L.push('', `## ${tr('どのモジュールにも属さないファイル', 'Files in no module')} (${r.files.unassigned.length})`, '', ...r.files.unassigned.slice(0, 300).map((f) => `- \`${f}\``));
  }
  if (r.files.overlapping.length) {
    L.push('', `## ${tr('複数モジュールに重複するファイル', 'Files in more than one module')} (${r.files.overlapping.length})`, '', ...r.files.overlapping.slice(0, 100).map((f) => `- \`${f.file}\` → ${f.modules.join(', ')}`));
  }
  return `${L.join('\n')}\n`;
}
