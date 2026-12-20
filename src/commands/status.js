import { isSideStep, loadProject, loadState, loadCatalog, loadDeferred, loadRegistry, PHASES } from '../lib/project.js';
import { allFeatures, FEATURE_STATUSES } from '../lib/features.js';
import { exists } from '../lib/fsutil.js';
import { codeRoots, sourcePath } from './source.js';
import { docStates } from '../lib/docbase.js';
import { ignoreDir } from './code.js';
import { loadScope } from '../lib/inventory.js';
import { diffSnapshots, driftCount, loadBaseline, takeSnapshot } from '../lib/snapshot.js';
import { approvedFile, diffCount, diffOutline, loadOutline, overviewStates, pendingOverviews, tryLoadOutline } from '../lib/outline.js';
import { outlineCheck } from './outline.js';
import { say } from '../lib/locale.js';

export async function run(cmd, { flags }) {
  const p = loadProject();
  if (cmd === 'paths') return paths(p, flags);
  const s = summarize(p);
  if (cmd === 'next') {
    const n = recommend(s);
    if (flags.json) console.log(JSON.stringify(n, null, 2));
    else console.log(`${n.command}${n.args ? ` ${n.args}` : ''}\n  ${n.reason}`);
    return 0;
  }
  if (flags.json) {
    console.log(JSON.stringify({ ...s, next: recommend(s) }, null, 2));
    return 0;
  }
  if (flags.plan) console.log(planTable(s));
  else printStatus(s, flags.brief);
  return 0;
}

function paths(p, flags) {
  const out = {
    root: p.root,
    install: p.rel(p.installDir),
    workspace: p.rel(p.ws),
    site: p.rel(p.site),
    registry: p.rel(p.registry),
    catalog: p.rel(p.catalog),
    deferred: p.rel(p.deferred),
    features: p.rel(p.features),
    // ev:code:<path> is relative to one of these (ev:code:SRC-xxx/<path> picks one explicitly)
    code_roots: codeRoots(p).map((r) => ({ id: r.id, path: r.abs, available: exists(r.abs) })),
  };
  if (flags.json) console.log(JSON.stringify(out, null, 2));
  else {
    for (const [k, v] of Object.entries(out)) if (k !== 'code_roots') console.log(`${k.padEnd(10)} ${v}`);
    for (const r of out.code_roots) console.log(`${'code'.padEnd(10)} ${r.id} ${r.path}${r.available ? '' : '  ✖ not found on this machine'}`);
  }
  return 0;
}

export function summarize(p) {
  const state = loadState(p);
  const reg = loadRegistry(p);
  const cat = loadCatalog(p);
  const def = loadDeferred(p);
  const feats = allFeatures(p);
  const counts = Object.fromEntries(FEATURE_STATUSES.map((s) => [s, 0]));
  for (const f of feats) counts[f.status] = (counts[f.status] ?? 0) + 1;
  const outline = tryLoadOutline(p);
  const bySourceType = {};
  for (const s of reg.sources) bySourceType[s.type] = (bySourceType[s.type] ?? 0) + 1;
  return {
    project: p.config.project.name,
    phase: state.phase,
    steps: state.steps,
    sources: { total: reg.sources.length, byType: bySourceType },
    catalog: cat.features.length,
    scaffolded: feats.length,
    features: counts,
    stuck: feats.filter((f) => ['drafting', 'reviewing', 'revising'].includes(f.status)).map((f) => f.id),
    modules: moduleCounts(p),
    deferredOpen: def.items.filter((d) => d.status !== 'resolved').length,
    drift: driftSummary(p),
    overviews: overviewSummary(p, outline.outline, feats, cat),
    outline_health: outlineHealth(p, state, def, outline, cat),
  };
}

/**
 * Does the approved skeleton still hold? Only judged once the catalog is approved (before that, the survey changes the
 * outline on purpose and its approval shows the diff): open `structure` DWs, changes since the last `outline approve`,
 * and `outline check` errors (structure and feature placement). null without an outline or before that point.
 */
export function outlineHealth(p, state, def, { outline: o, error } = tryLoadOutline(p), catalog = loadCatalog(p)) {
  if (state.steps.survey?.catalog_approved !== 'done' || !exists(approvedFile(p))) return null;
  if (error) return { structure_dws: [], changes: 0, errors: 1, error, review: true };
  if (!o) return null;
  const structure = def.items.filter((d) => d.type === 'structure' && d.status !== 'resolved').map((d) => d.id);
  const changes = diffCount(diffOutline(loadOutline(p, approvedFile(p)), o));
  const errors = outlineCheck(p, o, { catalog }).errors.length;
  return { structure_dws: structure, changes, errors, review: structure.length + changes + errors > 0 };
}

/** What makes the skeleton need a review, worded for `next` (long) or the `status --plan` cell (short). */
const healthItems = (h, short = false) =>
  [
    h.errors && (short ? say(`検査エラー ${h.errors}`, `check errors ${h.errors}`) : say(`骨子の検査エラー ${h.errors} 件`, `skeleton check errors: ${h.errors}`)),
    h.structure_dws.length && (short ? say(`指摘 ${h.structure_dws.length}`, `findings ${h.structure_dws.length}`) : say(`骨子への指摘（structure DW）${h.structure_dws.length} 件`, `findings about the skeleton (structure DW): ${h.structure_dws.length}`)),
    h.changes && (short ? say(`承認後の変更 ${h.changes}`, `changes since approval ${h.changes}`) : say(`承認後の骨子の変更 ${h.changes} 件`, `skeleton changes since approval: ${h.changes}`)),
  ].filter(Boolean);

/** The outline review /sg-plan offers when the skeleton no longer holds (it holds up /sg-run only on check errors). */
function outlineReview(s) {
  const h = s.outline_health;
  if (!h?.review) return null;
  const what = healthItems(h).join(say('、', ', '));
  return {
    command: '/sg-plan',
    args: 'outline review',
    reason: h.errors
      ? say(`${what}。機能が中項目に正しく配置されるまで機能仕様の生成を止めて、骨子を見直します`, `${what}. Building feature specs stops until every feature sits in a valid group: review the skeleton`)
      : say(`${what}。骨子（大項目・中項目）を見直して承認し直します（機能仕様の生成は止めません）`, `${what}. Review the skeleton (areas and groups) and approve it again (building feature specs goes on)`),
    phase: 'outline',
    stage: 'outline',
    step: 'review',
    resume: false,
  };
}

/** Roll-up overviews (大項目 and system) still to write; null without an outline. */
function overviewSummary(p, o, feats, catalog) {
  if (!o || !feats.length) return null;
  const st = overviewStates(p, o, feats, catalog);
  const count = (k) => st.areas.filter((a) => a.state === k).length;
  return { pending: pendingOverviews(st).map((x) => x.id), ready: count('ready'), stale: count('stale'), waiting: count('waiting'), current: count('current'), root: st.root.state };
}

/**
 * Has the code moved since the baseline? Hashes are reused for files whose size/mtime are
 * unchanged, so only touched files are read. null when there is no code or it is not on this machine.
 */
function driftSummary(p) {
  try {
    const roots = codeRoots(p).filter((r) => exists(r.abs));
    const docs = docStates(p, sourcePath);
    const out = {
      baseline: null,
      analysed: exists(p.inventory),
      changed: 0,
      docs_changed: docs.filter((d) => d.state === 'changed').length,
      docs_untracked: docs.filter((d) => d.state === 'untracked').length,
    };
    if (!roots.length) return out.docs_changed || out.docs_untracked ? out : null;
    const base = loadBaseline(p);
    if (!base) return out;
    const cur = takeSnapshot(roots, { prev: base, ignoreDir });
    return { ...out, baseline: base.taken_at, analysed: true, changed: driftCount(diffSnapshots(base, cur, loadScope(p))) };
  } catch {
    return null;
  }
}

function moduleCounts(p) {
  const mods = allFeatures(p, 'module');
  const counts = Object.fromEntries(FEATURE_STATUSES.map((s) => [s, 0]));
  for (const m of mods) counts[m.status] = (counts[m.status] ?? 0) + 1;
  return { total: mods.length, ...counts };
}

// [Japanese, English]
const STEP_HINT = {
  init: {
    product: ['製品概要のヒアリング', 'interview about the product'],
    documents: ['既存資料（外部公開資料・既存設計書・補足資料）の取り込み', 'take in existing documents (public documents, design documents, supplements)'],
    code: ['ソースコードの所在確認と構成把握', 'locate the source code and see how it is organized'],
    site: ['GitHub Pages + Astro/Starlight の確認', 'set up GitHub Pages + Astro/Starlight'],
    templates: ['機能仕様書テンプレートとサイトの章立ての確定', 'settle the feature spec template and the site structure'],
  },
  outline: {
    hypothesis: ['資料から機能の仮説を立てる（外側から。資料が無ければ skipped）', 'draft the features from the documents (outside in; skipped without documents)'],
    skeleton: ['機能仕様書の骨子（大項目・中項目）を作る', 'make the skeleton of the specification (areas and groups)'],
    skeleton_approved: ['骨子の人による承認', 'human approval of the skeleton'],
  },
  design: {
    inventory: ['コード単位のインベントリ作成（画面・API・ジョブ・テーブル等）', 'inventory of code units (screens, APIs, jobs, tables, ...)'],
    modules: ['システム構造（モジュール）への分割', 'partition of the system into modules'],
    modules_approved: ['モジュール分割の人による承認', 'human approval of the module partition'],
  },
  survey: {
    extract: ['観点別エージェントで機能を抽出（資料の観点は骨子の段階で済み。コード・設計書の観点を足す）', 'extract features with one agent per lens (documents were covered by the outline stage; add code and module designs)'],
    merge: ['機能一覧（features.yaml）へ統合し、骨子の中項目に配置する（骨子の増減も）', 'merge into the feature catalog (features.yaml) and place each feature in a group of the skeleton (which may change)'],
    coverage_review: ['網羅性・骨子の整合の複数エージェントレビュー', 'multi-agent review of coverage and fit with the skeleton'],
    catalog_approved: ['機能一覧の人による承認', 'human approval of the feature catalog'],
    pages: ['ページ（画面・外部インターフェース）単位のまとめと画面キャプチャ', 'summaries per page (screen / external interface) and screen captures'],
    pages_approved: ['ページ一覧・外部仕様の人による承認', 'human approval of the page list and external specs'],
  },
};

const STEP_LABEL = {
  outline: { hypothesis: ['機能の仮説', 'Feature hypothesis'], skeleton: ['骨子の作成', 'Draft the skeleton'], skeleton_approved: ['骨子の承認', 'Approve the skeleton'] },
  design: { inventory: ['インベントリ', 'Inventory'], modules: ['モジュール分割', 'Module partition'], modules_approved: ['分割の承認', 'Approve the partition'] },
  survey: {
    extract: ['機能の抽出', 'Extract features'],
    merge: ['統合', 'Merge'],
    coverage_review: ['網羅性レビュー', 'Coverage review'],
    catalog_approved: ['機能一覧の承認', 'Approve the catalog'],
    pages: ['ページ整理', 'Organize pages'],
    pages_approved: ['ページの承認', 'Approve the pages'],
  },
};
const stepLabel = (phase, step) => (STEP_LABEL[phase]?.[step] ? say(...STEP_LABEL[phase][step]) : undefined);

/**
 * What /sg-plan (drift, design, survey) still has to do and where it would start, as a minimal Markdown table.
 * Per-feature plans are not here: /sg-run makes and approves them.
 * /sg-plan shows it and waits for the human before starting.
 */
export function planTable(s) {
  const n = planTarget(s) ?? {};
  const here = n.stage;
  const rows = [];
  const add = (stage, name, items, current) => {
    if (items.length) rows.push(`| ${name} | ${items.join(' → ')} | ${here === stage ? `◀ ${current ?? items[0]}` : ''} |`);
  };
  if (here === 'drift') add('drift', say('変更の反映', 'Reflect changes'), [say('影響範囲の確認', 'Check what is affected')]);
  const review = outlineReview(s);
  const m = s.modules ?? {};
  for (const [phase, name] of [['outline', say('骨子', 'Skeleton')], ['design', say('詳細設計', 'Module designs')], ['survey', say('機能一覧', 'Feature catalog')]]) {
    const steps = s.steps[phase] ?? {};
    // the recommended step is listed even when it is marked done (e.g. no feature folders yet)
    const keys = PHASES[phase].filter((k) => !['done', 'skipped'].includes(steps[k]) || (here === phase && n.step === k));
    const items = keys.map((k) => stepLabel(phase, k));
    let current = stepLabel(phase, n.step);
    if (phase === 'outline' && review) {
      const item = say(`骨子の見直し（${healthItems(s.outline_health, true).join('・')}）`, `Review the skeleton (${healthItems(s.outline_health, true).join(', ')})`);
      items.push(item);
      if (n.step === 'review') current = item;
    }
    if (phase === 'design' && designPending(s)) {
      const writing = say(`設計書の作成（残り ${m.approved + m.drafting + m.reviewing + m.revising} 件）`, `Write the designs (${m.approved + m.drafting + m.reviewing + m.revising} left)`);
      items.push(writing);
      if (n.step === 'run') current = writing;
    } else if (phase === 'design' && keys.includes('modules_approved')) items.push(say('設計書の作成', 'Write the designs'));
    add(phase, name, items, current);
  }
  if (!rows.length) return say('/sg-plan の残り作業はありません。', 'Nothing is left for /sg-plan.');
  return [say('| 段階 | 残りの対応 | 次に取り組む |', '| Stage | Left to do | Next |'), '|---|---|---|', ...rows].join('\n');
}

/**
 * The next human command. `stage` tells a multi-stage skill where to start:
 * /sg-plan covers drift → outline → design → survey; /sg-run covers per-feature plans, build, overviews and judgement.
 */
export function recommend(s) {
  const n = route(s);
  // pages run beside the build: point to them next to /sg-run instead of blocking it
  // likewise the skeleton review (structure DWs, changes since approval): the skeleton first, then pages
  if (n.stage === 'build') {
    const side = outlineReview(s) ?? sidePending(s, true);
    if (side) n.also = side;
  }
  return n;
}

/** Where /sg-plan works: the recommended planning stage, else pages beside the build, else nothing. */
export function planTarget(s) {
  const n = recommend(s);
  if (['drift', 'outline', 'design', 'survey'].includes(n.stage)) return n;
  return n.also ?? null;
}

/** The first open side step (survey pages), once the catalog is approved; null when none. */
function sidePending(s, besideBuild) {
  const steps = s.steps.survey ?? {};
  if (!['done', 'skipped'].includes(steps.catalog_approved)) return null;
  const step = PHASES.survey.find((k) => isSideStep('survey', k) && !['done', 'skipped'].includes(steps[k]));
  if (!step) return null;
  return {
    command: '/sg-plan',
    args: `survey ${step}`,
    reason: besideBuild
      ? say(`ページ層（${stepLabel('survey', step)}）が残っています。機能仕様の生成と並行して進められます（使わないなら skipped）`, `The page layer (${stepLabel('survey', step)}) is open. It can go on beside building the feature specs (set it to skipped if you do not use it)`)
      : say(`生成できる機能はありません。残っているページ層（${stepLabel('survey', step)}）を進めます（使わないなら skipped）`, `No feature can be built now. Go on with the page layer (${stepLabel('survey', step)}; set it to skipped if you do not use it)`),
    phase: 'survey',
    stage: 'survey',
    step,
    resume: steps[step] === 'in-progress',
  };
}

function route(s) {
  for (const phase of ['init', 'outline', 'design', 'survey']) {
    // once init is done, code that moved since the last analysis comes first: reopen only what it affects
    if (phase === 'outline' && (s.drift?.changed || s.drift?.docs_changed)) {
      const what = [s.drift.changed && say(`コードが ${s.drift.changed} ファイル`, `${s.drift.changed} code files`), s.drift.docs_changed && say(`資料が ${s.drift.docs_changed} 件`, `${s.drift.docs_changed} documents`)].filter(Boolean).join(say('、', ' and '));
      return { command: '/sg-plan', reason: say(`前回の解析から${what}変わっています。影響範囲を確認して見直しに戻します`, `Changed since the last analysis: ${what}. Check what is affected and reopen it`), phase: 'design', stage: 'drift' };
    }
    if (phase === 'outline' && s.drift?.docs_untracked && s.drift.baseline) {
      return { command: '/sg-plan', reason: say(`以前の版で読んだ資料のベースラインが未記録です（${s.drift.docs_untracked} 件）。いまの内容を基準にします`, `No baseline for ${s.drift.docs_untracked} documents read by an older version. Their current content becomes the baseline`), phase: 'design', stage: 'drift' };
    }
    if (phase === 'outline' && s.drift && !s.drift.baseline && s.drift.analysed) {
      return { command: '/sg-plan', reason: say('コードのベースライン（解析時点のハッシュ）が未記録です。いまのコードを基準にするか、全体を再調査するかを決めます', 'No baseline (hashes at analysis time) for the code. Decide: adopt the current code, or re-investigate everything'), phase: 'design', stage: 'drift' };
    }
    if (phase === 'survey' && designPending(s)) {
      const m = s.modules;
      const started = (m.done ?? 0) + m.drafting + m.reviewing + m.revising + (m.blocked ?? 0) + (m['needs-info'] ?? 0) > 0;
      return { command: '/sg-plan', reason: say(`詳細設計書が未完了のモジュールがあります（approved ${m.approved}, 作業中 ${m.drafting + m.reviewing + m.revising}）`, `Some module designs are not finished (approved ${m.approved}, in progress ${m.drafting + m.reviewing + m.revising})`), phase: 'design', stage: 'design', step: 'run', resume: started };
    }
    const steps = s.steps[phase] ?? {};
    // side steps (pages) never block what comes after them
    const pending = PHASES[phase].find((k) => !isSideStep(phase, k) && !['done', 'skipped'].includes(steps[k]));
    if (pending) {
      return {
        command: phase === 'init' ? '/sg-init' : '/sg-plan',
        reason: say(`${phase} ${phase === 'init' ? 'フェーズ' : '段階'}: 次は「${STEP_HINT[phase][pending][0]}」(${pending})`, `${phase} ${phase === 'init' ? 'phase' : 'stage'}, next: ${STEP_HINT[phase][pending][1]} (${pending})`),
        phase,
        stage: phase,
        step: pending,
        resume: steps[pending] === 'in-progress', // the step was started in an earlier session
      };
    }
  }
  if (s.scaffolded === 0) {
    return { command: '/sg-plan', reason: say('機能フォルダがありません。features.yaml を確定して `spec-gen feature scaffold` を実行してください', 'There are no feature folders. Settle features.yaml, then run `spec-gen feature scaffold`'), phase: 'survey', stage: 'survey', step: 'catalog_approved' };
  }
  // features placed outside the skeleton (or a broken outline.yaml) hold up the build: specs say where they belong
  if (s.outline_health?.errors) return outlineReview(s);
  const f = s.features;
  if (s.stuck.length) return { command: '/sg-run', args: s.stuck[0], reason: `${say('途中で止まっている機能があります', 'Features stopped midway')}: ${s.stuck.join(', ')}`, phase: 'build', stage: 'build' };
  if (f.approved) return { command: '/sg-run', reason: say(`${f.approved} 件が生成可能（approved）です。並列で生成します${f.identified ? `（プラン未作成 ${f.identified} 件も続けて作成します）` : ''}`, `Ready to build (approved): ${f.approved}. They are built in parallel${f.identified ? ` (then the ${f.identified} without a plan get one)` : ''}`), phase: 'build', stage: 'build' };
  if (f.planned || f.identified) {
    const what = [f.identified && say(`プラン未作成 ${f.identified} 件`, `without a plan: ${f.identified}`), f.planned && say(`承認待ちのプラン ${f.planned} 件`, `plans waiting for approval: ${f.planned}`)].filter(Boolean).join(say('、', ', '));
    return { command: '/sg-run', reason: say(`${what}。プランの作成・承認から始め、続けて生成します`, `Features ${what}. Make and approve the plans first, then build`), phase: 'build', stage: 'build' };
  }
  // nothing to build: settle the skeleton first, then roll the finished features up into the overviews (大項目, then the whole system)
  const review = outlineReview(s);
  if (review) return review;
  const ov = s.overviews?.pending ?? [];
  if (ov.length) {
    const what = ov[0] === 'root' ? say('システム全体の概要', 'the system overview') : say(`大項目の概要書 ${ov.length} 件（${ov.join(', ')}）`, `${ov.length} area overviews (${ov.join(', ')})`);
    return { command: '/sg-run', args: '--overview', reason: say(`機能仕様が揃いました。${what}を書いて上位の整合を確認します`, `The feature specs are complete. Write ${what} and check that the levels above agree`), phase: 'build', stage: 'build', mode: 'overview' };
  }
  // the pages left beside the build come before decisions and publishing
  const side = sidePending(s, false);
  if (side) return side;
  if (f['needs-info'] || f.blocked || s.deferredOpen) {
    return { command: '/sg-run', args: '--resolve', reason: `${say('人の判断待ち', 'Waiting for a human decision')}: needs-info ${f['needs-info']}, blocked ${f.blocked}, deferred(open) ${s.deferredOpen}`, phase: 'build', stage: 'build' };
  }
  return { command: '/sg-publish', reason: say('すべての機能仕様が done です。サイトへ反映しましょう', 'All feature specs are done. Publish them to the site'), phase: 'publish', stage: 'publish' };
}

/** Module designs still to write (blocked / needs-info wait for `/sg-run --resolve` and do not hold up the survey). */
function designPending(s) {
  const m = s.modules ?? {};
  if (s.steps.design && Object.values(s.steps.design).every((v) => v === 'skipped')) return false;
  return (m.approved ?? 0) + (m.drafting ?? 0) + (m.reviewing ?? 0) + (m.revising ?? 0) > 0;
}

function printStatus(s, brief) {
  const icon = (v) => ({ done: '✔', skipped: '–', 'in-progress': '…' })[v] ?? '·';
  const lines = [`spec-gen: ${s.project}   phase=${s.phase}`];
  if (!brief) {
    for (const phase of ['init', 'outline', 'design', 'survey']) {
      const st = s.steps[phase] ?? {};
      lines.push(`  ${phase.padEnd(8)} ${PHASES[phase].map((k) => `${icon(st[k])}${k}`).join('  ')}`);
    }
  }
  const types = Object.entries(s.sources.byType).map(([k, v]) => `${k}:${v}`).join(' ');
  lines.push(`  sources  ${s.sources.total}${types ? ` (${types})` : ''}`);
  if (s.modules.total) lines.push(`  modules  ${s.modules.total}  ${FEATURE_STATUSES.filter((k) => s.modules[k]).map((k) => `${k}:${s.modules[k]}`).join(' ')}`);
  lines.push(`  features catalog=${s.catalog} scaffolded=${s.scaffolded}  ${Object.entries(s.features).filter(([, v]) => v).map(([k, v]) => `${k}:${v}`).join(' ')}`);
  lines.push(`  deferred open=${s.deferredOpen}`);
  const h = s.outline_health;
  if (h?.review) lines.push(`  outline  review: errors:${h.errors} structure-DW:${h.structure_dws.length} changes-since-approval:${h.changes}`);
  if (s.overviews) lines.push(`  overview ${say('大項目', 'areas')} current:${s.overviews.current} to-write:${s.overviews.ready + s.overviews.stale} waiting:${s.overviews.waiting}  system:${s.overviews.root}`);
  if (s.drift) {
    lines.push(`  code     ${s.drift.baseline ? `baseline ${s.drift.baseline}${s.drift.changed ? `  changed:${s.drift.changed} file(s)` : '  unchanged'}` : 'no baseline yet'}`);
    if (s.drift.docs_changed || s.drift.docs_untracked) lines.push(`  docs     changed:${s.drift.docs_changed}${s.drift.docs_untracked ? `  untracked:${s.drift.docs_untracked}` : ''}`);
  }
  const n = recommend(s);
  lines.push(`  next     ${n.command}${n.args ? ` ${n.args}` : ''} — ${n.reason}`);
  if (n.also) lines.push(`  also     ${n.also.command} ${n.also.args} — ${n.also.reason}`);
  console.log(lines.join('\n'));
}
