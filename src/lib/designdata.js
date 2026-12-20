import path from 'node:path';
import { exists, readText, writeJson } from './fsutil.js';
import { parseFrontmatter } from './frontmatter.js';
import { featureDirs, loadCatalog, loadItems } from './project.js';
import { allFeatures } from './features.js';
import { parseSections, EV_RE, claimKind } from '../commands/check.js';
import { GUIDANCE } from './locale.js';

/**
 * Module designs are written for two readers: people read design.md (prose, diagrams), agents read the same content
 * as data. `design export` turns the fixed-column tables of each design.md into design.json and builds design/index.json
 * (which module owns a unit, uses a table, depends on another module) — deterministic, no LLM involved.
 */

// section id → key in design.json
const TABLE_SECTIONS = {
  structure: 'structure',
  entries: 'entries',
  interfaces: 'interfaces',
  data: 'data',
  dependencies: 'dependencies',
  crosscutting: 'crosscutting',
  'feature-hints': 'feature_hints',
};

const ids = (text, re) => [...new Set(text.match(re) ?? [])];

/** Rows of every Markdown table and top-level bullet in a section body. */
export function sectionItems(body, labels) {
  const items = [];
  let header = null;
  for (const raw of body.replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    const t = raw.trim();
    if (t.startsWith('|')) {
      const cells = t.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
      if (/^\|[\s:|-]+\|?$/.test(t)) continue;
      if (!header) {
        header = cells;
        continue;
      }
      const row = Object.fromEntries(header.map((h, i) => [h, cells[i] ?? '']));
      items.push(enrich({ row }, t, labels));
      continue;
    }
    header = null;
    if (/^([-*+]|\d+\.)\s+/.test(raw)) items.push(enrich({ text: t.replace(/^([-*+]|\d+\.)\s+/, '') }, t, labels));
  }
  return items.filter((x) => !(x.text && new RegExp(`^${GUIDANCE}$`).test(x.text)));
}

function enrich(item, line, labels) {
  const kind = claimKind(line, labels);
  return {
    ...item,
    ...(kind ? { label: kind } : {}),
    refs: [...line.matchAll(EV_RE)].map((m) => `ev:${m[1]}:${m[2]}`),
    units: ids(line, /\bU-[0-9a-f]{8}\b/g),
    modules: ids(line, /\bM-\d{3,}\b/g),
    features: ids(line, /\bF-\d{3,}\b/g),
    outline: ids(line, /\bA-\d{2,}-\d{2,}\b/g),
    dw: ids(line, /\bDW-\d{3,}\b/g),
  };
}

const firstParagraph = (body) =>
  body.replace(/<!--[\s\S]*?-->/g, '').split('\n').filter((l) => l.trim() && !/^#/.test(l.trim())).slice(0, 4).join(' ').trim();

export function designData(p, m, item, labels) {
  const { data: fm, body } = parseFrontmatter(readText(item.spec));
  const secs = parseSections(body);
  const out = {
    module: item.id,
    title: m?.title ?? fm.title ?? item.name,
    template: fm.template ?? null,
    status: item.status,
    outline: m?.outline ?? [],
    paths: m?.paths ?? [],
    depends_on: m?.depends_on ?? [],
    document: p.rel(item.spec),
    summary: firstParagraph(secs.find((s) => s.id === 'overview')?.body ?? ''),
    diagrams: secs.reduce((n, s) => n + (s.body.match(/^```mermaid\s*$/gm)?.length ?? 0), 0),
  };
  for (const s of secs) if (TABLE_SECTIONS[s.id]) out[TABLE_SECTIONS[s.id]] = sectionItems(s.body, labels);
  return out;
}

export function exportDesigns(p) {
  const labels = p.config.labels;
  const mods = new Map(loadItems(p, 'module').map((m) => [m.id, m]));
  const status = new Map(allFeatures(p, 'module').map((m) => [m.id, m.status]));
  const catalog = loadCatalog(p);
  const designs = [];
  for (const d of featureDirs(p, 'module')) {
    if (!exists(d.spec)) continue;
    const data = designData(p, mods.get(d.id), { ...d, status: status.get(d.id) }, labels);
    writeJson(path.join(d.dir, 'design.json'), data);
    designs.push(data);
  }
  const units = {};
  const tables = {};
  const edges = [];
  for (const d of designs) {
    for (const key of ['entries', 'data', 'interfaces', 'structure']) for (const it of d[key] ?? []) for (const u of it.units) units[u] ??= d.module;
    for (const it of d.data ?? []) {
      const name = it.row ? Object.values(it.row)[0] : it.text;
      if (!name) continue;
      const key = name.replace(/`/g, '');
      (tables[key] ??= []).push({ module: d.module, ...(it.row ? { row: it.row } : {}) });
    }
    for (const it of d.dependencies ?? []) for (const to of it.modules.filter((x) => x !== d.module)) edges.push({ from: d.module, to, ...(it.row ? { row: it.row } : { text: it.text }) });
    for (const to of d.depends_on) if (!edges.some((e) => e.from === d.module && e.to === to)) edges.push({ from: d.module, to, source: 'modules.yaml' });
  }
  const index = {
    generated_at: new Date().toISOString(),
    how_to_read: 'One entry per module design (design/M-xxx-*/design.md). Each table row of the design is an item with its cells (row), confidence label, ev: refs and the IDs it names (units U-, modules M-, features F-, outline A-, DW-). Full rows: design/M-xxx-*/design.json.',
    modules: designs.map((d) => ({
      id: d.module,
      title: d.title,
      status: d.status,
      summary: d.summary,
      outline: d.outline,
      depends_on: d.depends_on,
      features: catalog.features.filter((f) => !f.out_of_scope && (f.modules ?? []).includes(d.module)).map((f) => f.id),
      counts: Object.fromEntries(Object.values(TABLE_SECTIONS).map((k) => [k, d[k]?.length ?? 0])),
      document: d.document,
    })),
    units,
    tables,
    dependencies: edges,
  };
  const file = path.join(p.design, 'index.json');
  writeJson(file, index);
  const sum = (k) => designs.reduce((n, d) => n + (d[k]?.length ?? 0), 0);
  return { index: file, data: index, summary: { modules: designs.length, entries: sum('entries'), interfaces: sum('interfaces'), data: sum('data'), dependencies: sum('dependencies') } };
}

/** Mermaid map of the modules and their dependencies (from modules.yaml and the designs' dependency tables). */
export function moduleDiagram(index) {
  if (!index.modules.length) return '';
  const nid = (id) => id.replace(/-/g, '_');
  const L = ['```mermaid', 'flowchart TB'];
  for (const m of index.modules) L.push(`    ${nid(m.id)}["${m.id}<br/>${String(m.title).replace(/"/g, "'")}"]`);
  const seen = new Set();
  for (const e of index.dependencies) {
    const k = `${e.from}>${e.to}`;
    if (seen.has(k) || !index.modules.some((m) => m.id === e.to)) continue;
    seen.add(k);
    L.push(`    ${nid(e.from)} --> ${nid(e.to)}`);
  }
  L.push('```');
  return L.join('\n');
}
