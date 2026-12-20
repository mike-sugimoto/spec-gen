import fs from 'node:fs';
import path from 'node:path';
import { exists, nowIso, readText, sha256Text, writeText } from './fsutil.js';
import { parseFrontmatter, updateFrontmatter } from './frontmatter.js';
import { featureDirs, loadItems, SgError } from './project.js';
import { outlineIndex, tryLoadOutline } from './outline.js';

/** Per-item note written by `drift apply`: which code files changed since the item was written. */
export const DRIFT_FILE = 'drift.md';

export const FEATURE_STATUSES = [
  'identified',
  'planned',
  'approved',
  'drafting',
  'reviewing',
  'revising',
  'done',
  'needs-info',
  'blocked',
  'deferred',
];

// Allowed transitions. Humans approve plans (planned → approved) and close
// blocked/needs-info items; agents move drafting → reviewing → revising/done.
export const TRANSITIONS = {
  identified: ['planned', 'needs-info', 'deferred'],
  planned: ['approved', 'identified', 'needs-info', 'deferred'],
  approved: ['drafting', 'planned', 'deferred'],
  drafting: ['reviewing', 'needs-info', 'blocked', 'approved'],
  reviewing: ['done', 'revising', 'needs-info', 'blocked'],
  revising: ['reviewing', 'needs-info', 'blocked'],
  done: ['revising', 'planned'],
  'needs-info': ['identified', 'planned', 'approved'],
  blocked: ['approved', 'planned', 'identified'],
  deferred: ['identified'],
};

export function readFeature(p, f) {
  const plan = exists(f.plan) ? parseFrontmatter(readText(f.plan)).data : {};
  return {
    id: f.id,
    name: f.name,
    dir: f.dir,
    spec: f.spec,
    status: plan.status ?? 'identified',
    iteration: plan.iteration ?? 0,
    max_iterations: plan.max_iterations ?? p.config.build.max_iterations,
    title: plan.title ?? f.name,
    depends_on: plan.depends_on ?? [],
    priority: plan.priority ?? 'P2',
    hasSpec: exists(f.spec),
    review_base: plan.review_base ?? null,
    plan,
  };
}

export function allFeatures(p, kind = 'feature') {
  const cat = new Map(loadItems(p, kind).map((x) => [x.id, x]));
  const where = kind === 'feature' ? outlineIndex(tryLoadOutline(p).outline) : new Map();
  return featureDirs(p, kind).map((f) => {
    const r = readFeature(p, f);
    const c = cat.get(f.id);
    r.kind = kind;
    if (c) {
      r.title = c.title ?? r.title;
      // the 大項目 of the feature's 中項目 is its category once an outline exists
      const place = c.outline ? where.get(c.outline) : null;
      r.outline = c.outline ?? null;
      r.area = place?.area.id ?? null;
      r.category = place ? place.area.title : c.category;
      r.priority = c.priority ?? r.priority;
      r.depends_on = c.depends_on ?? r.depends_on;
      r.modules = c.modules ?? [];
    }
    return r;
  });
}

export function setFeatureStatus(p, f, to, { note, force = false, owner, newCycle = false } = {}) {
  if (!FEATURE_STATUSES.includes(to)) throw new SgError(`unknown status ${to}. One of: ${FEATURE_STATUSES.join(', ')}`);
  if (!exists(f.plan)) throw new SgError(`${f.id}: plan.md missing (${f.plan})`);
  const text = readText(f.plan);
  const { data } = parseFrontmatter(text);
  const from = data.status ?? 'identified';
  if (from === to) return { from, to, iteration: data.iteration ?? 0 };
  if (!force && !(TRANSITIONS[from] ?? []).includes(to)) {
    throw new SgError(`${f.id}: transition ${from} → ${to} not allowed (allowed: ${(TRANSITIONS[from] ?? []).join(', ') || 'none'})`);
  }
  // A new cycle starts the review loop from zero: code drift reopening a done item, or a human
  // reopening a done / blocked / needs-info item (re-review, decision). Otherwise a feature that
  // finished on its last allowed iteration could never be reopened, and one regenerated after a
  // decision would get no revision round at all.
  const restart = newCycle || RESTART_FROM.includes(from);
  if (restart && (data.iteration ?? 0) > 0) archiveReviews(f);
  let iteration = restart ? 0 : (data.iteration ?? 0);
  const max = data.max_iterations ?? p.config.build.max_iterations;
  if (to === 'reviewing' && from !== 'reviewing') iteration += 1;
  if (to === 'revising' && iteration >= max && !force) {
    throw new SgError(`${f.id}: iteration ${iteration} reached max_iterations ${max}. Set status to blocked (human decision needed).`);
  }
  const history = Array.isArray(data.history) ? data.history : [];
  history.push({ at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), from, to, ...(note ? { note } : {}), ...(owner ? { by: owner } : {}) });
  const patch = { status: to, iteration, history, ...(data.claimed_at ? { claimed_at: null } : {}) };
  // Reviews are valid only for the spec they read: remember its hash when review starts.
  if (to === 'reviewing') patch.review_base = exists(f.spec) ? specHash(f) : null;
  writeText(f.plan, updateFrontmatter(text, patch));
  // drift.md lists code changes to absorb; once the item is done again it has been absorbed
  if (to === 'done' && exists(path.join(f.dir, DRIFT_FILE))) fs.rmSync(path.join(f.dir, DRIFT_FILE));
  return { from, to, iteration };
}

export const specHash = (f) => sha256Text(readText(f.spec)).slice(0, 16);

// Statuses that end a review cycle; leaving them starts a new one (see setFeatureStatus).
const RESTART_FROM = ['done', 'blocked', 'needs-info'];

/**
 * Move the previous cycle's review files to reviews/cycle-<k>/. Review files are named by
 * iteration (evidence-it1.md), so once the iteration restarts at 0 the old ones would be
 * counted as this cycle's verdicts. Only top-level files are read by `review summary`.
 */
function archiveReviews(f) {
  const dir = featureReviewsDir(f);
  if (!fs.existsSync(dir)) return;
  const files = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.md'));
  if (!files.length) return;
  const k = fs.readdirSync(dir).filter((x) => /^cycle-\d+$/.test(x)).length + 1;
  const dest = path.join(dir, `cycle-${k}`);
  fs.mkdirSync(dest, { recursive: true });
  for (const e of files) fs.renameSync(path.join(dir, e.name), path.join(dest, e.name));
}

const IN_PROGRESS = ['drafting', 'reviewing', 'revising'];

/** Minutes since the last status change or resume claim (null if never changed). */
export function idleMinutes(feature, now = Date.now()) {
  const last = feature.plan.claimed_at ?? (feature.plan.history ?? []).at(-1)?.at;
  return last ? (now - Date.parse(last)) / 60000 : null;
}

/** Reopened by a decision, drift or a re-review request (done → revising) and not taken by a session yet. */
const waitsAfterReopen = (feature) => {
  const last = (feature.plan.history ?? []).at(-1);
  return feature.status === 'revising' && !feature.plan.claimed_at && RESTART_FROM.includes(last?.from);
};

/** May another session be working on this item? It changed or was claimed within the lease, and was not just reopened. */
function isActive(p, feature) {
  const idle = idleMinutes(feature);
  return idle !== null && idle < (p.config.build.lease_minutes ?? 30) && !waitsAfterReopen(feature);
}

/**
 * Atomically take approved features for building: select and move to `drafting` under one
 * lock, so two orchestrators (or a headless loop overlapping an interactive session) never
 * pick the same feature. An item in progress that no session is on (reopened, or its lease ran out) can be taken by ID:
 * it keeps its status, and `claimed_at` makes it active for everyone else.
 */
export function claimFeatures(p, { ids = [], limit = Infinity, owner, kind = 'feature' }) {
  const candidates = ids.length
    ? allFeatures(p, kind).filter((f) => ids.includes(f.id))
    : readyFeatures(p, 'build', Infinity, kind);
  const claimed = [];
  const skipped = [];
  for (const feat of candidates) {
    if (claimed.length >= limit) break;
    const active = isActive(p, feat);
    const resume = IN_PROGRESS.includes(feat.status) && !active;
    if (feat.status !== 'approved' && !resume) {
      skipped.push({ id: feat.id, status: feat.status, ...(IN_PROGRESS.includes(feat.status) ? { active } : {}) });
      continue;
    }
    const f = featureDirs(p, kind).find((x) => x.id === feat.id);
    if (resume) {
      writeText(f.plan, updateFrontmatter(readText(f.plan), { claimed_at: nowIso() }));
      claimed.push({ id: feat.id, title: feat.title, priority: feat.priority, resumed: feat.status });
      continue;
    }
    setFeatureStatus(p, f, 'drafting', { note: 'claimed', owner });
    claimed.push({ id: feat.id, title: feat.title, priority: feat.priority });
  }
  return { claimed, skipped };
}

export function readyFeatures(p, purpose, limit = Infinity, kind = 'feature') {
  const feats = allFeatures(p, kind);
  const status = new Map(feats.map((f) => [f.id, f.status]));
  const prio = (f) => ({ P0: 0, P1: 1, P2: 2, P3: 3 })[f.priority] ?? 2;
  let list;
  if (purpose === 'plan') {
    list = feats.filter((f) => f.status === 'identified');
  } else if (purpose === 'build') {
    // module designs can be written in any order (depends_on is informative); features wait for dependencies
    list = feats.filter(
      (f) =>
        f.status === 'approved' &&
        (kind === 'module' || f.depends_on.every((d) => ['done', 'reviewing', 'revising'].includes(status.get(d)) || !status.has(d))),
    );
  } else if (purpose === 'resume') {
    // `active`: changed recently, so another session may still be working on it
    list = feats
      .filter((f) => IN_PROGRESS.includes(f.status))
      .map((f) => {
        const idle = idleMinutes(f);
        return { ...f, idle_minutes: idle === null ? null : Math.round(idle), active: isActive(p, f) };
      });
  } else {
    throw new SgError('--for must be plan|build|resume');
  }
  return list.sort((a, b) => prio(a) - prio(b) || a.id.localeCompare(b.id, undefined, { numeric: true })).slice(0, limit);
}

export function featureReviewsDir(f) {
  return path.join(f.dir, 'reviews');
}
