import fs from 'node:fs';
import path from 'node:path';
import { exists, listFiles, readJson, readText, readYaml, sha256Text } from './fsutil.js';
import { matchSpec } from './glob.js';
import { PATTERNS, UNIT_KINDS } from './inventory-patterns.js';
import { estimateTokens } from './tokens.js';

// Code-unit inventory: the mechanical basis of "nothing was missed".
// - units: entry points and data definitions found by the pattern table
// - files: every source file (used to check that modules partition the code)
// Coverage is computed against three things: module assignment (modules.yaml paths),
// module design docs (design.md mentions each unit) and features (entry units only).

/** Files that hold configuration/data, not code: they need not belong to a module. */
export const NON_CODE_EXT = new Set(['md', 'json', 'yaml', 'yml', 'xml', 'toml', 'ini', 'properties', 'txt', 'csv', 'lock']);

export function unitId(u) {
  return `U-${sha256Text(`${u.kind}|${u.root}|${u.file}|${u.name}`).slice(0, 8)}`;
}

function compilePatterns(config) {
  const disabled = new Set(config.inventory?.disable ?? []);
  const builtin = PATTERNS.filter((x) => !disabled.has(x.id));
  const custom = (config.inventory?.patterns ?? []).map((x) => ({
    id: x.id ?? 'custom',
    kind: x.kind,
    files: new RegExp(x.files),
    pattern: x.pattern ? new RegExp(x.pattern, x.flags ?? 'm') : null,
    name: x.pattern ? (m) => m[x.name_group ?? 1] ?? m[0] : undefined,
    custom: true,
  }));
  for (const c of custom) if (!UNIT_KINDS[c.kind]) throw new Error(`inventory.patterns ${c.id}: unknown kind ${c.kind} (one of ${Object.keys(UNIT_KINDS).join(', ')})`);
  return [...builtin, ...custom].map((x) => ({
    ...x,
    re: x.pattern ? new RegExp(x.pattern.source, x.pattern.flags.includes('g') ? x.pattern.flags : `${x.pattern.flags}g`) : null,
  }));
}

const lineAt = (text, index) => {
  let n = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) n++;
  return n;
};

/**
 * Scan one code root. `langOf(ext)` and `ignoreDir(name)` come from the scanner's data tables.
 * Returns { files: [{root,file,lines,tokens}], units: [...] }.
 */
export function scanRoot({ id, abs }, config, { langOf, ignoreDir }) {
  const patterns = compilePatterns(config);
  const rels = listFiles(abs, { ignore: (_rel, ent) => ent.isDirectory() && (ignoreDir(ent.name) || ent.name.startsWith('.')) });
  const files = [];
  const units = [];
  const seen = new Set();
  for (const rel of rels) {
    const ext = rel.includes('.') ? rel.split('.').pop().toLowerCase() : '';
    const lang = langOf(ext);
    const applicable = patterns.filter((x) => x.files.test(rel));
    if (!lang && !applicable.length) continue;
    let text = null;
    const read = () => {
      if (text === null) {
        try {
          const st = fs.statSync(path.join(abs, rel));
          text = st.size < 2_000_000 ? fs.readFileSync(path.join(abs, rel), 'utf8') : '';
        } catch {
          text = '';
        }
      }
      return text;
    };
    if (lang && !NON_CODE_EXT.has(ext)) files.push({ root: id, file: rel, lang, lines: read().split('\n').length, tokens: estimateTokens(read()) });
    for (const x of applicable) {
      const add = (name, line) => {
        const u = { kind: x.kind, name: String(name).trim().slice(0, 160) || rel, root: id, file: rel, line, pattern: x.id };
        u.id = unitId(u);
        if (seen.has(u.id)) return;
        seen.add(u.id);
        units.push(u);
      };
      if (!x.re) {
        add(x.name ? x.name(null, rel) : rel, 1);
        continue;
      }
      const t = read();
      x.re.lastIndex = 0;
      for (const m of t.matchAll(x.re)) add(x.name ? x.name(m, rel) : m[1] ?? m[0], lineAt(t, m.index));
    }
  }
  return { files, units };
}

// ---------------------------------------------------------------- scope (exclusions with reasons)

export function loadScope(p) {
  const s = readYaml(p.scope, { exclude: [] }) ?? {};
  const exclude = (s.exclude ?? []).map((e, i) => ({ ...e, index: i }));
  const problems = exclude.filter((e) => !e.reason).map((e) => `scope.yaml exclude[${e.index}]: reason is required`);
  return { exclude, problems };
}

/**
 * The exclusion that applies to a unit or a file, or null.
 * An entry with `kinds` excludes only units of those kinds (optionally under `paths`); it never
 * excludes files, so the code around an excluded entry point still has to belong to a module.
 * An entry with `paths` and no `kinds` excludes the files and every unit in them.
 */
export function exclusionFor(scope, item) {
  for (const e of scope.exclude) {
    if (e.root && e.root !== item.root) continue;
    if (e.units?.includes(item.id)) return e;
    if (e.kinds) {
      if (item.kind && e.kinds.includes(item.kind) && (!e.paths || e.paths.some((g) => matchSpec(g, item.root, item.file)))) return e;
      continue;
    }
    if (e.paths?.some((g) => matchSpec(g, item.root, item.file))) return e;
  }
  return null;
}

/** A `kinds` entry whose `paths` match a file: it excludes the units there, not the file itself. */
export function kindScopedEntryFor(scope, file) {
  return scope.exclude.find((e) => e.kinds && e.paths && (!e.root || e.root === file.root) && e.paths.some((g) => matchSpec(g, file.root, file.file))) ?? null;
}

// ---------------------------------------------------------------- modules

/** Module ids whose `paths` match an item (normally exactly one). */
export function modulesFor(modules, item) {
  return modules.filter((m) => (m.paths ?? []).some((g) => matchSpec(g, item.root, item.file))).map((m) => m.id);
}

// ---------------------------------------------------------------- evidence refs → units

const EV_CODE = /`ev:code:([^`\s]+)`/g;

export function parseCodeRefs(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(EV_CODE)) out.push(parseRef(m[1]));
  return out;
}

export function parseRef(ref) {
  let [file, frag] = ref.replace(/^`|`$/g, '').replace(/^ev:code:/, '').split('#');
  let root = null;
  const m = /^(SRC-\d+)\/(.*)$/.exec(file);
  if (m) [, root, file] = m;
  const lm = /^L(\d+)(?:-L?(\d+))?$/.exec(frag ?? '');
  return { root, file, a: lm ? Number(lm[1]) : null, b: lm ? Number(lm[2] ?? lm[1]) : null };
}

/** Does a ref point at the unit (same file; line inside the range, or whole-file ref)? */
export function refCovers(ref, u) {
  if (ref.file !== u.file || (ref.root && ref.root !== u.root)) return false;
  if (ref.a === null) return true;
  return u.line >= ref.a && u.line <= ref.b;
}

/** Units a document covers: by ev:code ref, by unit id, or by its exact name in backticks (`GET /orders`). */
export function unitsCoveredByText(text, units) {
  const refs = parseCodeRefs(text);
  return units.filter((u) => text.includes(u.id) || refs.some((r) => refCovers(r, u)) || text.includes(`\`${u.name}\``));
}

export function loadInventory(p) {
  if (!exists(p.inventory)) return null;
  return readJson(p.inventory);
}

export const readIf = (f) => (exists(f) ? readText(f) : '');
