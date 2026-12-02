---
name: sg-plan
description: spec-gen の計画フェーズ。状態から段階を判定して進める — コード・資料が前回から変わっていれば影響範囲だけ見直しに戻す（drift）→ 詳細設計（インベントリ → モジュール分割 → モジュール別の詳細設計書）→ 機能一覧（観点別抽出 → 統合 → 網羅性レビュー）→ 機能ごとのプラン作成と承認。/sg-init の後と、/sg-publish の後の次のサイクルで使う。
disable-model-invocation: true
argument-hint: "[drift | design [inventory|outline|modules|modules_approved|run [N]] | survey [extract|merge|coverage_review|catalog_approved|pages|pages_approved] | F-xxx | --approve | --limit N]"
allowed-tools: Bash(npx spec-gen *) Read Glob
---

# /sg-plan — planning (drift → design → survey → plan)

You orchestrate: subagents read documents and code, the CLI holds the state. `/sg-plan` covers every planning stage
and **the state decides where to start**; the user just types `/sg-plan` each time. Talk to the user in {{COMM_LANG}}.

## Current state

!`npx spec-gen status --brief`

!`npx spec-gen next --json`

## Pick the stage

Use `$ARGUMENTS` if given, else `stage` from `next --json` above. Read **only** that stage's file.

| argument | `stage` | what | file |
|---|---|---|---|
| `drift` | `drift` | code / documents changed since the baseline → the human confirms the impact → reopen only the affected modules, features, documents and steps | `.claude/skills/sg-plan/stages/drift.md` |
| `design [step \| run N]` | `design` | inventory → document-based feature hypothesis (outline) → module partition → human approval → module design documents (parallel build + review) | `.claude/skills/sg-plan/stages/design.md` |
| `survey [step]` | `survey` | per-lens extraction → merge → coverage review → human approval (G2) → pages (screens / interfaces, captures) → approval (G2b) | `.claude/skills/sg-plan/stages/survey.md` |
| `F-xxx` / `--limit N` / `--approve` | `plan` / `approve` | per-feature plans → plan review → human approval (G3) | `.claude/skills/sg-plan/stages/plan.md` |

- Any other `stage` (`init` / `build` / `publish`): nothing to plan. Show the `next` command and reason, and stop
  (e.g. "Approved features exist. `/clear` → `/sg-run` builds them").
- Before starting, state the position in one line, e.g. 「いま: 詳細設計 › モジュール分割の承認（人の承認が必要です）」.

## One session = one stage

- Steps inside a stage may continue in one session (follow the stage file's break points). Never enter the next stage
  in the same session.
- At the end of the stage: `npx spec-gen log "..." --session sg-plan`, then tell the user "`/clear` → `/sg-plan` for the
  next stage (<name>)" — or "`/clear` → `/sg-run`" once plans are approved.
- If the conversation grows long mid-stage, stop at a step / wave boundary with a log line; `/clear` → `/sg-plan` resumes.
