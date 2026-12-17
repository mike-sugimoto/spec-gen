import fs from 'node:fs';
import { isSideStep, loadProject, loadRegistry, loadState, PHASES, PHASE_ORDER, STEP_STATUSES, SgError } from '../lib/project.js';
import { ensureDir, nowIso, withLock, writeYaml } from '../lib/fsutil.js';
import path from 'node:path';

export async function run(cmd, { positionals, flags }) {
  const p = loadProject();
  if (cmd === 'log') return log(p, positionals.join(' '), flags);
  const [sub, a, b] = positionals;
  return withLock(path.join(p.locks, 'state'), () => {
    const state = loadState(p);
    if (sub === 'get' || !sub) {
      console.log(JSON.stringify(a ? get(state, a) : state, null, 2));
      return 0;
    }
    if (sub === 'set') {
      const [phase, step] = String(a ?? '').split('.');
      if (!PHASES[phase]?.includes(step)) {
        throw new SgError(`unknown step ${a}. Steps: ${Object.entries(PHASES).flatMap(([ph, l]) => l.map((s) => `${ph}.${s}`)).join(', ')}`);
      }
      if (!STEP_STATUSES.includes(b)) throw new SgError(`status must be one of ${STEP_STATUSES.join('|')}`);
      // the inventory records the code baseline (drift) and the entry units (coverage gates): never skip it while code exists
      if (`${phase}.${step}` === 'design.inventory' && b === 'skipped' && !flags.force &&
          loadRegistry(p).sources.some((s) => s.type === 'code' && s.status !== 'excluded')) {
        throw new SgError('design.inventory cannot be skipped while a code source is registered: it records the code baseline ' +
          '(drift detection) and the entry units (coverage gates). Run `spec-gen code inventory`; to skip a small codebase, ' +
          'skip only modules / modules_approved. (--force overrides)');
      }
      state.steps[phase][step] = b;
      // the catalog was reviewed again after a drift: its note has served its purpose
      if (`${phase}.${step}` === 'survey.catalog_approved' && b === 'done') fs.rmSync(path.join(p.ws, 'survey', 'drift.md'), { force: true });
      // likewise the skeleton after a drift of the documents it rests on
      if (`${phase}.${step}` === 'outline.skeleton_approved' && b === 'done') fs.rmSync(path.join(p.ws, 'outline', 'drift.md'), { force: true });
      state.history.push({ at: nowIso(), set: `${phase}.${step}`, to: b, ...(flags.note ? { note: flags.note } : {}) });
      // auto-advance: when every step of the current phase is closed, move to the next phase
      // (side steps such as survey pages run beside the build and do not hold the phase)
      const cur = state.phase;
      const closed = (ph) => PHASES[ph].every((s) => isSideStep(ph, s) || ['done', 'skipped'].includes(state.steps[ph]?.[s]));
      if (PHASES[cur]?.length && closed(cur)) {
        state.phase = PHASE_ORDER[PHASE_ORDER.indexOf(cur) + 1] ?? cur;
        state.history.push({ at: nowIso(), phase: state.phase });
        console.log(`phase advanced: ${cur} → ${state.phase}`);
      }
      writeYaml(p.state, state, '# spec-gen session state — updated via `spec-gen state set`');
      console.log(`${phase}.${step} = ${b}`);
      return 0;
    }
    if (sub === 'phase') {
      if (!PHASE_ORDER.includes(a)) throw new SgError(`phase must be one of ${PHASE_ORDER.join('|')}`);
      state.phase = a;
      state.history.push({ at: nowIso(), phase: a, forced: true });
      writeYaml(p.state, state, '# spec-gen session state — updated via `spec-gen state set`');
      console.log(`phase = ${a}`);
      return 0;
    }
    throw new SgError('usage: spec-gen state get|set <phase.step> <status>|phase <phase>');
  });
}

function get(obj, dotted) {
  return dotted.split('.').reduce((o, k) => o?.[k], obj);
}

async function log(p, message, flags) {
  if (!message) throw new SgError('usage: spec-gen log "<message>" [--session name]');
  ensureDir(path.dirname(p.log));
  await withLock(path.join(p.locks, 'log'), () => {
    const head = fs.existsSync(p.log) ? '' : '# Session log\n\nHandoff notes written at the end of each session. Newest at the bottom.\n';
    const session = flags.session ? ` [${flags.session}]` : '';
    fs.appendFileSync(p.log, `${head}\n- ${nowIso()}${session} ${message}\n`);
  });
  console.log('logged');
  return 0;
}
