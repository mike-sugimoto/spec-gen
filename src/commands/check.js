import fs from 'node:fs';
import path from 'node:path';
import { findFeature, featureDirs, ITEM_KINDS, loadDeferred, loadItems, loadProject, loadRegistry, resolveTemplate, SgError } from '../lib/project.js';
import { exclusionFor, loadInventory, loadScope, modulesFor, unitsCoveredByText } from '../lib/inventory.js';
import { exists, readText, writeJson } from '../lib/fsutil.js';
import { estimateTokens } from '../lib/tokens.js';
import { parseFrontmatter } from '../lib/frontmatter.js';
import { codeRoots } from './source.js';
import { decisionIds } from './defer.js';
import { loadPages, shotsOf } from '../lib/pages.js';
import { renderBundle, writeBundle } from '../lib/bundle.js';
import { GUIDANCE, LABELS, tr } from '../lib/locale.js';

export const SECTION_RE = /<!--\s*sg:section\s+([^>]*?)\s*-->/g;
export const EV_RE = /`ev:(code|src|run|decision):([^`\s]+)`/g;
const DW_RE = /\bDW-\d{3,}\b/g;
const GUIDANCE_RE = new RegExp(`^([-*+]|\\d+\\.)?\\s*${GUIDANCE}\\s*$`);
const LEFT_GUIDANCE_RE = new RegExp(`^([-*+]|\\d+\\.)\\s*${GUIDANCE}\\s*$`); // left in a claims bullet

export async function run(_cmd, { positionals, flags }) {
  const p = loadProject();
  const has = (f) => exists(flags.plan ? f.plan : f.spec);
  const all = flags.plan ? featureDirs(p, 'feature') : [...featureDirs(p, 'feature'), ...featureDirs(p, 'module'), ...featureDirs(p, 'page')];
  const targets = flags.all ? all.filter(has) : [findFeature(p, positionals[0] ?? '')];
  if (flags.plan && targets.some((f) => f.kind !== 'feature')) throw new SgError('--plan applies to features only');
  if (flags.bundle && flags.plan) throw new SgError('--bundle applies to specs, designs and pages, not to --plan');
  if (!targets.length) throw new SgError('no specs to check');
  let failed = 0;
  const results = [];
  for (const f of targets) {
    const r = flags.plan ? checkPlan(p, f) : checkSpec(p, f);
    results.push(r);
    writeJson(path.join(f.dir, flags.plan ? 'plan-check.json' : 'check.json'), r);
    if (r.errors.length) failed++;
    if (flags.bundle && exists(f.spec)) r.bundle = p.rel(bundleFor(p, f));
    if (!flags.json) print(r);
  }
  if (flags.json) console.log(JSON.stringify(flags.all ? results : results[0], null, 2));
  return failed ? 1 : 0;
}

/** Parse `<!-- sg:section id="x" required claims -->` markers. */
export function parseSections(text) {
  const markers = [];
  for (const m of text.matchAll(SECTION_RE)) {
    const attrs = m[1];
    const id = attrs.match(/id\s*=\s*"([^"]+)"/)?.[1];
    if (!id) continue;
    markers.push({
      id,
      required: /\brequired\b/.test(attrs),
      claims: /\bclaims\b/.test(attrs),
      diagram: /\bdiagram\b/.test(attrs),
      index: m.index,
      end: m.index + m[0].length,
      line: text.slice(0, m.index).split('\n').length,
    });
  }
  return markers.map((mk, i) => ({ ...mk, body: text.slice(mk.end, markers[i + 1]?.index ?? text.length) }));
}

export function checkSpec(p, f) {
  const labels = p.config.labels;
  const errors = [];
  const warnings = [];
  const stats = { sections: 0, diagrams: 0, claims: { confirmed: 0, inferred: 0, gap: 0 }, refs: { code: 0, src: 0, run: 0, decision: 0 }, dw: 0 };
  if (!exists(f.spec)) {
    return { feature: f.id, ok: false, errors: [`${path.basename(f.spec)} not found: ${p.rel(f.spec)}`], warnings, stats };
  }
  const raw = readText(f.spec);
  const { data: fm, body } = parseFrontmatter(raw);
  const offset = raw.split('\n').length - body.split('\n').length; // frontmatter lines
  const idKey = f.kind === 'module' ? 'module' : f.kind === 'page' ? 'page' : 'feature';
  if (fm[idKey] && fm[idKey] !== f.id) errors.push(`frontmatter ${idKey}=${fm[idKey]} does not match folder ${f.id}`);

  // 1. required sections from the resolved template
  const tplSections = parseSections(readText(resolveTemplate(p, ITEM_KINDS[f.kind ?? 'feature'].template)));
  const specSections = parseSections(body);
  stats.sections = specSections.length;
  const specById = new Map(specSections.map((s) => [s.id, s]));
  const requiredIds = new Set(tplSections.filter((s) => s.required).map((s) => s.id));
  if (f.kind === 'page') for (const id of pageRequired(p, f, errors)) requiredIds.add(id);
  for (const t of [...requiredIds].map((id) => ({ id }))) {
    const s = specById.get(t.id);
    if (!s) {
      errors.push(`missing required section "${t.id}" (keep the <!-- sg:section --> markers from the template)`);
      continue;
    }
    const content = meaningfulLines(s.body).join('\n').trim();
    if (!content) errors.push(`section "${t.id}" is empty (write ${tr('該当なし', 'N/A')} with a reason if nothing applies)`);
  }
  if (/\{\{[^}]+\}\}/.test(body)) {
    const ln = body.split('\n').findIndex((l) => /\{\{[^}]+\}\}/.test(l)) + 1 + offset;
    errors.push(`L${ln}: unreplaced template placeholder {{…}}`);
  }
  checkDiagrams(tplSections, specSections, { errors, stats });
  checkTables(body, offset, errors);

  // 2. claim lines in `claims` sections must carry a confidence label + matching evidence
  const claimSectionIds = new Set([...tplSections, ...specSections].filter((s) => s.claims).map((s) => s.id));
  for (const { ln, section, text: t } of claimLines(body, offset, claimSectionIds)) {
    if (LEFT_GUIDANCE_RE.test(t)) {
      errors.push(`L${ln} [${section}]: template guidance left in the spec — replace it or write ${tr('該当なし（理由）', 'N/A (reason)')}`);
      continue;
    }
    if (/該当なし|N\/A/.test(t) && claimKind(t, labels) !== 'confirmed') continue;
    const kind = claimKind(t, labels);
    if (!kind) {
      errors.push(`L${ln} [${section}]: claim without confidence label (${labels.confirmed}/${labels.inferred}/${labels.gap})`);
      continue;
    }
    stats.claims[kind]++;
    const refs = [...t.matchAll(EV_RE)].map((m) => m[1]);
    if (kind === 'confirmed' && !refs.some((r) => r === 'code' || r === 'run')) {
      errors.push(`L${ln} [${section}]: ${labels.confirmed} needs code or runtime evidence (\`ev:code:path#L10-L20\`)`);
    }
    if (kind === 'inferred' && !refs.length) warnings.push(`L${ln} [${section}]: ${labels.inferred} without any evidence ref`);
    if (kind === 'gap' && !DW_RE.test(t)) errors.push(`L${ln} [${section}]: ${labels.gap} must reference a deferred item (DW-001). Use \`spec-gen defer add\``);
    DW_RE.lastIndex = 0;
  }

  // 3. every evidence reference must resolve
  checkRefs(p, body, offset, { errors, warnings, stats });

  // 4. a module design must describe every code unit assigned to the module (MECE with the inventory)
  if (f.kind === 'module') checkModuleUnits(p, f, body, { errors, warnings, stats });
  if (f.kind === 'page') checkPageShots(p, f, body, { errors, warnings, stats });
  const total = stats.claims.confirmed + stats.claims.inferred + stats.claims.gap;
  if (total === 0) errors.push('no labeled claims found — the spec has no verifiable content');
  return { feature: f.id, ok: errors.length === 0, checked_at: new Date().toISOString(), errors, warnings, stats };
}

/** Cells of a Markdown table row; `\\|` is a literal bar (also inside backticks, as GitHub and Starlight read it). */
export const tableCells = (row) => row.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());

/** Every table row needs as many cells as the header: with fewer, evidence lands in the wrong column; more are not shown. */
export function checkTables(body, offset, errors) {
  const lines = body.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, '')).split('\n');
  let fence = null;
  let width = 0; // cells of the current table's header, 0 outside a table
  lines.forEach((line, i) => {
    const t = line.trim();
    const mark = t.match(/^(`{3,}|~{3,})/)?.[1];
    if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence ? null : mark;
    if (fence || !t.startsWith('|')) {
      width = 0;
      return;
    }
    if (!width) {
      if (/^\|[\s:|-]+$/.test((lines[i + 1] ?? '').trim())) width = tableCells(t).length;
      return;
    }
    const n = tableCells(t).length;
    if (n !== width) errors.push(`L${i + 1 + offset}: table row has ${n} cell(s), its header has ${width} (leave a cell empty rather than out; write a bar inside a cell as \\|)`);
  });
}

const MERMAID_RE = /^```mermaid\s*$/gm;

/**
 * Sections marked `diagram` in the template must show a Mermaid diagram: always when the section is required,
 * otherwise whenever it has content other than 「該当なし（理由）」. Diagrams are what makes a spec readable at a glance.
 */
export function checkDiagrams(tplSections, docSections, { errors, stats }) {
  const want = new Map(tplSections.filter((s) => s.diagram).map((s) => [s.id, s]));
  for (const s of docSections) if (s.diagram && !want.has(s.id)) want.set(s.id, s);
  for (const s of docSections) stats.diagrams = (stats.diagrams ?? 0) + (s.body.match(MERMAID_RE)?.length ?? 0);
  for (const [id, t] of want) {
    const s = docSections.find((x) => x.id === id);
    if (!s) continue; // a missing required section is reported elsewhere
    const content = meaningfulLines(s.body);
    if (!t.required && (!content.length || (content.length <= 2 && content.some((l) => /該当なし|N\/A/.test(l))))) continue;
    if (!(s.body.match(MERMAID_RE)?.length)) errors.push(`section "${id}" needs a Mermaid diagram (\`\`\`mermaid … \`\`\`)${t.required ? '' : tr(' or 該当なし（理由）', ' or N/A (reason)')}`);
  }
}

/** Write `<item>/evidence-bundle.md`: each confirmed / inferred claim with excerpts of what it cites. */
export function bundleFor(p, f) {
  const raw = readText(f.spec);
  const { body } = parseFrontmatter(raw);
  const offset = raw.split('\n').length - body.split('\n').length;
  const tpl = parseSections(readText(resolveTemplate(p, ITEM_KINDS[f.kind ?? 'feature'].template)));
  const ids = new Set([...tpl, ...parseSections(body)].filter((x) => x.claims).map((x) => x.id));
  const claims = claimLines(body, offset, ids)
    .map((c) => ({ ...c, kind: claimKind(c.text, p.config.labels) }))
    .filter((c) => c.kind === 'confirmed' || c.kind === 'inferred');
  const sources = new Map(loadRegistry(p).sources.map((x) => [x.id, x]));
  const ctx = {
    roots: codeRoots(p),
    digestOf: (sid) => (sources.get(sid)?.digest ? path.join(p.ws, 'sources', sources.get(sid).digest) : null),
    decisions: exists(p.decisions) ? readText(p.decisions) : '',
    rel: (abs) => p.rel(abs),
  };
  return writeBundle(f.dir, renderBundle(f.id, raw, claims, ctx));
}

/**
 * The confidence label a claim line carries (`confirmed` / `inferred` / `gap`), or null. The built-in labels of every
 * language count besides the configured ones, so documents written before a language or label change stay valid.
 */
export function claimKind(text, labels) {
  const has = (kind) => [labels, LABELS.ja, LABELS.en].some((set) => set[kind] && text.includes(set[kind]));
  return ['confirmed', 'inferred', 'gap'].find(has) ?? null;
}

/**
 * Claim lines of a document: top-level bullets and table body rows inside `claims` sections
 * (indented bullets are free text). `ln` is the line number in the file (frontmatter included).
 */
export function claimLines(body, offset, claimSectionIds) {
  const out = [];
  for (const s of parseSections(body).filter((x) => claimSectionIds.has(x.id))) {
    const startLine = body.slice(0, s.end).split('\n').length + offset;
    let tableRow = -1;
    s.body.split('\n').forEach((line, i) => {
      const t = line.trim();
      if (t.startsWith('|')) {
        tableRow++;
        if (tableRow === 0 || /^\|[\s:|-]+\|?$/.test(t)) return; // header / separator
      } else {
        tableRow = -1;
      }
      if (/^([-*+]|\d+\.)\s+/.test(line) || tableRow > 0) out.push({ ln: startLine + i, section: s.id, text: t });
    });
  }
  return out;
}

/** Sections a page must have, by its surface in pages.yaml: screens show UI, interfaces (api / command) show the external spec. */
function pageRequired(p, f, errors) {
  const page = loadPages(p).find((x) => x.id === f.id);
  if (!page) {
    errors.push(`${f.id} is not in survey/pages.yaml`);
    return [];
  }
  return page.surface === 'screen' ? ['screenshots', 'elements', 'flows'] : ['interface'];
}

/** Screen pages embed their captures; `ev:run:shot:<file>` and `](shots/<file>)` must point at real files. */
function checkPageShots(p, f, body, { errors, warnings, stats }) {
  const page = loadPages(p).find((x) => x.id === f.id);
  const shots = new Set(shotsOf(p, f.id));
  stats.shots = { available: shots.size, embedded: 0 };
  for (const m of body.matchAll(/`ev:run:shot:([^`\s]+)`/g)) if (!shots.has(m[1])) errors.push(`ev:run:shot:${m[1]} — no such file in ${p.rel(path.join(f.dir, 'shots'))}/`);
  const embedded = new Set([...body.matchAll(/!\[[^\]]*\]\(shots\/([^)\s]+)\)/g)].map((m) => decodeURIComponent(m[1])));
  stats.shots.embedded = embedded.size;
  for (const e of embedded) if (!shots.has(e)) errors.push(`image shots/${e} does not exist (capture it with \`spec-gen page capture ${f.id}\` or put the file there)`);
  if (page?.surface === 'screen') {
    if (!embedded.size) (p.config.capture?.require_screenshots === false ? warnings : errors).push('screen page embeds no screenshot (`![state](shots/<file>.png)` in the `screenshots` section)');
    for (const s of shots) if (!embedded.has(s)) warnings.push(`capture shots/${s} is not used in the page`);
  }
}

function checkModuleUnits(p, f, body, { errors, warnings, stats }) {
  const inv = loadInventory(p);
  if (!inv) {
    warnings.push('no code inventory — unit coverage not checked (run `spec-gen code inventory`)');
    return;
  }
  const scope = loadScope(p);
  const modules = loadItems(p, 'module');
  const mine = inv.units.filter((u) => !exclusionFor(scope, u) && modulesFor(modules, u)[0] === f.id);
  const covered = new Set(unitsCoveredByText(body, mine).map((u) => u.id));
  const missing = mine.filter((u) => !covered.has(u.id));
  stats.units = { total: mine.length, covered: covered.size };
  for (const u of missing.slice(0, 30)) {
    errors.push(`unit ${u.id} (${u.kind} \`${u.name}\` at ${u.root}/${u.file}#L${u.line}) is not described — cite it with ev:code, its id, or its name in backticks`);
  }
  if (missing.length > 30) errors.push(`… and ${missing.length - 30} more undescribed unit(s) (see packet.md)`);
}

/** Plan sections by their number: "## 3. 読むべきコード" → sections['3']. */
export function planSections(body) {
  const out = {};
  for (const chunk of body.split(/^## /m).slice(1)) {
    const n = chunk.match(/^(\d+)\./)?.[1];
    if (n) out[n] = chunk.slice(chunk.indexOf('\n') + 1);
  }
  return out;
}

/**
 * Deterministic part of plan review: every reference resolves (no invented files or
 * line ranges), the reading list (section 3) is non-empty and within the size budget.
 */
export function checkPlan(p, f) {
  const errors = [];
  const warnings = [];
  const stats = { refs: { code: 0, src: 0, run: 0, decision: 0 }, dw: 0, entry_points: 0, read_files: 0, read_tokens: 0 };
  if (!exists(f.plan)) return { feature: f.id, kind: 'plan', ok: false, errors: [`plan.md not found: ${p.rel(f.plan)}`], warnings, stats };
  const raw = readText(f.plan);
  const { body } = parseFrontmatter(raw);
  const offset = raw.split('\n').length - body.split('\n').length;
  checkRefs(p, body, offset, { errors, warnings, stats });
  const sec = planSections(body);
  const refsOf = (text, kind) => [...(text ?? '').matchAll(EV_RE)].filter((m) => m[1] === kind).map((m) => m[2]);
  stats.entry_points = refsOf(sec['2'], 'code').length;
  const files = new Set(refsOf(sec['3'], 'code').map((r) => r.split('#')[0]));
  stats.read_files = files.size;
  if (!files.size) errors.push('section 3 (code to read) has no `ev:code:` reference — the writer would have to explore');
  if (!stats.entry_points) warnings.push('section 2 (entry points) has no `ev:code:` reference');
  const max = p.config.plan?.max_read_files ?? 20;
  if (files.size > max) warnings.push(`reading list has ${files.size} files (> ${max}) — consider splitting the feature`);
  // what the writer must read, in tokens (a line range counts only its lines): the split guide besides the file count
  stats.read_tokens = readingTokens(codeRoots(p), refsOf(sec['3'], 'code'));
  const maxTokens = p.config.plan?.max_read_tokens ?? 40000;
  if (maxTokens && stats.read_tokens > maxTokens) {
    warnings.push(`reading list is about ${stats.read_tokens} tokens (> ${maxTokens}) — propose a split into smaller features`);
  }
  return { feature: f.id, kind: 'plan', ok: errors.length === 0, checked_at: new Date().toISOString(), errors, warnings, stats };
}

/** Estimated tokens of the code a plan's reading list points at (ranges count their lines only; shared ranges once). */
export function readingTokens(roots, refs) {
  const seen = new Set();
  let total = 0;
  for (const ref of refs) {
    if (seen.has(ref)) continue;
    seen.add(ref);
    let [file, frag] = ref.split('#');
    let cands = roots;
    const m = file.match(/^(SRC-\d+)\/(.*)$/);
    if (m) {
      cands = roots.filter((r) => r.id === m[1]);
      file = m[2];
    }
    const hit = cands.map((r) => path.join(r.abs, file)).find((f) => exists(f) && fs.statSync(f).isFile());
    if (!hit) continue;
    let text = readText(hit);
    const lm = frag?.match(/^L(\d+)(?:-L?(\d+))?$/);
    if (lm) text = text.split('\n').slice(Number(lm[1]) - 1, Number(lm[2] ?? lm[1])).join('\n');
    total += estimateTokens(text);
  }
  return total;
}

/** Resolve every `ev:` reference and DW id in a text (spec or plan). */
export function checkRefs(p, body, offset, { errors, warnings, stats }) {
  const roots = codeRoots(p);
  const reg = loadRegistry(p);
  const srcIds = new Map(reg.sources.map((s) => [s.id, s]));
  const decs = decisionIds(p);
  const dws = new Set(loadDeferred(p).items.map((x) => x.id));
  const lineCache = new Map();
  body.split('\n').forEach((line, i) => {
    const ln = i + 1 + offset;
    for (const m of line.matchAll(EV_RE)) {
      const [, kind, ref] = m;
      stats.refs[kind]++;
      if (kind === 'code') {
        const err = checkCodeRef(ref, roots, lineCache);
        if (err) errors.push(`L${ln}: ev:code:${ref} — ${err}`);
      } else if (kind === 'src') {
        const [sid, anchor] = ref.split('#');
        const s = srcIds.get(sid);
        if (!s) errors.push(`L${ln}: ev:src:${ref} — unknown source ${sid}`);
        else if (s.status === 'excluded') errors.push(`L${ln}: ev:src:${ref} — source ${sid} is excluded`);
        else if (anchor) {
          const digest = path.join(p.ws, 'sources', s.digest ?? '');
          if (exists(digest) && !readText(digest).includes(anchor)) warnings.push(`L${ln}: anchor "${anchor}" not found in digest of ${sid}`);
        }
      } else if (kind === 'decision') {
        if (!decs.has(ref)) errors.push(`L${ln}: ev:decision:${ref} — not found in decisions.md`);
      }
    }
    for (const m of line.matchAll(DW_RE)) {
      stats.dw++;
      if (!dws.has(m[0])) errors.push(`L${ln}: ${m[0]} not found in deferred.yaml`);
    }
  });
  if (!roots.length) warnings.push('no code source registered — ev:code refs cannot be verified');
  for (const r of roots.filter((x) => !exists(x.abs))) {
    errors.unshift(`code source ${r.id} not found on this machine (${r.abs}) — run \`spec-gen source locate ${r.id} <path>\``);
  }
}

/** Lines that carry content: no headings, comments, table header/separator rows or unfilled template guidance. */
export function meaningfulLines(body) {
  const out = [];
  let row = -1;
  for (const raw of body.replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    const t = raw.trim();
    if (t.startsWith('|')) row++;
    else row = -1;
    if (!t || /^#{1,6}\s/.test(t)) continue;
    if (row === 0 || /^\|[\s:|-]+\|?$/.test(t)) continue;
    if (GUIDANCE_RE.test(t) || /^([-*+]|\d+\.)\s*$/.test(t)) continue;
    out.push(t);
  }
  return out;
}

/** ref = [SRC-001/]relative/path[#L10[-L20]] */
export function checkCodeRef(ref, roots, cache = new Map()) {
  let [file, frag] = ref.split('#');
  let candidates = roots;
  const m = file.match(/^(SRC-\d+)\/(.*)$/);
  if (m) {
    candidates = roots.filter((r) => r.id === m[1]);
    if (!candidates.length) return `unknown code source ${m[1]}`;
    file = m[2];
  }
  if (!candidates.length) return null; // cannot verify; warned globally
  const hit = candidates.map((r) => path.join(r.abs, file)).find((f) => exists(f) && fs.statSync(f).isFile());
  if (!hit) return `file not found in code roots (${candidates.map((r) => r.id).join(', ')})`;
  if (!frag) return null;
  const lm = frag.match(/^L(\d+)(?:-L?(\d+))?$/);
  if (!lm) return `bad line fragment #${frag} (use #L10 or #L10-L20)`;
  const a = Number(lm[1]);
  const b = Number(lm[2] ?? lm[1]);
  if (!cache.has(hit)) cache.set(hit, readText(hit).split('\n').length);
  const n = cache.get(hit);
  if (a < 1 || b < a) return `invalid range L${a}-L${b}`;
  if (b > n) return `line ${b} beyond end of file (${n} lines)`;
  return null;
}

function print(r) {
  if (r.kind === 'plan') {
    console.log(`${r.feature} plan: ${r.ok ? 'PASS' : 'FAIL'}  entry points ${r.stats.entry_points}  read files ${r.stats.read_files} (~${r.stats.read_tokens} tokens)  refs code:${r.stats.refs.code} src:${r.stats.refs.src}`);
    for (const e of r.errors) console.log(`  ✖ ${e}`);
    for (const w of r.warnings.slice(0, 20)) console.log(`  ⚠ ${w}`);
    return;
  }
  const c = r.stats.claims;
  const units = r.stats.units ? `  units ${r.stats.units.covered}/${r.stats.units.total}` : '';
  console.log(`${r.feature}: ${r.ok ? 'PASS' : 'FAIL'}  claims ${c.confirmed}/${c.inferred}/${c.gap} (confirmed/inferred/gap)  diagrams ${r.stats.diagrams ?? 0}  refs code:${r.stats.refs.code} src:${r.stats.refs.src}${units}`);
  for (const e of r.errors) console.log(`  ✖ ${e}`);
  for (const w of r.warnings.slice(0, 20)) console.log(`  ⚠ ${w}`);
  if (r.bundle) console.log(`  evidence bundle: ${r.bundle}`);
  if (r.warnings.length > 20) console.log(`  … ${r.warnings.length - 20} more warnings`);
}
