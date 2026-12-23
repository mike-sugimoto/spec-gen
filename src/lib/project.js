import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exists, readYaml, listFiles } from './fsutil.js';
import { LABELS, setLocale } from './locale.js';

export const INSTALL_DIR = '.spec-gen';
export const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ASSETS = path.join(PKG_ROOT, 'assets');

export const DEFAULT_CONFIG = {
  version: '0.9.0',
  project: { name: 'My Product' },
  communication_language: '日本語',
  document_language: '日本語',
  paths: { workspace: 'sg-workspace', site: 'docs-site' },
  // Claude Code permissions written by install: 'standard' also allows read-only shell commands
  // (ls, find, grep, ...) so that code analysis is not stopped by prompts; 'minimal' allows only spec-gen itself.
  permissions: { level: 'standard', bash_guard: true },
  site: {
    site_url: '',
    base: '/',
    code_base_url: '',
    include_drafts: false,
    theme: 'notes', // docs-site/themes/<name>.css (notes | modern | corporate | print | your own); 'default' = Starlight standard look
  },
  build: {
    parallel: 3,
    max_iterations: 3,
    reviewers: ['evidence', 'completeness', 'consistency'],
    // P0 / P1 get every reviewer; lower priorities skip consistency (the plan's `reviewers` still wins)
    reviewers_by_priority: { P2: ['evidence', 'completeness'], P3: ['evidence', 'completeness'] },
    drift_reviewers: ['evidence'], // a done feature reopened by code / document changes
    carry_over_passes: true, // a reviewer that passed an earlier iteration of the cycle is not run again …
    always_review: ['evidence'], // … except these, which run every iteration
    lease_minutes: 30, // a feature changed within this time may still be worked on by another session
  },
  design: {
    reviewers: ['evidence', 'consistency'], // unit coverage of each design is checked by `spec-gen check M-xxx`
    drift_reviewers: ['evidence'],
    carry_over_passes: true,
    always_review: ['evidence'],
  },
  // screen captures (`spec-gen page capture`, needs Playwright: npm i -D playwright && npx playwright install chromium)
  capture: {
    base_url: '', // e.g. http://localhost:3000 — a TEST environment, never production data
    viewport: { width: 1280, height: 800 },
    full_page: true,
    wait_ms: 500, // settle time after load / each action
    storage_state: '', // Playwright storage state (logged-in session), e.g. .spec-gen/custom/auth.json (git-ignored)
    require_screenshots: true, // `page check` fails for screen pages without any screenshot
  },
  coverage: {
    min_entry_coverage: 1.0, // share of entry units (screen/route/job/...) a feature must cover; exclude the rest in scope.yaml
  },
  inventory: {
    patterns: [], // project-specific unit patterns: { id, kind, files: <regex>, pattern: <regex>, name_group: 1 }
    disable: [], // ids of built-in patterns to turn off
  },
  plan: {
    // sg-plan-reviewer before approval: auto = skip it for small clean plans (check ok, at most one module, reading
    // list within half the budget, not reopened by drift); true = every plan; false = never
    review: 'auto',
    // auto: clean plans (check ok, within budget, plan review pass or not needed) are approved automatically and only
    // the rest (concerns, OVERSIZE) go to a human; manual: a human approves every plan. Headless runs are always auto
    approval: 'auto',
    max_read_files: 20,
    max_read_tokens: 40000, // estimated tokens of the code a plan's reading list points at (0 = no limit); over it, split the feature
  },
  sources: {
    fetch_max_pages: 30,
  },
  // the outline (骨子) of the functional spec: 大項目 → 中項目, drafted from the documents and filled from the code
  outline: {
    max_groups_per_area: 8, // more 中項目 in one 大項目 → `outline check` suggests a split
    max_features_per_group: 12, // more features in one 中項目 → `outline check` suggests a split
  },
  survey: {
    lenses: ['functional-spec', 'user-manual', 'ui', 'external-api', 'code'],
    // entry-unit coverage is `coverage --gate catalog`; the outline placement is `outline check`
    coverage_reviewers: ['docs-to-catalog', 'cross-check', 'structure'],
    merge_max_tokens: 60000, // extracts above this (estimated) are merged in shards by `spec-gen catalog plan`
  },
  drift: {
    // a small drift is followed up in the drift session itself (re-read documents, rebuild module designs,
    // update the catalog) instead of one session per stage; a re-partition always goes stage by stage
    inline: true,
    inline_max_documents: 5,
    inline_max_modules: 0, // 0 = build.parallel (one wave)
  },
  labels: LABELS.ja, // `install` writes the set of the document language
  loop: {
    // `spec-gen loop`: run `claude -p "/sg-run N --headless"` session after session while there is something to build
    max_runs: 20,
    max_minutes: 480,
    max_cost_usd: 0, // 0 = no limit (uses total_cost_usd reported by `claude -p --output-format json`)
    run_timeout_minutes: 120,
    claude: 'claude', // the Claude Code CLI to launch
    claude_args: [], // extra arguments, e.g. ["--model", "sonnet"]
  },
};

export class SgError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

/** Walk up from cwd to find the directory containing .spec-gen/config.yaml */
export function findRoot(start = process.cwd()) {
  let dir = path.resolve(start);
  for (;;) {
    if (exists(path.join(dir, INSTALL_DIR, 'config.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function deepMerge(base, over) {
  if (Array.isArray(base) || Array.isArray(over) || typeof base !== 'object' || typeof over !== 'object' || !base || !over) {
    return over === undefined ? base : over;
  }
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = k in base ? deepMerge(base[k], v) : v;
  return out;
}

export function loadProject(start) {
  const root = findRoot(start);
  if (!root) throw new SgError('spec-gen is not installed here. Run `npx spec-gen install` first.', 2);
  const installDir = path.join(root, INSTALL_DIR);
  let config = deepMerge(DEFAULT_CONFIG, readYaml(path.join(installDir, 'config.yaml'), {}));
  const custom = path.join(installDir, 'custom', 'config.yaml');
  if (exists(custom)) config = deepMerge(config, readYaml(custom, {}));
  setLocale(config);
  const ws = path.join(root, config.paths.workspace);
  const p = {
    root,
    installDir,
    config,
    ws,
    site: path.join(root, config.paths.site),
    state: path.join(ws, 'state.yaml'),
    registry: path.join(ws, 'sources', 'registry.yaml'),
    catalog: path.join(ws, 'survey', 'features.yaml'),
    pagesCatalog: path.join(ws, 'survey', 'pages.yaml'),
    pages: path.join(ws, 'pages'),
    deferred: path.join(ws, 'survey', 'deferred.yaml'),
    decisions: path.join(ws, 'decisions.md'),
    features: path.join(ws, 'features'),
    design: path.join(ws, 'design'),
    modules: path.join(ws, 'design', 'modules.yaml'),
    outline: path.join(ws, 'outline', 'outline.yaml'),
    inventory: path.join(ws, 'sources', 'code', 'inventory.json'),
    scope: path.join(ws, 'sources', 'code', 'scope.yaml'),
    log: path.join(ws, 'sessions', 'log.md'),
    locks: path.join(ws, '.locks'),
    rel: (abs) => path.relative(root, abs).split(path.sep).join('/'),
  };
  return p;
}

// ---------------------------------------------------------------- state

export const PHASES = {
  init: ['product', 'documents', 'code', 'site', 'templates'],
  // the outline (骨子) first: hypotheses from the documents → 大項目・中項目 → human approval (G1c)
  outline: ['hypothesis', 'skeleton', 'skeleton_approved'],
  design: ['inventory', 'modules', 'modules_approved'],
  survey: ['extract', 'merge', 'coverage_review', 'catalog_approved', 'pages', 'pages_approved'],
  build: [],
  publish: [],
};
export const PHASE_ORDER = Object.keys(PHASES);
/**
 * Steps that run beside the feature build instead of before it: once the catalog is approved, pages (screens /
 * external interfaces, captures) need a test environment and must never hold up /sg-run or `spec-gen loop`.
 */
export const SIDE_STEPS = { survey: ['pages', 'pages_approved'] };
export const isSideStep = (phase, step) => SIDE_STEPS[phase]?.includes(step) ?? false;
export const STEP_STATUSES = ['pending', 'in-progress', 'done', 'skipped'];

export function defaultState() {
  const steps = {};
  for (const [ph, list] of Object.entries(PHASES)) {
    if (list.length) steps[ph] = Object.fromEntries(list.map((s) => [s, 'pending']));
  }
  return { phase: 'init', steps, history: [] };
}

export function loadState(p) {
  return deepMerge(defaultState(), migrateState(readYaml(p.state, {})));
}

/**
 * state.yaml from before v0.6 has no `outline` phase; its hypothesis step was `design.outline`. Move that step, and when
 * the catalog is already approved skip the skeleton: features keep their categories and building goes on (an outline
 * can still be adopted with `/sg-plan outline skeleton`). Before the catalog approval the skeleton comes first, as in a
 * new workspace. Applied on every read; the next `state set` writes it back.
 */
export function migrateState(s) {
  const steps = s?.steps;
  if (!steps || steps.outline) return s;
  const old = steps.design?.outline;
  if (steps.design) delete steps.design.outline;
  const approved = ['done', 'skipped'].includes(steps.survey?.catalog_approved);
  if (old === undefined && !approved) return s;
  const closed = (v) => ['done', 'skipped'].includes(v);
  steps.outline = {
    hypothesis: old ?? (approved ? 'skipped' : 'pending'),
    skeleton: approved ? 'skipped' : 'pending',
    skeleton_approved: approved ? 'skipped' : 'pending',
  };
  if (approved && !closed(steps.outline.hypothesis)) steps.outline.hypothesis = 'skipped';
  (s.history ??= []).push({
    at: new Date().toISOString(),
    note: `migrated to v0.6: design.outline → outline.hypothesis${approved ? '; skeleton skipped (catalog already approved)' : ''}`,
  });
  return s;
}

// ---------------------------------------------------------------- registry & catalog

export function loadRegistry(p) {
  const r = readYaml(p.registry, { sources: [] });
  r.sources ??= [];
  return r;
}

export function loadCatalog(p) {
  const c = readYaml(p.catalog, { features: [] });
  c.features ??= [];
  return c;
}

/** Catalog entries of a kind: features.yaml `features:` or design/modules.yaml `modules:`. */
export function loadItems(p, kind = 'feature') {
  const k = ITEM_KINDS[kind];
  const c = readYaml(p[k.catalog], { [k.list]: [] }) ?? {};
  return c[k.list] ?? [];
}

export function loadDeferred(p) {
  const d = readYaml(p.deferred, { items: [] });
  d.items ??= [];
  return d;
}

/**
 * Work items share one lifecycle (state file frontmatter + document + reviews/):
 * - feature (F-xxx): functional spec, state in plan.md, document spec.md
 * - module  (M-xxx): detailed design of one system-structure unit, state in packet.md, document design.md
 * `plan` / `spec` keep their historical names: plan = state file, spec = document.
 */
export const ITEM_KINDS = {
  feature: { prefix: 'F', dir: 'features', catalog: 'catalog', list: 'features', state: 'plan.md', doc: 'spec.md', template: 'feature-spec', command: 'feature' },
  page: { prefix: 'P', dir: 'pages', catalog: 'pagesCatalog', list: 'pages', state: 'page.md', doc: 'page.md', template: 'page-spec', command: 'page' },
  module: { prefix: 'M', dir: 'design', catalog: 'modules', list: 'modules', state: 'packet.md', doc: 'design.md', template: 'module-design', command: 'design' },
};

export const kindOfId = (id) => (/^M/i.test(String(id)) ? 'module' : /^P/i.test(String(id)) ? 'page' : 'feature');

/** Item folders are named `F-001-slug` / `M-001-slug`. Returns { id, kind, name, dir, plan, spec } */
export function featureDirs(p, kind = 'feature') {
  const k = ITEM_KINDS[kind];
  const root = p[k.dir];
  if (!exists(root)) return [];
  const re = new RegExp(`^(${k.prefix}-\\d+)`);
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && re.test(d.name))
    .map((d) => {
      const id = d.name.match(re)[1];
      const dir = path.join(root, d.name);
      return { id, kind, name: d.name, dir, plan: path.join(dir, k.state), spec: path.join(dir, k.doc) };
    })
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

export function findFeature(p, id) {
  const kind = kindOfId(id);
  const norm = normalizeFeatureId(id);
  const f = featureDirs(p, kind).find((x) => x.id === norm);
  if (!f) {
    const k = ITEM_KINDS[kind];
    throw new SgError(`${kind} ${id} not found under ${p.rel(p[k.dir])}/ (run \`spec-gen ${k.command} scaffold\`?)`);
  }
  return f;
}

export function normalizeFeatureId(id) {
  const m = String(id).toUpperCase().match(/^([FMP])-?(\d+)$/);
  if (!m) throw new SgError(`invalid id: ${id} (expected F-001, M-001 or P-001)`);
  return `${m[1]}-${m[2].padStart(3, '0')}`;
}

export function nextId(prefix, existing) {
  let max = 0;
  for (const id of existing) {
    const m = String(id).match(new RegExp(`^${prefix}-(\\d+)$`));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

// ---------------------------------------------------------------- templates

/** Resolution order: workspace/outputs/templates → .spec-gen/custom/templates → .spec-gen/templates */
export function templateDirs(p) {
  return [
    path.join(p.ws, 'outputs', 'templates'),
    path.join(p.installDir, 'custom', 'templates'),
    path.join(p.installDir, 'templates'),
  ];
}

export function resolveTemplate(p, name) {
  const candidates = /\.[a-z]+$/.test(name) ? [name] : [`${name}.md`, `${name}.yaml`, name];
  for (const dir of templateDirs(p)) {
    for (const c of candidates) {
      const f = path.join(dir, c);
      if (exists(f)) return f;
    }
  }
  throw new SgError(`template not found: ${name}`);
}

export function listTemplates(p) {
  const seen = new Map();
  for (const dir of templateDirs(p).reverse()) {
    for (const f of listFiles(dir)) {
      if (f.endsWith('.gitkeep')) continue;
      seen.set(f, path.join(dir, f));
    }
  }
  return [...seen.entries()].map(([name, file]) => ({ name, file }));
}
