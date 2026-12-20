import path from 'node:path';
import { exists, readText, readYaml, sha256Text, slugify } from './fsutil.js';
import { parseFrontmatter } from './frontmatter.js';
import { loadCatalog } from './project.js';
import { tr } from './locale.js';

/** What the two outline levels are called in the project's language. */
export const AREA = () => tr('大項目', 'area');
export const GROUP = () => tr('中項目', 'group');

/**
 * The outline (骨子) of the functional specification: 大項目 (areas, A-01) → 中項目 (groups, A-01-01) → features (F-xxx).
 * It is drafted from the documents before any code is read, approved by a human, then filled with features from the
 * code (each feature names its 中項目 in features.yaml `outline:`), and the CLI keeps the levels consistent.
 */

export const AREA_RE = /^A-\d{2,}$/;
export const GROUP_RE = /^A-\d{2,}-\d{2,}$/;
export const ORIGINS = ['docs', 'code', 'brief'];

export const outlineFile = (p) => p.outline;
export const approvedFile = (p) => path.join(p.ws, 'outline', 'approved.yaml');
export const rootOverviewFile = (p) => path.join(p.ws, 'outline', 'overview.md');

export function loadOutline(p, file = outlineFile(p)) {
  if (!exists(file)) return null;
  const o = readYaml(file, {});
  if (!o) return null;
  if (!Array.isArray(o.areas)) return { ...o, areas: [] };
  for (const a of o.areas) a.groups ??= [];
  return o;
}

/** loadOutline that never throws: a broken outline.yaml must not stop `status` / `next` (they route to its review). */
export function tryLoadOutline(p) {
  try {
    return { outline: loadOutline(p), error: null };
  } catch (e) {
    return { outline: null, error: `outline.yaml: ${e.message.split('\n')[0]}` };
  }
}

export const active = (x) => !x.out_of_scope;

/** id → { kind: 'area' | 'group', node, area } */
export function outlineIndex(o) {
  const idx = new Map();
  for (const a of o?.areas ?? []) {
    idx.set(a.id, { kind: 'area', node: a, area: a });
    for (const g of a.groups) idx.set(g.id, { kind: 'group', node: g, area: a });
  }
  return idx;
}

export const areaSlug = (a) => `${a.id}-${a.slug || slugify(a.title ?? '', a.id.toLowerCase())}`;
export const areaDir = (p, a) => path.join(p.ws, 'outline', areaSlug(a));
export const areaOverviewFile = (p, a) => path.join(areaDir(p, a), 'overview.md');

/** Structural problems of outline.yaml itself (no catalog needed). */
export function validateOutline(o, config = {}) {
  const errors = [];
  const warnings = [];
  if (!o || !Array.isArray(o.areas) || !o.areas.length) return { errors: ['outline.yaml has no areas'], warnings };
  const seen = new Set();
  const maxGroups = config.max_groups_per_area ?? 8;
  for (const [i, a] of o.areas.entries()) {
    const where = `areas[${i}]`;
    if (!AREA_RE.test(a.id ?? '')) errors.push(`${where}: id must look like A-01 (got ${a.id})`);
    if (seen.has(a.id)) errors.push(`${where}: duplicate id ${a.id}`);
    seen.add(a.id);
    if (!a.title) errors.push(`${where} (${a.id}): title is required`);
    if (!a.summary) warnings.push(`${a.id}: summary is empty`);
    if (a.origin !== undefined && !ORIGINS.includes(a.origin)) errors.push(`${a.id}: origin must be one of ${ORIGINS.join(' | ')}`);
    if (!Array.isArray(a.groups)) errors.push(`${a.id}: groups must be a list`);
    const groups = (a.groups ?? []).filter(active);
    if (active(a) && !groups.length) errors.push(`${a.id} ${a.title}: no ${GROUP()} (add groups, or set out_of_scope: true with a note)`);
    if (groups.length > maxGroups) warnings.push(`${a.id} ${a.title}: ${groups.length} ${GROUP()} (> ${maxGroups}) — consider splitting the ${AREA()}`);
    for (const [j, g] of (a.groups ?? []).entries()) {
      const gw = `${a.id}.groups[${j}]`;
      if (!GROUP_RE.test(g.id ?? '')) errors.push(`${gw}: id must look like A-01-01 (got ${g.id})`);
      if (seen.has(g.id)) errors.push(`${gw}: duplicate id ${g.id}`);
      seen.add(g.id);
      if (!g.title) errors.push(`${gw} (${g.id}): title is required`);
      if (!g.summary) warnings.push(`${g.id}: summary is empty`);
      if (g.origin !== undefined && !ORIGINS.includes(g.origin)) errors.push(`${g.id}: origin must be one of ${ORIGINS.join(' | ')}`);
      if (g.groups) errors.push(`${g.id}: only two levels (${AREA()} → ${GROUP()}); features are the third level`);
      if (active(g) && !active(a)) warnings.push(`${g.id}: active ${GROUP()} under an out-of-scope ${AREA()} ${a.id}`);
    }
  }
  return { errors, warnings };
}

/**
 * Consistency between the outline and the feature catalog: every feature sits in exactly one active 中項目,
 * every active 中項目 holds at least one feature, and sizes stay readable.
 */
export function validatePlacement(o, catalog, config = {}) {
  const errors = [];
  const warnings = [];
  const idx = outlineIndex(o);
  const maxFeatures = config.max_features_per_group ?? 12;
  const count = new Map();
  for (const f of catalog.features.filter(active)) {
    if (!f.outline) {
      errors.push(`${f.id} ${f.title ?? ''}: no ${GROUP()} (set \`outline: A-xx-yy\` in features.yaml)`);
      continue;
    }
    const hit = idx.get(f.outline);
    if (!hit) errors.push(`${f.id}: outline ${f.outline} is not in outline.yaml`);
    else if (hit.kind !== 'group') errors.push(`${f.id}: outline ${f.outline} is a ${AREA()} — place the feature in one of its ${GROUP()}`);
    else if (!active(hit.node) || !active(hit.area)) errors.push(`${f.id}: outline ${f.outline} is out of scope`);
    else count.set(f.outline, (count.get(f.outline) ?? 0) + 1);
  }
  for (const a of o.areas.filter(active)) {
    for (const g of a.groups.filter(active)) {
      const n = count.get(g.id) ?? 0;
      if (!n) errors.push(`${g.id} ${g.title}: no feature — place features here, or set out_of_scope: true with a note (documented only: add a docs-only feature)`);
      if (n > maxFeatures) warnings.push(`${g.id} ${g.title}: ${n} features (> ${maxFeatures}) — consider splitting the ${GROUP()}`);
    }
  }
  return { errors, warnings, counts: Object.fromEntries(count) };
}

/** Changes of the outline against the last approved one (skeleton approval G1, catalog approval G2). */
export function diffOutline(before, after) {
  const b = outlineIndex(before);
  const a = outlineIndex(after);
  const out = { added: [], removed: [], renamed: [], moved: [] };
  for (const [id, x] of a) {
    const y = b.get(id);
    const live = active(x.node) && active(x.area);
    if (!y || !(active(y.node) && active(y.area))) {
      if (live) out.added.push({ id, kind: x.kind, title: x.node.title, area: x.area.id, origin: x.node.origin ?? null });
      continue;
    }
    if (!live) {
      out.removed.push({ id, kind: x.kind, title: y.node.title, note: x.node.note ?? '' });
      continue;
    }
    if (y.node.title !== x.node.title) out.renamed.push({ id, kind: x.kind, from: y.node.title, to: x.node.title });
    if (x.kind === 'group' && y.area.id !== x.area.id) out.moved.push({ id, title: x.node.title, from: y.area.id, to: x.area.id });
  }
  for (const [id, y] of b) if (!a.has(id) && active(y.node)) out.removed.push({ id, kind: y.kind, title: y.node.title, note: '(deleted from outline.yaml — set out_of_scope instead)' });
  return out;
}

export const diffCount = (d) => d.added.length + d.removed.length + d.renamed.length + d.moved.length;

// ---------------------------------------------------------------- diagrams (deterministic, from the outline)

const q = (s) => String(s ?? '').replace(/"/g, "'").replace(/[\[\]{}<>|]/g, ' ').trim();
const nid = (id) => id.replace(/-/g, '_');

/** System map: product → 大項目 (with their 中項目 counts). One diagram, top-down. */
export function systemDiagram(o, title, featuresByGroup = new Map()) {
  const L = ['```mermaid', 'flowchart TB', `    ROOT["${q(title)}"]`];
  for (const a of o.areas.filter(active)) {
    const groups = a.groups.filter(active);
    const n = groups.reduce((s, g) => s + (featuresByGroup.get(g.id)?.length ?? 0), 0);
    L.push(`    ${nid(a.id)}["${a.id}<br/>${q(a.title)}<br/>${tr('中項目', 'groups')} ${groups.length}${featuresByGroup.size ? ` / ${tr('機能', 'features')} ${n}` : ''}"]`);
    L.push(`    ROOT --> ${nid(a.id)}`);
  }
  L.push('```');
  return L.join('\n');
}

/** One 大項目: 中項目 and their features (feature names only while the diagram stays small). */
export function areaDiagram(a, featuresByGroup = new Map(), maxNodes = 24) {
  const groups = a.groups.filter(active);
  const total = groups.reduce((s, g) => s + (featuresByGroup.get(g.id)?.length ?? 0), 0);
  const listFeatures = total + groups.length + 1 <= maxNodes;
  const L = ['```mermaid', 'flowchart TB', `    ${nid(a.id)}["${a.id}<br/>${q(a.title)}"]`];
  for (const g of groups) {
    const feats = featuresByGroup.get(g.id) ?? [];
    L.push(`    ${nid(g.id)}["${g.id}<br/>${q(g.title)}${listFeatures ? '' : `<br/>${tr('機能', 'features')} ${feats.length}`}"]`);
    L.push(`    ${nid(a.id)} --> ${nid(g.id)}`);
    if (listFeatures) for (const f of feats) {
      L.push(`    ${nid(f.id)}("${f.id}<br/>${q(f.title)}")`);
      L.push(`    ${nid(g.id)} --> ${nid(f.id)}`);
    }
  }
  L.push('```');
  return L.join('\n');
}

/** Active catalog features grouped by their 中項目 id. */
export function featuresByGroup(catalog) {
  const m = new Map();
  for (const f of catalog.features.filter(active)) {
    if (!f.outline) continue;
    if (!m.has(f.outline)) m.set(f.outline, []);
    m.get(f.outline).push(f);
  }
  return m;
}

/** "A-01 会員 > A-01-02 会員登録" for a feature's 中項目, or ''. `idx` is outlineIndex(o): build it once per command. */
export function placementLabel(idx, groupId) {
  const hit = idx.get(groupId);
  if (!hit) return '';
  return hit.kind === 'group' ? `${hit.area.id} ${hit.area.title} > ${hit.node.id} ${hit.node.title}` : `${hit.area.id} ${hit.area.title}`;
}

// ---------------------------------------------------------------- overview documents (roll-up)

/**
 * Overviews are written bottom-up once their children are final: a 大項目 overview when every feature of the area is
 * done, the system overview when every 大項目 overview is current. A stamp (hash of what the overview summarized)
 * tells when a child changed afterwards (stale).
 */
export function areaStamp(a, catalog, featureById) {
  const parts = [JSON.stringify({ id: a.id, title: a.title, summary: a.summary, groups: a.groups.filter(active).map((g) => [g.id, g.title, g.summary]) })];
  for (const f of catalog.features.filter((x) => active(x) && groupArea(a, x.outline))) {
    const r = featureById.get(f.id);
    parts.push(`${f.id}:${r?.hasSpec ? sha256Text(readText(r.spec)) : 'none'}`);
  }
  return sha256Text(parts.sort().join('\n')).slice(0, 16);
}

export function rootStamp(p, o) {
  const parts = [JSON.stringify(o.areas.filter(active).map((a) => [a.id, a.title, a.summary]))];
  for (const a of o.areas.filter(active)) {
    const f = areaOverviewFile(p, a);
    parts.push(`${a.id}:${exists(f) ? sha256Text(parseFrontmatter(readText(f)).body) : 'none'}`);
  }
  return sha256Text(parts.join('\n')).slice(0, 16);
}

const groupArea = (a, groupId) => a.groups.some((g) => g.id === groupId && active(g));
const stampOf = (file) => (exists(file) ? (parseFrontmatter(readText(file)).data.stamp ?? null) : null);

/**
 * State of every overview: waiting (children not final) | ready (to write) | stale (a child changed since the stamp)
 * | current. `features` is allFeatures(p) (status + spec path). Stamps are hashed only where a written, stamped overview
 * must be compared — `status` / `next` call this on every run, and while features are being built nothing is hashed.
 */
export function overviewStates(p, o, features, catalog = loadCatalog(p)) {
  const byId = new Map(features.map((f) => [f.id, f]));
  const areas = [];
  for (const a of o.areas.filter(active)) {
    const ids = catalog.features.filter((f) => active(f) && groupArea(a, f.outline)).map((f) => f.id);
    const open = ids.filter((id) => byId.get(id)?.status !== 'done');
    const file = areaOverviewFile(p, a);
    let state = 'waiting';
    if (!open.length) {
      const stamp = stampOf(file); // no stamp: not written, or written but not reviewed / stamped yet
      state = !stamp ? 'ready' : stamp === areaStamp(a, catalog, byId) ? 'current' : 'stale';
    }
    areas.push({ id: a.id, title: a.title, features: ids.length, open, file: p.rel(file), dir: p.rel(areaDir(p, a)), state });
  }
  const rootFile = rootOverviewFile(p);
  let root = 'waiting';
  if (areas.every((x) => x.state === 'current')) {
    const stamp = stampOf(rootFile);
    root = !stamp ? 'ready' : stamp === rootStamp(p, o) ? 'current' : 'stale';
  }
  return { areas, root: { id: 'root', state: root, file: p.rel(rootFile) } };
}

/** Overview targets to write now: areas first (ready / stale), then the root. */
export function pendingOverviews(states) {
  const areas = states.areas.filter((x) => x.state === 'ready' || x.state === 'stale');
  if (areas.length) return areas;
  return ['ready', 'stale'].includes(states.root.state) ? [states.root] : [];
}
