---
name: sg-run
description: spec-gen の機能仕様書を生成する（承認済みの機能を並列に、書き手・機械チェック・複数レビュアー・修正ループに通す）。F-xxx で 1 機能ずつ、--review で再レビュー。生成できる機能がなければ人の判断待ちを解消する判断モード（--resolve）に入る。
disable-model-invocation: true
argument-hint: "[N=build.parallel] [--waves K] [--headless] | F-xxx [--review [reviewer...]] | --resolve [DW-xxx | F-xxx]"
allowed-tools: Bash(npx spec-gen *) Read Glob
---

# /sg-run — build feature specs (orchestrator)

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
| `F-xxx` | B. one feature, reporting each step | `.claude/skills/sg-run/modes/single.md` |
| number / `--waves K` / `--headless` / none | A. batch (parallel waves) | `.claude/skills/sg-run/modes/batch.md` |

- With no arguments, batch mode switches to resolve mode when nothing is buildable but human decisions are pending
  (batch.md says when). A number, `--waves` or `--headless` never enters resolve mode.
- Modes A–C run `_spec-gen/pipeline.md` (feature column). Read it before starting.

## One session = one mode

Do not continue into another mode in the same session (the context grows). When the mode ends, write the log line the
mode file gives and tell the user to `/clear` and run the next command (`npx spec-gen next`).
