import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exists, readYaml, listFiles } from './fsutil.js';

export const INSTALL_DIR = '.spec-gen';
/** Folder name used before v0.2 (`install` moves it to INSTALL_DIR). */
export const LEGACY_INSTALL_DIR = '_spec-gen';
export const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ASSETS = path.join(PKG_ROOT, 'assets');

export const DEFAULT_CONFIG = {
  version: '0.1.0',
  project: { name: 'My Product' },
  communication_language: '日本語',
  document_language: '日本語',
  paths: { workspace: 'sg-workspace', site: 'docs-site' },
  // Claude Code permissions written by install: 'standard' also allows read-only shell commands
  // (ls, find, grep, ...) so that code analysis is not stopped by prompts; 'minimal' allows only spec-gen itself.
  permissions: { level: 'standard' },
  site: {
    site_url: '',
    base: '/',
    code_base_url: '',
    include_drafts: false,
    theme: 'modern', // docs-site/themes/<name>.css (modern | corporate | print | your own); 'default' = Starlight standard look
  },
  build: {
    parallel: 3,
    max_iterations: 3,
    reviewers: ['evidence', 'completeness', 'consistency'],
    lease_minutes: 30, // a feature changed within this time may still be worked on by another session
  },
  design: {
    reviewers: ['evidence', 'consistency'], // unit coverage of each design is checked by `spec-gen check M-xxx`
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
    review: true, // run sg-plan-reviewer on each plan before human approval
    max_read_files: 20,
  },
  sources: {
    fetch_max_pages: 30,
  },
  survey: {
    lenses: ['functional-spec', 'user-manual', 'ui', 'external-api', 'code'],
    coverage_reviewers: ['docs-to-catalog', 'cross-check'], // entry-unit coverage is `coverage --gate catalog`
  },
  labels: { confirmed: '【確定】', inferred: '【推定】', gap: '【不明】' },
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
    if (exists(path.join(dir, INSTALL_DIR, 'config.yaml')) || exists(path.join(dir, LEGACY_INSTALL_DIR, 'config.yaml'))) return dir;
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
  if (!exists(path.join(installDir, 'config.yaml'))) {
    throw new SgError(`this project uses the old ${LEGACY_INSTALL_DIR}/ folder. Run \`npx spec-gen install\` once to move it to ${INSTALL_DIR}/.`, 2);
  }
  let config = deepMerge(DEFAULT_CONFIG, readYaml(path.join(installDir, 'config.yaml'), {}));
  const custom = path.join(installDir, 'custom', 'config.yaml');
  if (exists(custom)) config = deepMerge(config, readYaml(custom, {}));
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
  design: ['inventory', 'modules', 'modules_approved'],
  survey: ['extract', 'merge', 'coverage_review', 'catalog_approved', 'pages', 'pages_approved'],
  build: [],
  publish: [],
};
export const PHASE_ORDER = Object.keys(PHASES);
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

/** Older versions had a separate `outputs` phase (site, templates); it is now part of `init`. */
export function migrateState(raw) {
  if (raw?.steps?.outputs) {
    raw.steps.init = { ...raw.steps.init, ...raw.steps.outputs };
    delete raw.steps.outputs;
  }
  if (raw?.phase === 'outputs') raw.phase = 'init';
  return raw;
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
