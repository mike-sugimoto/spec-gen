import fs from 'node:fs';
import path from 'node:path';
import { findFeature, loadProject, SgError } from '../lib/project.js';
import { checkPlan, meaningfulLines, planSections } from './check.js';
import { fmtTokens } from '../lib/tokens.js';
import { readText } from '../lib/fsutil.js';
import { parseFrontmatter } from '../lib/frontmatter.js';
import { allFeatures, DRIFT_FILE, readFeature, setFeatureStatus, specHash } from '../lib/features.js';
import { withLock } from '../lib/fsutil.js';
import { tr } from '../lib/locale.js';

// Review reports live in features/F-xxx/reviews/<reviewer>-it<N>.md with frontmatter:
//   reviewer: evidence | completeness | consistency
//   iteration: 1
//   verdict: pass | fail
//   findings: { critical: 0, major: 1, minor: 2 }
export async function run(_cmd, { positionals, flags }) {
  const [sub, id] = positionals;
  if (sub === 'plans') return flags.approveClean ? approveClean(loadProject(), flags) : flags.sheet ? sheet(loadProject(), flags) : plans(loadProject(), flags);
  if (sub !== 'summary' || !id) throw new SgError('usage: spec-gen review summary <F-ID> [--json] | review plans [--json] [--approve-clean] [--sheet [--limit N]]');
  const p = loadProject();
  const f = findFeature(p, id);
  const s = summarizeReviews(p, f);
  if (flags.json) console.log(JSON.stringify(s, null, 2));
  else {
    console.log(`${s.feature} iteration ${s.iteration}: ${s.outcome}  (reviewers: ${s.expected.join(', ')} — ${s.basis})`);
    for (const r of s.reviews) console.log(`  ${r.reviewer.padEnd(13)} ${r.verdict.padEnd(5)} critical:${r.findings.critical ?? 0} major:${r.findings.major ?? 0} minor:${r.findings.minor ?? 0}  ${r.file}${r.carried_from ? `  (carried from it${r.carried_from})` : ''}`);
    if (s.missing.length) console.log(`  missing: ${s.missing.join(', ')}`);
    if (s.note) console.log(`  ! ${s.note}`);
  }
  return 0;
}

/**
 * Who reviews this item in this cycle. Precedence: drift (a done item reopened by code or document changes:
 * `drift_reviewers`, default evidence only) > the plan's `reviewers` (scaffold writes them by priority) >
 * `build.reviewers_by_priority` (features) > the default.
 */
export function expectedReviewers(p, f, feat = readFeature(p, f)) {
  const cfg = (f.kind === 'module' ? p.config.design : p.config.build) ?? {};
  const base = cfg.reviewers ?? (f.kind === 'module' ? ['evidence', 'consistency'] : p.config.build.reviewers);
  const wasDone = (feat.plan.history ?? []).some((h) => h.to === 'done');
  if (wasDone && fs.existsSync(path.join(f.dir, DRIFT_FILE))) return { reviewers: cfg.drift_reviewers ?? ['evidence'], basis: 'drift' };
  if (feat.plan.reviewers) return { reviewers: feat.plan.reviewers, basis: 'plan' };
  const byPriority = f.kind === 'module' ? null : cfg.reviewers_by_priority?.[feat.priority];
  if (byPriority) return { reviewers: byPriority, basis: `priority ${feat.priority}` };
  return { reviewers: base, basis: 'default' };
}

export function summarizeReviews(p, f) {
  const feat = readFeature(p, f);
  const { reviewers: expected, basis } = expectedReviewers(p, f, feat);
  const cfg = (f.kind === 'module' ? p.config.design : p.config.build) ?? {};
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
  // A reviewer that passed an earlier iteration of this cycle is not run again (reviews are archived when a cycle
  // restarts); the always_review ones (evidence: every revision can add or move citations) run every iteration.
  if (iteration > 1 && cfg.carry_over_passes !== false) {
    const always = cfg.always_review ?? ['evidence'];
    for (const e of expected) {
      if (always.includes(e) || reviews.some((r) => r.reviewer === e)) continue;
      const last = all
        .filter((r) => (r.reviewer ?? r.file) === e && Number(r.iteration) < iteration)
        .sort((a, b) => Number(b.iteration) - Number(a.iteration))[0];
      if (last?.verdict === 'pass') {
        reviews.push({ reviewer: e, verdict: 'pass', findings: last.findings ?? {}, file: `reviews/${last.file}`, carried_from: Number(last.iteration) });
      }
    }
  }
  const missing = expected.filter((e) => !reviews.some((r) => r.reviewer === e));
  const failed = reviews.filter((r) => r.verdict !== 'pass');
  // spec.md changed after review started (a reviewer or a person edited it): the verdicts
  // describe a different text and must not be used to mark the feature done.
  const stale = !!(feat.review_base && feat.hasSpec && specHash(f) !== feat.review_base);
  const outcome = stale ? 'stale' : missing.length ? 'incomplete' : failed.length ? 'changes-requested' : 'approved';
  return { feature: f.id, iteration, outcome, expected, basis, reviews, missing, ...(stale ? { note: 'spec.md changed during review — re-run check and review' } : {}) };
}

/**
 * Approval sheet for /sg-run (plan approval): for each planned feature, the deterministic plan
 * check and the plan reviewer's verdict (features/F-xxx/plan-review.md frontmatter).
 */
function planRows(p, status = 'planned') {
  const maxFiles = p.config.plan?.max_read_files ?? 20;
  const maxTokens = p.config.plan?.max_read_tokens ?? 40000;
  return allFeatures(p)
    .filter((f) => f.status === status)
    .map((feat) => {
      const f = findFeature(p, feat.id);
      const c = checkPlan(p, f);
      const file = path.join(f.dir, 'plan-review.md');
      const r = fs.existsSync(file) ? parseFrontmatter(readText(file)).data : null;
      const oversize = c.stats.read_files > maxFiles || (!!maxTokens && c.stats.read_tokens > maxTokens);
      // small and clean: one module at most, half the reading budget, not reopened by drift — no plan review needed
      const modules = new Set([...(feat.modules ?? []), ...(readText(f.plan).match(/\bM-\d{3,}\b/g) ?? [])]);
      const small = c.ok && modules.size <= 1 && c.stats.read_files <= maxFiles / 2 &&
        (!maxTokens || c.stats.read_tokens <= maxTokens / 2) && !fs.existsSync(path.join(f.dir, 'drift.md'));
      const mode = p.config.plan?.review ?? 'auto';
      return {
        id: feat.id,
        title: feat.title,
        check: c.ok ? 'ok' : `${c.errors.length} error(s)`,
        read_files: c.stats.read_files,
        read_tokens: c.stats.read_tokens,
        oversize,
        review_needed: mode === true || (mode === 'auto' && !small),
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
  const approved = [];
  const left = [];
  for (const r of planRows(p)) {
    const clean = r.check === 'ok' && !r.oversize && (r.review === 'pass' || (!r.review_needed && r.review === 'missing'));
    if (!clean) {
      left.push({ id: r.id, title: r.title, check: r.check, review: r.review, oversize: r.oversize });
      continue;
    }
    const f = findFeature(p, r.id);
    const why = r.review === 'pass' ? 'plan review pass' : 'small plan, no review needed';
    await withLock(path.join(p.locks, 'claim'), () => setFeatureStatus(p, f, 'approved', { note: `approved automatically (check ok, ${why})` }));
    approved.push(r.id);
  }
  if (flags.json) console.log(JSON.stringify({ approved, left }, null, 2));
  else {
    console.log(`approved automatically: ${approved.join(', ') || '(none)'}`);
    for (const l of left) console.log(`left for a human: ${l.id}  check:${l.check} review:${l.review}${l.oversize ? ' oversize (split?)' : ''}  ${l.title}`);
  }
  return 0;
}

/**
 * Human approval sheet (plans a human must look at: all of them with plan.approval: manual, the rest after
 * `--approve-clean` with auto): one Markdown row per planned feature, made from plan.md sections
 * 1 (scope), 6 (issues), 8 (questions) and the critical / major findings of plan-review.md — so the orchestrator
 * shows it as is instead of reading every plan. At most `--limit` rows (default 10: one session's worth).
 */
function sheet(p, flags) {
  const limit = flags.limit === undefined ? 10 : Math.max(0, Number(flags.limit) || 0);
  const rows = planRows(p, flags.status);
  const take = rows.slice(0, limit);
  const out = [
    tr('| # | 機能 | 状態 | スコープ | 入口・読む量 | 論点・リスク | 人への確認事項 | プランレビュー |', '| # | Feature | State | Scope | Entry points, reading | Issues, risks | Questions for you | Plan review |'),
    '|---|---|---|---|---|---|---|---|',
  ];
  take.forEach((r, i) => {
    const f = findFeature(p, r.id);
    const sec = fs.existsSync(f.plan) ? planSections(parseFrontmatter(readText(f.plan)).body) : {};
    const flagsCol = [
      r.check !== 'ok' && `check ${r.check}`,
      r.oversize && tr('OVERSIZE（分割を提案）', 'OVERSIZE (propose a split)'),
      fs.existsSync(path.join(f.dir, 'drift.md')) && tr('コード変更', 'code changed'),
    ].filter(Boolean);
    const review = r.review !== 'missing' ? `${r.review} (critical ${r.findings.critical ?? 0} / major ${r.findings.major ?? 0})` : r.review_needed ? tr('なし（未実施）', 'none (not run)') : tr('不要（小さいプラン）', 'not needed (small plan)');
    out.push(
      `| ${i + 1} | ${cell([`${r.id} ${r.title}`])} | ${cell(flagsCol.length ? flagsCol : ['ok'])} | ${cell(items(sec['1']))} | ` +
        `${cell([tr(`入口 ${r.entry_points}`, `${r.entry_points} entry points`), tr(`${r.read_files} ファイル（${fmtTokens(r.read_tokens)} トークン）`, `${r.read_files} files (${fmtTokens(r.read_tokens)} tokens)`)])} | ` +
        `${cell(items(sec['6']))} | ${cell(items(sec['8']))} | ${cell([review, ...majorFindings(f.dir)])} |`,
    );
  });
  if (!rows.length) out.push(tr('| — | 承認待ちのプランはありません |', '| — | No plans are waiting for approval |') + ' | | | | | |');
  if (rows.length > take.length) out.push('', tr(`残り ${rows.length - take.length} 件は次のセッションで扱います。`, `The remaining ${rows.length - take.length} are for the next session.`));
  console.log(out.join('\n'));
  return 0;
}

/** Content lines of a plan section as short items (list markers dropped; 「なし」 kept). */
function items(text) {
  return meaningfulLines(text ?? '')
    .map((l) => l.replace(/^([-*+]|\d+\.)\s+/, '').replace(/`ev:[^`]+`/g, '').trim())
    .filter((l) => l && !/[:：]$/.test(l)); // template labels left empty (「含まない:」)
}

/** 指摘 column of critical / major rows in plan-review.md. */
function majorFindings(dir) {
  const file = path.join(dir, 'plan-review.md');
  if (!fs.existsSync(file)) return [];
  const rows = parseFrontmatter(readText(file)).body.split('\n').filter((l) => /^\|\s*\d+\s*\|/.test(l));
  return rows
    .map((l) => l.split('|').map((c) => c.trim()))
    .filter((c) => /critical|major/i.test(c[2] ?? ''))
    .map((c) => `${c[2]}: ${c[4] ?? ''}`);
}

/** One table cell: up to 3 items of ≤ 60 characters, joined with <br>. */
function cell(list) {
  const cut = (t) => (t.length > 60 ? `${t.slice(0, 59)}…` : t);
  const shown = list.slice(0, 3).map(cut);
  if (list.length > 3) shown.push(tr(`…他 ${list.length - 3} 件`, `…${list.length - 3} more`));
  return (shown.join('<br>') || '—').replaceAll('|', '\\|');
}
