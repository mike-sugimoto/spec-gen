---
name: sg-plan
description: spec-gen の計画フェーズ（上から下へ）。状態から段階を判定して進める — コード・資料が前回から変わっていれば影響範囲だけ見直しに戻す（drift）→ 骨子（資料から機能の仮説 → 大項目・中項目 → 承認）→ 詳細設計（インベントリ → モジュール分割 → モジュール別の詳細設計書）→ 機能一覧（観点別抽出 → 統合して骨子の中項目に配置・骨子の増減 → 網羅性・骨子の整合レビュー → ページ整理・画面キャプチャ）。機能ごとのプランは /sg-run が作る。/sg-init の後と、/sg-publish の後の次のサイクルで使う。
disable-model-invocation: true
argument-hint: "[drift | outline [hypothesis|skeleton|skeleton_approved|review] | design [inventory|modules|modules_approved|run [N]] | survey [extract|merge|coverage_review|catalog_approved|pages|pages_approved]]"
allowed-tools: Bash(npx spec-gen *) Read Glob
---

# /sg-plan — planning (drift → outline → design → survey)

You orchestrate: subagents read documents and code, the CLI holds the state. `/sg-plan` covers every planning stage
and **the state decides where to start**; the user just types `/sg-plan` each time. Talk to the user in {{COMM_LANG}}.

## Current state

!`npx spec-gen status --brief`

!`npx spec-gen next --json`

!`npx spec-gen status --plan`

## Confirm before starting

Your first reply starts with the table from `status --plan` above, as is (translate the cells if they are not in
{{COMM_LANG}}; add no rows, columns or summaries). Then:

- **Go on without waiting** when `$ARGUMENTS` names a stage or step (the user chose it), or when `next --json` (or its
  `also`, see below) has `resume: true` (the step was started in an earlier session: this continues it). Add one line,
  e.g. 「◀ の「設計書の作成」を続けます。」, and start.
- **Otherwise** (a new stage or step): one line asking whether to start at the ◀ item, e.g.
  「◀ の「分割の承認」から始めてよいですか？」. End your turn and wait; ask in plain text so the table stays visible.
  Continue only after the user agrees; if they ask for another stage or step, follow that.

If the table says there is no remaining work, skip this and go to the `stage` handling below.

## Pick the stage

Use `$ARGUMENTS` if given, else `stage` from `next --json` above; when that is `build`, use `also` from `next --json`
(work beside the build: the skeleton review `stage: outline`, `step: review`, or pages `stage: survey`,
`step: pages | pages_approved`). Read **only** that stage's file.

| argument | `stage` | what | file |
|---|---|---|---|
| `drift` | `drift` | code / documents changed since the baseline → the human confirms the impact → reopen only the affected modules, features, documents and steps | `.claude/skills/sg-plan/stages/drift.md` |
| `outline [step]` | `outline` | document-based feature hypothesis → skeleton of the functional spec (大項目 → 中項目) → human approval (G1c); later `review`: re-check the approved skeleton (structure DWs, unapproved changes, check errors) | `.claude/skills/sg-plan/stages/outline.md` |
| `design [step \| run N]` | `design` | inventory → module partition (each module tied to the 中項目 it serves) → human approval → module design documents (parallel build + review) | `.claude/skills/sg-plan/stages/design.md` |
| `survey [step]` | `survey` | per-lens extraction → merge (features placed in the 中項目; the skeleton changes where the code disagrees) → coverage and structure review → human approval with the skeleton diff (G2); then, beside `/sg-run`, pages (screens / interfaces, captures) → approval (G2b) | `.claude/skills/sg-plan/stages/survey.md` |

- The skeleton review (`outline review`) blocks `/sg-run` only on `outline check` errors (features placed outside the
  skeleton); structure DWs and unapproved changes are reviewed beside it.
- Pages (`survey pages` / `pages_approved`) never block `/sg-run`: once the catalog is approved they may run while
  features are planned and built (another session or `spec-gen loop`).
- Any other `stage` (`init` / `build` without `also` / `publish`): nothing to plan here. Show the `next` command and reason, and stop
  (e.g. "Features without plans exist. `/clear` → `/sg-run` plans, approves and builds them").
- `F-xxx`, `--approve` and `--limit N` (the old plan stage) now belong to `/sg-run`: say `/sg-run F-xxx` / `/sg-run --plan`, and stop.

## One session = one stage

- Steps inside a stage may continue in one session (follow the stage file's break points). Never enter the next stage
  in the same session — except a small drift: when `drift apply` says `followup.inline: true`, the drift stage finishes
  the reopened work in the same session (`stages/drift-followup.md`).
- At the end of the stage: `npx spec-gen log "..." --session sg-plan`, then tell the user "`/clear` → `/sg-plan` for the
  next stage (<name>)" — or "`/clear` → `/sg-run`" once the catalog is approved (it plans each feature itself). If pages
  are still open, add that `/sg-plan` continues them beside `/sg-run` (or `npx spec-gen state set survey.pages skipped`
  and `survey.pages_approved skipped` to go without them).
- If the conversation grows long mid-stage, stop at a step / wave boundary with a log line; `/clear` → `/sg-plan` resumes.
