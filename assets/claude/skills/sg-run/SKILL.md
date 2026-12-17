---
name: sg-run
description: spec-gen の機能ごとのプラン作成・承認と仕様書の生成（プランが無い機能は自動でプラン作成から始め、承認後に並列で書き手・機械チェック・複数レビュアー・修正ループに通す）。F-xxx で 1 機能ずつ、--plan でプランだけ、--review で再レビュー。機能が揃った大項目は概要書に積み上げる（--overview。大項目 → システム全体）。生成できる機能がなければ人の判断待ちを解消する判断モード（--resolve）に入る。
disable-model-invocation: true
argument-hint: "[N=build.parallel] [--waves K] [--headless] | --plan [N] | F-xxx [--review [reviewer...]] | --overview [A-xx | root] | --resolve [DW-xxx | F-xxx]"
allowed-tools: Bash(npx spec-gen *) Read Glob
---

# /sg-run — plan and build feature specs (orchestrator)

You orchestrate subagents; state lives in the CLI. **Do not read specs, code or review bodies yourself** — decide from
subagent summaries and CLI output (only the resolve mode opens the few sources a decision needs).
Talk to the user in {{COMM_LANG}}.

## Current state

!`npx spec-gen status --brief`

## Pick the mode from `$ARGUMENTS`, then Read only that mode file

| arguments | mode | file |
|---|---|---|
| `--resolve [DW-xxx \| F-xxx]`, or `DW-xxx` | D. resolve (human decisions) | `.claude/skills/sg-run/modes/resolve.md` |
| `F-xxx --review [reviewer...]` | C. re-review | `.claude/skills/sg-run/modes/review.md` |
| `F-xxx` | B. one feature (plans it first if needed), reporting each step | `.claude/skills/sg-run/modes/single.md` |
| `--plan [N]` | E. plans only: create, review and approve plans, no build | `.claude/skills/sg-run/modes/plan.md` |
| `--overview [A-xx \| root]` | F. roll-up: 大項目 overviews once their features are done, then the system overview | `.claude/skills/sg-run/modes/overview.md` |
| number / `--waves K` / `--headless` / none | A. batch (parallel waves) | `.claude/skills/sg-run/modes/batch.md` |

- With no arguments, batch mode switches to the overview mode when nothing is buildable and an overview is due
  (`next --json` has `mode: overview`), else to resolve mode when human decisions are pending (batch.md says when).
  A number, `--waves` or `--headless` never enters these modes.
- A feature without a plan (`identified`) or with a plan waiting for approval (`planned`) is handled inside modes A and B:
  they Read `modes/plan.md` first (Stage 0), then build. Clean plans are approved automatically (`plan.approval: auto`, the default, and always headless); a human approves the
  rest — or every plan with `plan.approval: manual`.
- Modes A–C run `.spec-gen/pipeline.md` (feature column). Read it before starting.

## One session = one mode

Do not continue into another mode in the same session (the context grows). When the mode ends, write the log line the
mode file gives and tell the user to `/clear` and run the next command (`npx spec-gen next`).
