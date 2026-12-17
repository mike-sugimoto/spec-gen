import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isSideStep, loadProject, SgError } from '../lib/project.js';
import { ensureDir, exists, nowIso } from '../lib/fsutil.js';
import { allFeatures, readyFeatures } from '../lib/features.js';
import { recommend, summarize } from './status.js';
import { run as stateRun } from './state.js';

// `spec-gen loop [--parallel N] [--max-runs K] [--max-minutes M] [--max-cost USD] [--run-timeout M]
//                [--claude <bin>] [--claude-args "<args>"] [--dry-run] [--json]`
//
// Headless runner: launch `claude -p "/sg-run N --headless" --output-format json` in a fresh session,
// again and again, while there is something to build. Before every run:
//   - stop when work that must come first is pending (init / drift / outline / design / survey in `next`):
//     building on stale code, documents or catalog would only be redone later (pages are not such work: they run
//     beside the build once the catalog is approved);
//   - otherwise continue while a feature can be built: approved with its dependencies met, or in progress
//     and not touched by another session within build.lease_minutes, or without a plan yet (a headless run makes
//     the plan and approves it automatically when the check and the plan review are clean). Plans that need a
//     human look and judgement work do not stop the loop — they wait for the human alongside it.
// It also stops on the limits (runs / minutes / cost), on a failed or timed-out run, and when a run
// changed nothing (a permission prompt or an error stopped it). One record per run goes to sessions/loop.jsonl.
export async function run(_cmd, { flags }) {
  const p = loadProject();
  const cfg = p.config.loop ?? {};
  const num = (v, d) => (v === undefined || v === true ? d : Number(v));
  const opt = {
    parallel: num(flags.parallel, p.config.build.parallel),
    maxRuns: num(flags.maxRuns, cfg.max_runs ?? 20),
    maxMinutes: num(flags.maxMinutes, cfg.max_minutes ?? 480),
    maxCost: num(flags.maxCost, cfg.max_cost_usd ?? 0),
    runTimeout: num(flags.runTimeout, cfg.run_timeout_minutes ?? 120),
    claude: typeof flags.claude === 'string' ? flags.claude : process.env.SPEC_GEN_CLAUDE ?? cfg.claude ?? 'claude',
    claudeArgs: typeof flags.claudeArgs === 'string' ? flags.claudeArgs.split(/\s+/).filter(Boolean) : cfg.claude_args ?? [],
  };
  for (const [k, v] of Object.entries(opt)) if (typeof v === 'number' && !(v >= 0)) throw new SgError(`--${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)} must be a number ≥ 0`);
  if (opt.parallel < 1) throw new SgError('--parallel must be ≥ 1');
  const prompt = `/sg-run ${opt.parallel} --headless`;
  const args = ['-p', prompt, '--output-format', 'json', ...opt.claudeArgs];

  // progress lines go to stderr with --json, so stdout stays one JSON document
  const say = flags.json ? (m) => process.stderr.write(`${m}\n`) : (m) => console.log(m);
  const pidFile = path.join(p.locks, 'loop.pid');
  if (!flags.dryRun) acquire(pidFile);
  const logFile = path.join(p.ws, 'sessions', 'loop.jsonl');
  const started = Date.now();
  const doneBefore = countDone(p);
  let runs = 0;
  let cost = 0;
  let stop = null;
  let ok = true;
  try {
    for (;;) {
      const n = recommend(summarize(p));
      const next = `${n.command}${n.args ? ` ${n.args}` : ''} (${n.reason})`;
      // pages (a side step) never stop the loop by themselves; it stops below when nothing is left to build
      if (FIRST.includes(n.stage) && !isSideStep(n.phase, n.step)) {
        stop = `human work comes first — next: ${next}`;
        break;
      }
      const w = buildWork(p);
      if (!w.claimable && !w.plannable && !w.resumable) {
        stop = `nothing left to build headless${w.active ? ` (${w.active} feature(s) in progress in another session)` : ''} — next: ${next}`;
        break;
      }
      if (runs >= opt.maxRuns) {
        stop = `max runs reached (${opt.maxRuns})`;
        break;
      }
      if ((Date.now() - started) / 60000 >= opt.maxMinutes) {
        stop = `max minutes reached (${opt.maxMinutes})`;
        break;
      }
      if (opt.maxCost && cost >= opt.maxCost) {
        stop = `max cost reached ($${cost.toFixed(2)} ≥ $${opt.maxCost})`;
        break;
      }
      if (flags.dryRun) {
        console.log(`would run: ${opt.claude} ${args.map(quote).join(' ')}   (cwd ${p.root})`);
        console.log(`  because ${w.claimable} approved feature(s) can be built, ${w.plannable} need a plan and ${w.resumable} in progress can be resumed (next: ${next})`);
        console.log(`  limits: runs ${opt.maxRuns}, minutes ${opt.maxMinutes}, cost ${opt.maxCost ? `$${opt.maxCost}` : 'none'}, per run ${opt.runTimeout} min`);
        stop = 'dry run';
        break;
      }

      const before = states(p);
      const t0 = Date.now();
      say(`[loop] run ${runs + 1}: ${prompt}`);
      const res = spawnSync(opt.claude, args, {
        cwd: p.root,
        encoding: 'utf8',
        timeout: opt.runTimeout * 60000,
        maxBuffer: 256 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      runs++;
      const out = lastJson(res.stdout);
      const runCost = Number(out?.total_cost_usd ?? out?.cost_usd ?? 0) || 0;
      cost += runCost;
      const after = states(p);
      const changes = [...after].filter(([id, s]) => before.get(id) !== s).map(([id, s]) => `${id} ${before.get(id) ?? '—'}→${s}`);
      const record = {
        at: nowIso(),
        run: runs,
        prompt,
        exit: res.status,
        signal: res.signal ?? undefined,
        error: res.error?.code ?? undefined,
        is_error: out?.is_error ?? undefined,
        seconds: Math.round((Date.now() - t0) / 1000),
        cost_usd: runCost,
        session_id: out?.session_id ?? undefined,
        changes,
        result: typeof out?.result === 'string' ? out.result.slice(0, 2000) : undefined,
        stderr: res.status !== 0 && res.stderr ? res.stderr.slice(-2000) : undefined,
      };
      ensureDir(path.dirname(logFile));
      fs.appendFileSync(logFile, `${JSON.stringify(record)}\n`);
      say(`[loop]   ${record.seconds}s${runCost ? `, $${runCost.toFixed(2)}` : ''}, ${changes.length} change(s)${changes.length ? `: ${changes.slice(0, 8).join(', ')}${changes.length > 8 ? ' …' : ''}` : ''}`);

      if (res.error?.code === 'ENOENT') {
        stop = `cannot launch "${opt.claude}" (install Claude Code, or pass --claude <path>)`;
        ok = false;
        break;
      }
      if (res.error?.code === 'ETIMEDOUT' || res.signal) {
        stop = `run ${runs} did not finish within ${opt.runTimeout} min (stopped)`;
        ok = false;
        break;
      }
      if (res.status !== 0 || out?.is_error) {
        stop = `run ${runs} failed (exit ${res.status}${out?.is_error ? ', is_error' : ''}) — see ${p.rel(logFile)}`;
        ok = false;
        break;
      }
      if (!changes.length) {
        stop = `run ${runs} changed nothing — a permission prompt or an error may have stopped it (see ${p.rel(logFile)}; try one wave interactively with /sg-run)`;
        ok = false;
        break;
      }
    }
  } finally {
    if (!flags.dryRun) fs.rmSync(pidFile, { force: true });
  }

  const doneAfter = countDone(p);
  const summary = { runs, cost_usd: Number(cost.toFixed(4)), minutes: Math.round((Date.now() - started) / 6000) / 10, done_before: doneBefore, done_after: doneAfter, stop, ok };
  if (flags.json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(`[loop] stopped: ${stop}`);
    console.log(`[loop] ${runs} run(s), ${summary.minutes} min${cost ? `, $${cost.toFixed(2)}` : ''}; features done ${doneBefore} → ${doneAfter}`);
  }
  if (runs) {
    const quiet = console.log;
    console.log = () => {};
    try {
      await stateRun('log', { positionals: [`loop: runs=${runs}, done ${doneBefore}→${doneAfter}${cost ? `, $${cost.toFixed(2)}` : ''}; stopped: ${stop}`], flags: { session: 'loop' } });
    } finally {
      console.log = quiet;
    }
  }
  return ok ? 0 : 1;
}

/** Stages `next` puts before building: while one is pending, the loop leaves the work to the human. */
const FIRST = ['init', 'drift', 'outline', 'design', 'survey'];

/** What a headless /sg-run can take: approved with dependencies met, and in-progress features nobody else is on. */
function buildWork(p) {
  const resume = readyFeatures(p, 'resume');
  return { claimable: readyFeatures(p, 'build').length, plannable: readyFeatures(p, 'plan').length, resumable: resume.filter((f) => !f.active).length, active: resume.filter((f) => f.active).length };
}

/** Status + iteration of every feature: a run made progress when any of these changed. */
function states(p) {
  return new Map(allFeatures(p).map((f) => [f.id, `${f.status}#${f.iteration}`]));
}

const countDone = (p) => allFeatures(p).filter((f) => f.status === 'done').length;

/** `--output-format json` prints one JSON object; tolerate leading noise by taking the last parsable line. */
function lastJson(text) {
  const lines = String(text ?? '').trim().split('\n').reverse();
  for (const l of lines) {
    try {
      const v = JSON.parse(l);
      if (v && typeof v === 'object') return v;
    } catch {
      /* not JSON */
    }
  }
  try {
    return JSON.parse(String(text ?? ''));
  } catch {
    return null;
  }
}

/** One loop per workspace: a second one would launch sessions that fight over the same features. */
function acquire(pidFile) {
  ensureDir(path.dirname(pidFile));
  if (exists(pidFile)) {
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch {
      /* stale pid file */
    }
    if (alive && pid !== process.pid) throw new SgError(`another spec-gen loop is running (pid ${pid}); stop it first, or remove ${pidFile} if it is stale`);
  }
  fs.writeFileSync(pidFile, String(process.pid));
}

const quote = (a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a);
