import path from 'node:path';
import fs from 'node:fs';
import { featureDirs, findFeature, loadCatalog, loadItems, loadProject, normalizeFeatureId, resolveTemplate, SgError } from '../lib/project.js';
import { exclusionFor, loadInventory, loadScope, modulesFor } from '../lib/inventory.js';
import { ensureDir, readText, slugify, withLock, writeText } from '../lib/fsutil.js';
import { parseFrontmatter, stringifyFrontmatter } from '../lib/frontmatter.js';
import { allFeatures, claimFeatures, FEATURE_STATUSES, readFeature, readyFeatures, setFeatureStatus } from '../lib/features.js';
import { active, GROUP_RE, loadOutline, outlineIndex, placementLabel } from '../lib/outline.js';
import { tr } from '../lib/locale.js';
import { GROUP } from '../lib/outline.js';

// `spec-gen feature ...` works on features (F-xxx); `spec-gen design ...` on modules (M-xxx).
// Both share the lifecycle (status / claim / ready / reviews); only scaffold differs.
export async function run(cmd, { positionals, flags }) {
  const p = loadProject();
  const kind = cmd === 'design' ? 'module' : 'feature';
  const [sub, id, status] = positionals;
  switch (sub) {
    case 'scaffold':
      return withLock(path.join(p.locks, 'catalog'), () => (kind === 'module' ? scaffoldModules(p, flags) : scaffold(p, flags)));
    case 'list':
    case undefined:
      return list(p, flags, kind);
    case 'show':
      return show(p, id);
    case 'summary':
      if (kind !== 'feature') throw new SgError('usage: spec-gen feature summary [--json] (the catalog, for its approval)');
      return summary(p, flags);
    case 'export': {
      if (kind !== 'module') throw new SgError('usage: spec-gen design export [--json]');
      const { exportDesigns } = await import('../lib/designdata.js');
      const r = exportDesigns(p);
      if (flags.json) console.log(JSON.stringify(r.summary, null, 2));
      else console.log(`exported ${r.summary.modules} module design(s): ${r.summary.entries} entries, ${r.summary.interfaces} interfaces, ${r.summary.data} data, ${r.summary.dependencies} dependencies → ${p.rel(r.index)}`);
      return 0;
    }
    case 'status': {
      if (!id || !status) throw new SgError(`usage: spec-gen ${cmd} status <ID> <status> [--note s] [--force]`);
      const f = findFeature(p, id);
      if (status === 'done' && !flags.force) {
        // done is decided by the reviews, not by whoever runs the command
        const { summarizeReviews } = await import('./review.js');
        const s = summarizeReviews(p, f);
        if (s.outcome !== 'approved') {
          throw new SgError(`${f.id}: cannot mark done — review summary is "${s.outcome}"${s.note ? ` (${s.note})` : ''}. Use --force only for a human override.`);
        }
      }
      const r = await withLock(path.join(p.locks, 'claim'), () =>
        setFeatureStatus(p, f, status, { note: typeof flags.note === 'string' ? flags.note : undefined, force: !!flags.force }),
      );
      console.log(`${f.id}: ${r.from} → ${r.to} (iteration ${r.iteration})`);
      return 0;
    }
    case 'ready': {
      let list = readyFeatures(p, flags.for ?? 'build', flags.limit ? Number(flags.limit) : Infinity, kind);
      if (flags.skipActive) list = list.filter((f) => !f.active);
      if (flags.json) {
        console.log(
          JSON.stringify(
            list.map(({ id, title, status, priority, active, idle_minutes }) => ({ id, title, status, priority, ...(active === undefined ? {} : { active, idle_minutes }) })),
            null,
            2,
          ),
        );
      } else {
        console.log(list.map((f) => `${f.id}${f.active ? `  (active ${f.idle_minutes}m ago — another session?)` : ''}`).join('\n') || '(none)');
      }
      return 0;
    }
    case 'claim': {
      const ids = positionals.slice(1).map(normalizeFeatureId);
      const owner = typeof flags.owner === 'string' ? flags.owner : undefined;
      const r = await withLock(path.join(p.locks, 'claim'), () =>
        claimFeatures(p, { ids, limit: flags.limit ? Number(flags.limit) : Infinity, owner, kind }),
      );
      if (flags.json) console.log(JSON.stringify(r, null, 2));
      else {
        console.log(r.claimed.map((f) => `${f.id}${f.resumed ? `  (resume: ${f.resumed})` : ''}`).join('\n') || '(none claimed)');
        for (const s of r.skipped) console.log(`  skipped ${s.id}: status is ${s.status}, ${s.active ? 'changed recently — another session may be on it' : 'not approved'}`);
      }
      return 0;
    }
    default:
      throw new SgError(`usage: spec-gen ${cmd} scaffold|list|show|${kind === 'module' ? 'export' : 'summary'}|status|ready|claim`);
  }
}

/** Where a catalog feature was found: documents and code agree, documents only, or code only. */
export const BASES = ['both', 'docs-only', 'code-only'];

/**
 * Catalog overview for its approval (G2): counts by category × priority and by basis, the docs-only / code-only
 * features by name and every feature per category — computed here, so the orchestrator never reads features.yaml.
 * With an outline the category is the feature's place in it (大項目 > 中項目), in outline order.
 */
export function catalogSummary(catalog, outline = null) {
  const all = catalog.features ?? [];
  const inScope = all.filter((f) => !f.out_of_scope);
  const prios = ['P0', 'P1', 'P2', 'P3'];
  const byCat = new Map();
  const idx = outline ? outlineIndex(outline) : null;
  if (outline) for (const a of outline.areas.filter(active)) for (const g of a.groups.filter(active)) byCat.set(placementLabel(idx, g.id), []);
  for (const f of inScope) {
    const c = (idx ? placementLabel(idx, f.outline) : f.category) || tr('（未分類）', '(uncategorized)');
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c).push(f);
  }
  const basis = Object.fromEntries([...BASES, 'unset'].map((b) => [b, 0]));
  for (const f of inScope) basis[BASES.includes(f.basis) ? f.basis : 'unset']++;
  return {
    total: inScope.length,
    out_of_scope: all.length - inScope.length,
    categories: [...byCat].filter(([, fs]) => fs.length || outline).map(([category, fs]) => ({
      category,
      total: fs.length,
      priority: Object.fromEntries(prios.map((pr) => [pr, fs.filter((f) => (f.priority ?? 'P2') === pr).length])),
      features: fs.map((f) => ({ id: f.id, title: f.title, priority: f.priority ?? 'P2', basis: f.basis ?? null })),
    })),
    basis,
    docs_only: inScope.filter((f) => f.basis === 'docs-only').map((f) => ({ id: f.id, title: f.title })),
    code_only: inScope.filter((f) => f.basis === 'code-only').map((f) => ({ id: f.id, title: f.title })),
  };
}

function summary(p, flags) {
  const outline = loadOutline(p);
  const s = catalogSummary(loadCatalog(p), outline);
  if (flags.json) {
    console.log(JSON.stringify(s, null, 2));
    return 0;
  }
  const names = (l) => l.map((f) => `${f.id} ${f.title}`).join(tr('、', ', ')) || tr('なし', 'none');
  const out = [
    tr(`機能 ${s.total} 件（対象外 ${s.out_of_scope} 件）`, `${s.total} features (${s.out_of_scope} out of scope)`),
    '',
    `| ${outline ? tr('大項目 > 中項目', 'Area > group') : tr('カテゴリ', 'Category')} | P0 | P1 | P2 | P3 | ${tr('計', 'Total')} |`,
    '|---|---|---|---|---|---|',
    ...s.categories.map((c) => `| ${c.category} | ${c.priority.P0} | ${c.priority.P1} | ${c.priority.P2} | ${c.priority.P3} | ${c.total} |`),
    '',
    `${tr('根拠の種類（basis）', 'Basis')}: both ${s.basis.both} / docs-only ${s.basis['docs-only']} / code-only ${s.basis['code-only']}${s.basis.unset ? ` / ${tr('未設定', 'unset')} ${s.basis.unset}` : ''}`,
    `- ${tr('docs-only（資料のみ＝未実装・廃止の疑い）', 'docs-only (documents only: perhaps not implemented or discontinued)')}: ${names(s.docs_only)}`,
    `- ${tr('code-only（コードのみ＝隠れ機能・資料の書き漏れ）', 'code-only (code only: hidden, or missing from the documents)')}: ${names(s.code_only)}`,
    '',
    ...s.categories.flatMap((c) => [tr(`**${c.category}**（${c.total} 件）: ${c.features.map((f) => `${f.id} ${f.title}（${f.priority}）`).join('、')}`, `**${c.category}** (${c.total}): ${c.features.map((f) => `${f.id} ${f.title} (${f.priority})`).join(', ')}`), '']),
  ];
  console.log(out.join('\n').trimEnd());
  return 0;
}

export function validateCatalog(catalog) {
  const errors = [];
  const ids = new Set();
  for (const [i, f] of catalog.features.entries()) {
    const where = `features[${i}]`;
    if (!/^F-\d{3,}$/.test(f.id ?? '')) errors.push(`${where}: id must look like F-001 (got ${f.id})`);
    if (ids.has(f.id)) errors.push(`${where}: duplicate id ${f.id}`);
    ids.add(f.id);
    if (!f.title) errors.push(`${where} (${f.id}): title is required`);
    if (f.priority && !/^P[0-3]$/.test(f.priority)) errors.push(`${f.id}: priority must be P0..P3`);
    if (f.basis !== undefined && !BASES.includes(f.basis)) errors.push(`${f.id}: basis must be one of ${BASES.join(' | ')}`);
    if (f.outline !== undefined && !GROUP_RE.test(String(f.outline))) errors.push(`${f.id}: outline must name a ${GROUP()} like A-01-02 (got ${f.outline})`);
  }
  for (const f of catalog.features) {
    for (const d of f.depends_on ?? []) if (!ids.has(d)) errors.push(`${f.id}: depends_on unknown feature ${d}`);
  }
  return errors;
}

function scaffold(p, flags) {
  const catalog = loadCatalog(p);
  if (!catalog.features.length) throw new SgError(`${p.rel(p.catalog)} has no features yet (run /sg-plan: survey stage)`);
  const errors = validateCatalog(catalog);
  if (errors.length) throw new SgError(`catalog invalid:\n  - ${errors.join('\n  - ')}`);
  const existing = new Map(featureDirs(p).map((f) => [f.id, f]));
  const tplText = readText(resolveTemplate(p, 'feature-plan'));
  const idx = outlineIndex(loadOutline(p));
  const { body: tplBody } = parseFrontmatter(tplText);
  let created = 0;
  for (const f of catalog.features) {
    if (existing.has(f.id) || f.out_of_scope) continue;
    const slug = f.slug || slugify(f.title, f.id.toLowerCase());
    const dir = path.join(p.features, `${f.id}-${slug}`);
    ensureDir(path.join(dir, 'reviews'));
    const fm = {
      feature: f.id,
      title: f.title,
      status: 'identified',
      priority: f.priority ?? 'P2',
      iteration: 0,
      max_iterations: p.config.build.max_iterations,
      depends_on: f.depends_on ?? [],
      // P2 / P3 skip consistency by default (build.reviewers_by_priority); edit the plan to change it
      reviewers: p.config.build.reviewers_by_priority?.[f.priority ?? 'P2'] ?? p.config.build.reviewers,
      history: [],
    };
    const body = tplBody
      .replaceAll('{{feature.id}}', f.id)
      .replaceAll('{{feature.title}}', f.title)
      .replaceAll('{{feature.summary}}', f.summary ?? '')
      .replaceAll('{{feature.category}}', f.category ?? '')
      .replaceAll('{{feature.outline}}', placementLabel(idx, f.outline) || f.category || tr('（未配置）', '(not placed)'));
    writeText(path.join(dir, 'plan.md'), stringifyFrontmatter(fm, body));
    created++;
  }
  const orphans = [...existing.keys()].filter((id) => !catalog.features.some((f) => f.id === id));
  console.log(`scaffolded ${created} new feature folder(s); total ${existing.size + created}`);
  if (orphans.length) console.log(`warning: folders not in catalog: ${orphans.join(', ')}`);
  if (flags.json) console.log(JSON.stringify({ created, orphans }));
  return 0;
}

function list(p, flags, kind = 'feature') {
  let feats = allFeatures(p, kind);
  if (flags.status) feats = feats.filter((f) => f.status === flags.status);
  if (flags.json) {
    console.log(JSON.stringify(feats.map(({ id, title, status, iteration, priority, category, hasSpec }) => ({ id, title, status, iteration, priority, category, hasSpec })), null, 2));
    return 0;
  }
  if (!feats.length) {
    console.log(kind === 'module' ? '(no modules)' : '(no features)');
    return 0;
  }
  for (const f of feats) {
    console.log(`${f.id}  ${f.status.padEnd(10)} ${f.priority}  it${f.iteration}  ${f.title}${f.category ? `  [${f.category}]` : ''}`);
  }
  const counts = FEATURE_STATUSES.map((s) => [s, feats.filter((f) => f.status === s).length]).filter(([, n]) => n);
  console.log(`— ${counts.map(([s, n]) => `${s}:${n}`).join(' ')}`);
  return 0;
}

function show(p, id) {
  const f = findFeature(p, id);
  const r = readFeature(p, f);
  const reviews = fs.existsSync(path.join(f.dir, 'reviews')) ? fs.readdirSync(path.join(f.dir, 'reviews')).filter((x) => x.endsWith('.md')) : [];
  console.log(
    JSON.stringify(
      {
        id: r.id,
        title: r.title,
        status: r.status,
        iteration: r.iteration,
        max_iterations: r.max_iterations,
        dir: p.rel(f.dir),
        plan: p.rel(f.plan),
        spec: r.hasSpec ? p.rel(f.spec) : null,
        reviews,
        history: r.plan.history ?? [],
      },
      null,
      2,
    ),
  );
  return 0;
}

// ---------------------------------------------------------------- modules (detailed design)

export function validateModules(modules) {
  const errors = [];
  const ids = new Set();
  for (const [i, m] of modules.entries()) {
    const where = `modules[${i}]`;
    if (!/^M-\d{3,}$/.test(m.id ?? '')) errors.push(`${where}: id must look like M-001 (got ${m.id})`);
    if (ids.has(m.id)) errors.push(`${where}: duplicate id ${m.id}`);
    ids.add(m.id);
    if (!m.title) errors.push(`${where} (${m.id}): title is required`);
    if (!Array.isArray(m.paths) || !m.paths.length) errors.push(`${m.id}: paths (globs relative to the code root, optionally "SRC-001:glob") are required`);
  }
  for (const m of modules) for (const d of m.depends_on ?? []) if (!ids.has(d)) errors.push(`${m.id}: depends_on unknown module ${d}`);
  return errors;
}

const UNITS_START = '<!-- sg:units:start';
const UNITS_END = '<!-- sg:units:end -->';

/** The generated work packet part: the units and files this module's design must cover. */
function unitsBlock(p, m) {
  const inv = loadInventory(p);
  if (!inv) return `${UNITS_START} -->\n(${tr('インベントリ未作成', 'no inventory yet')}: \`npx spec-gen code inventory\` → \`npx spec-gen design scaffold --refresh\`)\n${UNITS_END}`;
  const scope = loadScope(p);
  const modules = loadItems(p, 'module');
  const mine = (x) => !exclusionFor(scope, x) && modulesFor(modules, x)[0] === m.id;
  const units = inv.units.filter(mine);
  const files = inv.files.filter(mine);
  const dirs = {};
  for (const f of files) {
    const d = `${f.root}/${path.posix.dirname(f.file)}`;
    dirs[d] = (dirs[d] ?? 0) + 1;
  }
  const L = [`${UNITS_START} — generated by \`spec-gen design scaffold --refresh\`; do not edit -->`, '', tr(`対象ユニット ${units.length} 件 / ソースファイル ${files.length} 件（インベントリ ${inv.generated_at}）`, `${units.length} units / ${files.length} source files (inventory ${inv.generated_at})`), ''];
  if (units.length) {
    L.push(tr('| ID | 種別 | 名前 | 場所 |', '| ID | Kind | Name | Location |'), '|---|---|---|---|');
    for (const u of units) L.push(`| ${u.id} | ${u.kind} | \`${u.name.replace(/\|/g, '\\|')}\` | \`ev:code:${u.root}/${u.file}#L${u.line}\` |`);
    L.push('');
  }
  L.push(tr('| ディレクトリ | ファイル数 |', '| Directory | Files |'), '|---|---:|');
  for (const [d, n] of Object.entries(dirs).sort((a, b) => b[1] - a[1]).slice(0, 80)) L.push(`| \`${d}\` | ${n} |`);
  L.push('', UNITS_END);
  return L.join('\n');
}

export function scaffoldModules(p, flags) {
  const modules = loadItems(p, 'module');
  if (!modules.length) throw new SgError(`${p.rel(p.modules)} has no modules yet (run /sg-plan: design stage)`);
  const errors = validateModules(modules);
  if (errors.length) throw new SgError(`modules.yaml invalid:\n  - ${errors.join('\n  - ')}`);
  const existing = new Map(featureDirs(p, 'module').map((f) => [f.id, f]));
  const { body: tplBody } = parseFrontmatter(readText(resolveTemplate(p, 'module-packet')));
  let created = 0;
  let refreshed = 0;
  for (const m of modules) {
    const have = existing.get(m.id);
    if (have) {
      if (!flags.refresh) continue;
      const text = readText(have.plan);
      const a = text.indexOf(UNITS_START);
      const b = text.indexOf(UNITS_END);
      if (a < 0 || b < 0) continue;
      writeText(have.plan, text.slice(0, a) + unitsBlock(p, m) + text.slice(b + UNITS_END.length));
      refreshed++;
      continue;
    }
    const slug = m.slug || slugify(m.title, m.id.toLowerCase());
    const dir = path.join(p.design, `${m.id}-${slug}`);
    ensureDir(path.join(dir, 'reviews'));
    // modules.yaml is approved by a human before scaffold (G1), so packets start as approved
    const fm = {
      module: m.id,
      title: m.title,
      status: 'approved',
      iteration: 0,
      max_iterations: p.config.build.max_iterations,
      depends_on: m.depends_on ?? [],
      reviewers: p.config.design?.reviewers ?? ['evidence', 'consistency'],
      history: [],
    };
    const body = tplBody
      .replaceAll('{{module.outline}}', (m.outline ?? []).join(', ') || tr('（未対応づけ）', '(not mapped)'))
      .replaceAll('{{module.id}}', m.id)
      .replaceAll('{{module.title}}', m.title)
      .replaceAll('{{module.summary}}', m.summary ?? '')
      .replaceAll('{{module.paths}}', (m.paths ?? []).map((g) => `- \`${g}\``).join('\n'))
      .replaceAll('{{module.units}}', unitsBlock(p, m));
    writeText(path.join(dir, 'packet.md'), stringifyFrontmatter(fm, body));
    created++;
  }
  const orphans = [...existing.keys()].filter((id) => !modules.some((m) => m.id === id));
  if (flags.quiet) return 0;
  console.log(`scaffolded ${created} new module folder(s)${flags.refresh ? `, refreshed ${refreshed}` : ''}; total ${existing.size + created}`);
  if (orphans.length) console.log(`warning: folders not in modules.yaml: ${orphans.join(', ')}`);
  return 0;
}
