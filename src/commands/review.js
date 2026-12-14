import fs from 'node:fs';
import path from 'node:path';
import { findFeature, loadProject, SgError } from '../lib/project.js';
import { checkPlan } from './check.js';
import { readText } from '../lib/fsutil.js';
import { parseFrontmatter } from '../lib/frontmatter.js';
import { allFeatures, readFeature, setFeatureStatus, specHash } from '../lib/features.js';
import { withLock } from '../lib/fsutil.js';

// Review reports live in features/F-xxx/reviews/<reviewer>-it<N>.md with frontmatter:
//   reviewer: evidence | completeness | consistency
//   iteration: 1
//   verdict: pass | fail
//   findings: { critical: 0, major: 1, minor: 2 }
export async function run(_cmd, { positionals, flags }) {
  const [sub, id] = positionals;
  if (sub === 'plans') return flags.approveClean ? approveClean(loadProject(), flags) : plans(loadProject(), flags);
  if (sub !== 'summary' || !id) throw new SgError('usage: spec-gen review summary <F-ID> [--json] | review plans [--json] [--approve-clean]');
  const p = loadProject();
  const f = findFeature(p, id);
  const s = summarizeReviews(p, f);
  if (flags.json) console.log(JSON.stringify(s, null, 2));
  else {
    console.log(`${s.feature} iteration ${s.iteration}: ${s.outcome}`);
    for (const r of s.reviews) console.log(`  ${r.reviewer.padEnd(13)} ${r.verdict.padEnd(5)} critical:${r.findings.critical ?? 0} major:${r.findings.major ?? 0} minor:${r.findings.minor ?? 0}  ${r.file}`);
    if (s.missing.length) console.log(`  missing: ${s.missing.join(', ')}`);
    if (s.note) console.log(`  ! ${s.note}`);
  }
  return 0;
}

export function summarizeReviews(p, f) {
  const feat = readFeature(p, f);
  const expected = feat.plan.reviewers ?? (f.kind === 'module' ? p.config.design?.reviewers ?? ['evidence', 'consistency'] : p.config.build.reviewers);
  const dir = path.join(f.dir, 'reviews');
  const all = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((x) => x.endsWith('.md'))
        .map((file) => ({ file, ...parseFrontmatter(readText(path.join(dir, file))).data }))
    : [];
  const iteration = feat.iteration || Math.max(0, ...all.map((r) => Number(r.iteration) || 0));
  const reviews = all
    .filter((r) => Number(r.iteration) === iteration)
    .map((r) => ({ reviewer: r.reviewer ?? r.file, verdict: r.verdict ?? 'unknown', findings: r.findings ?? {}, file: `reviews/${r.file}` }));
  const missing = expected.filter((e) => !reviews.some((r) => r.reviewer === e));
  const failed = reviews.filter((r) => r.verdict !== 'pass');
  // spec.md changed after review started (a reviewer or a person edited it): the verdicts
  // describe a different text and must not be used to mark the feature done.
  const stale = !!(feat.review_base && feat.hasSpec && specHash(f) !== feat.review_base);
  const outcome = stale ? 'stale' : missing.length ? 'incomplete' : failed.length ? 'changes-requested' : 'approved';
  return { feature: f.id, iteration, outcome, reviews, missing, ...(stale ? { note: 'spec.md changed during review — re-run check and review' } : {}) };
}

/**
 * Approval sheet for /sg-run (plan approval): for each planned feature, the deterministic plan
 * check and the plan reviewer's verdict (features/F-xxx/plan-review.md frontmatter).
 */
function planRows(p, status = 'planned') {
  return allFeatures(p)
    .filter((f) => f.status === status)
    .map((feat) => {
      const f = findFeature(p, feat.id);
      const c = checkPlan(p, f);
      const file = path.join(f.dir, 'plan-review.md');
      const r = fs.existsSync(file) ? parseFrontmatter(readText(file)).data : null;
      return {
        id: feat.id,
        title: feat.title,
        check: c.ok ? 'ok' : `${c.errors.length} error(s)`,
        read_files: c.stats.read_files,
        read_tokens: c.stats.read_tokens,
        oversize: c.stats.read_files > (p.config.plan?.max_read_files ?? 20) || (!!(p.config.plan?.max_read_tokens ?? 40000) && c.stats.read_tokens > (p.config.plan?.max_read_tokens ?? 40000)),
        entry_points: c.stats.entry_points,
        review: r ? (r.verdict ?? 'unknown') : 'missing',
        findings: r?.findings ?? {},
        questions: r?.questions ?? null,
      };
    });
}

function plans(p, flags) {
  const rows = planRows(p, flags.status);
  if (flags.json) {
    console.log(JSON.stringify(rows, null, 2));
    return 0;
  }
  if (!rows.length) console.log('(no planned features)');
  for (const r of rows) {
    const fd = r.findings;
    console.log(
      `${r.id}  check:${r.check.padEnd(11)} files:${String(r.read_files).padEnd(3)} tokens:${String(r.read_tokens).padEnd(6)}${r.oversize ? ' OVERSIZE' : ''} entries:${String(r.entry_points).padEnd(3)} review:${r.review.padEnd(8)} critical:${fd.critical ?? 0} major:${fd.major ?? 0}  ${r.title}`,
    );
  }
  return 0;
}

/**
 * Automatic plan approval (plan.approval: auto, and every headless run): approve the planned features that need no
 * human look — the plan check has 0 errors, the reading list is within budget (files and tokens) and the plan reviewer passed (a missing review counts only when
 * plan.review is off). The rest stay `planned` for a human.
 */
async function approveClean(p, flags) {
  const needReview = p.config.plan?.review !== false;
  const approved = [];
  const left = [];
  for (const r of planRows(p)) {
    const clean = r.check === 'ok' && !r.oversize && (r.review === 'pass' || (!needReview && r.review === 'missing'));
    if (!clean) {
      left.push({ id: r.id, title: r.title, check: r.check, review: r.review, oversize: r.oversize });
      continue;
    }
    const f = findFeature(p, r.id);
    await withLock(path.join(p.locks, 'claim'), () => setFeatureStatus(p, f, 'approved', { note: 'approved automatically (check ok, plan review pass)' }));
    approved.push(r.id);
  }
  if (flags.json) console.log(JSON.stringify({ approved, left }, null, 2));
  else {
    console.log(`approved automatically: ${approved.join(', ') || '(none)'}`);
    for (const l of left) console.log(`left for a human: ${l.id}  check:${l.check} review:${l.review}${l.oversize ? ' oversize (split?)' : ''}  ${l.title}`);
  }
  return 0;
}
