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
    h.errors && (short ? `検査エラー ${h.errors}` : `骨子の検査エラー ${h.errors} 件`),
    h.structure_dws.length && (short ? `指摘 ${h.structure_dws.length}` : `骨子への指摘（structure DW）${h.structure_dws.length} 件`),
    h.changes && (short ? `承認後の変更 ${h.changes}` : `承認後の骨子の変更 ${h.changes} 件`),
  ].filter(Boolean);

/** The outline review /sg-plan offers when the skeleton no longer holds (it holds up /sg-run only on check errors). */
function outlineReview(s) {
  const h = s.outline_health;
  if (!h?.review) return null;
  const what = healthItems(h).join('、');
  return {
    command: '/sg-plan',
    args: 'outline review',
    reason: h.errors
      ? `${what}。機能が中項目に正しく配置されるまで機能仕様の生成を止めて、骨子を見直します`
      : `${what}。骨子（大項目・中項目）を見直して承認し直します（機能仕様の生成は止めません）`,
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

const STEP_HINT = {
  init: {
    product: '製品概要のヒアリング',
    documents: '既存資料（外部公開資料・既存設計書・補足資料）の取り込み',
    code: 'ソースコードの所在確認と構成把握',
    site: 'GitHub Pages + Astro/Starlight の確認',
    templates: '機能仕様書テンプレートとサイトの章立ての確定',
  },
  outline: {
    hypothesis: '資料から機能の仮説を立てる（外側から。資料が無ければ skipped）',
    skeleton: '機能仕様書の骨子（大項目・中項目）を作る',
    skeleton_approved: '骨子の人による承認',
  },
  design: {
    inventory: 'コード単位のインベントリ作成（画面・API・ジョブ・テーブル等）',
    modules: 'システム構造（モジュール）への分割',
    modules_approved: 'モジュール分割の人による承認',
  },
  survey: {
    extract: '観点別エージェントで機能を抽出（資料の観点は骨子の段階で済み。コード・設計書の観点を足す）',
    merge: '機能一覧（features.yaml）へ統合し、骨子の中項目に配置する（骨子の増減も）',
    coverage_review: '網羅性・骨子の整合の複数エージェントレビュー',
    catalog_approved: '機能一覧の人による承認',
    pages: 'ページ（画面・外部インターフェース）単位のまとめと画面キャプチャ',
    pages_approved: 'ページ一覧・外部仕様の人による承認',
  },
};

const STEP_LABEL = {
  outline: { hypothesis: '機能の仮説', skeleton: '骨子の作成', skeleton_approved: '骨子の承認' },
  design: { inventory: 'インベントリ', modules: 'モジュール分割', modules_approved: '分割の承認' },
  survey: { extract: '機能の抽出', merge: '統合', coverage_review: '網羅性レビュー', catalog_approved: '機能一覧の承認', pages: 'ページ整理', pages_approved: 'ページの承認' },
};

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
  if (here === 'drift') add('drift', '変更の反映', ['影響範囲の確認']);
  const review = outlineReview(s);
  const m = s.modules ?? {};
  for (const [phase, name] of [['outline', '骨子'], ['design', '詳細設計'], ['survey', '機能一覧']]) {
    const steps = s.steps[phase] ?? {};
    // the recommended step is listed even when it is marked done (e.g. no feature folders yet)
    const keys = PHASES[phase].filter((k) => !['done', 'skipped'].includes(steps[k]) || (here === phase && n.step === k));
    const items = keys.map((k) => STEP_LABEL[phase][k]);
    let current = STEP_LABEL[phase][n.step];
    if (phase === 'outline' && review) {
      const item = `骨子の見直し（${healthItems(s.outline_health, true).join('・')}）`;
      items.push(item);
      if (n.step === 'review') current = item;
    }
    if (phase === 'design' && designPending(s)) {
      const writing = `設計書の作成（残り ${m.approved + m.drafting + m.reviewing + m.revising} 件）`;
      items.push(writing);
      if (n.step === 'run') current = writing;
    } else if (phase === 'design' && keys.includes('modules_approved')) items.push('設計書の作成');
    add(phase, name, items, current);
  }
  if (!rows.length) return '/sg-plan の残り作業はありません。';
  return ['| 段階 | 残りの対応 | 次に取り組む |', '|---|---|---|', ...rows].join('\n');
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
      ? `ページ層（${STEP_LABEL.survey[step]}）が残っています。機能仕様の生成と並行して進められます（使わないなら skipped）`
      : `生成できる機能はありません。残っているページ層（${STEP_LABEL.survey[step]}）を進めます（使わないなら skipped）`,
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
      const what = [s.drift.changed && `コードが ${s.drift.changed} ファイル`, s.drift.docs_changed && `資料が ${s.drift.docs_changed} 件`].filter(Boolean).join('、');
      return { command: '/sg-plan', reason: `前回の解析から${what}変わっています。影響範囲を確認して見直しに戻します`, phase: 'design', stage: 'drift' };
    }
    if (phase === 'outline' && s.drift?.docs_untracked && s.drift.baseline) {
      return { command: '/sg-plan', reason: `以前の版で読んだ資料のベースラインが未記録です（${s.drift.docs_untracked} 件）。いまの内容を基準にします`, phase: 'design', stage: 'drift' };
    }
    if (phase === 'outline' && s.drift && !s.drift.baseline && s.drift.analysed) {
      return { command: '/sg-plan', reason: 'コードのベースライン（解析時点のハッシュ）が未記録です。いまのコードを基準にするか、全体を再調査するかを決めます', phase: 'design', stage: 'drift' };
    }
    if (phase === 'survey' && designPending(s)) {
      const m = s.modules;
      const started = (m.done ?? 0) + m.drafting + m.reviewing + m.revising + (m.blocked ?? 0) + (m['needs-info'] ?? 0) > 0;
      return { command: '/sg-plan', reason: `詳細設計書が未完了のモジュールがあります（approved ${m.approved}, 作業中 ${m.drafting + m.reviewing + m.revising}）`, phase: 'design', stage: 'design', step: 'run', resume: started };
    }
    const steps = s.steps[phase] ?? {};
    // side steps (pages) never block what comes after them
    const pending = PHASES[phase].find((k) => !isSideStep(phase, k) && !['done', 'skipped'].includes(steps[k]));
    if (pending) {
      return {
        command: phase === 'init' ? '/sg-init' : '/sg-plan',
        reason: `${phase} ${phase === 'init' ? 'フェーズ' : '段階'}: 次は「${STEP_HINT[phase][pending]}」(${pending})`,
        phase,
        stage: phase,
        step: pending,
        resume: steps[pending] === 'in-progress', // the step was started in an earlier session
      };
    }
  }
  if (s.scaffolded === 0) {
    return { command: '/sg-plan', reason: '機能フォルダがありません。features.yaml を確定して `spec-gen feature scaffold` を実行してください', phase: 'survey', stage: 'survey', step: 'catalog_approved' };
  }
  // features placed outside the skeleton (or a broken outline.yaml) hold up the build: specs say where they belong
  if (s.outline_health?.errors) return outlineReview(s);
  const f = s.features;
  if (s.stuck.length) return { command: '/sg-run', args: s.stuck[0], reason: `途中で止まっている機能があります: ${s.stuck.join(', ')}`, phase: 'build', stage: 'build' };
  if (f.approved) return { command: '/sg-run', reason: `${f.approved} 件が生成可能（approved）です。並列で生成します${f.identified ? `（プラン未作成 ${f.identified} 件も続けて作成します）` : ''}`, phase: 'build', stage: 'build' };
  if (f.planned || f.identified) {
    const what = [f.identified && `プラン未作成 ${f.identified} 件`, f.planned && `承認待ちのプラン ${f.planned} 件`].filter(Boolean).join('、');
    return { command: '/sg-run', reason: `${what}。プランの作成・承認から始め、続けて生成します`, phase: 'build', stage: 'build' };
  }
  // nothing to build: settle the skeleton first, then roll the finished features up into the overviews (大項目, then the whole system)
  const review = outlineReview(s);
  if (review) return review;
  const ov = s.overviews?.pending ?? [];
  if (ov.length) {
    const what = ov[0] === 'root' ? 'システム全体の概要' : `大項目の概要書 ${ov.length} 件（${ov.join(', ')}）`;
    return { command: '/sg-run', args: '--overview', reason: `機能仕様が揃いました。${what}を書いて上位の整合を確認します`, phase: 'build', stage: 'build', mode: 'overview' };
  }
  // the pages left beside the build come before decisions and publishing
  const side = sidePending(s, false);
  if (side) return side;
  if (f['needs-info'] || f.blocked || s.deferredOpen) {
    return { command: '/sg-run', args: '--resolve', reason: `人の判断待ち: needs-info ${f['needs-info']}, blocked ${f.blocked}, deferred(open) ${s.deferredOpen}`, phase: 'build', stage: 'build' };
  }
  return { command: '/sg-publish', reason: 'すべての機能仕様が done です。サイトへ反映しましょう', phase: 'publish', stage: 'publish' };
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
  if (s.overviews) lines.push(`  overview 大項目 current:${s.overviews.current} to-write:${s.overviews.ready + s.overviews.stale} waiting:${s.overviews.waiting}  system:${s.overviews.root}`);
  if (s.drift) {
    lines.push(`  code     ${s.drift.baseline ? `baseline ${s.drift.baseline}${s.drift.changed ? `  changed:${s.drift.changed} file(s)` : '  unchanged'}` : 'no baseline yet'}`);
    if (s.drift.docs_changed || s.drift.docs_untracked) lines.push(`  docs     changed:${s.drift.docs_changed}${s.drift.docs_untracked ? `  untracked:${s.drift.docs_untracked}` : ''}`);
  }
  const n = recommend(s);
  lines.push(`  next     ${n.command}${n.args ? ` ${n.args}` : ''} — ${n.reason}`);
  if (n.also) lines.push(`  also     ${n.also.command} ${n.also.args} — ${n.also.reason}`);
  console.log(lines.join('\n'));
}
