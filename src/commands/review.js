import fs from 'node:fs';
import path from 'node:path';
import { findFeature, loadProject, SgError } from '../lib/project.js';
import { checkPlan } from './check.js';
import { readText } from '../lib/fsutil.js';
import { parseFrontmatter } from '../lib/frontmatter.js';
import { allFeatures, readFeature, specHash } from '../lib/features.js';

// Review reports live in features/F-xxx/reviews/<reviewer>-it<N>.md with frontmatter:
//   reviewer: evidence | completeness | consistency
//   iteration: 1
//   verdict: pass | fail
//   findings: { critical: 0, major: 1, minor: 2 }
export async function run(_cmd, { positionals, flags }) {
  const [sub, id] = positionals;
  if (sub === 'plans') return plans(loadProject(), flags);
  if (sub !== 'summary' || !id) throw new SgError('usage: spec-gen review summary <F-ID> [--json] | review plans [--json]');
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
 * Approval sheet for /sg-plan --approve: for each planned feature, the deterministic plan
 * check and the plan reviewer's verdict (features/F-xxx/plan-review.md frontmatter).
 */
function plans(p, flags) {
  const rows = allFeatures(p)
    .filter((f) => f.status === (flags.status ?? 'planned'))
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
        entry_points: c.stats.entry_points,
        review: r ? (r.verdict ?? 'unknown') : 'missing',
        findings: r?.findings ?? {},
        questions: r?.questions ?? null,
      };
    });
  if (flags.json) {
    console.log(JSON.stringify(rows, null, 2));
    return 0;
  }
  if (!rows.length) console.log('(no planned features)');
  for (const r of rows) {
    const fd = r.findings;
    console.log(
      `${r.id}  check:${r.check.padEnd(11)} files:${String(r.read_files).padEnd(3)} entries:${String(r.entry_points).padEnd(3)} review:${r.review.padEnd(8)} critical:${fd.critical ?? 0} major:${fd.major ?? 0}  ${r.title}`,
    );
  }
  return 0;
}
