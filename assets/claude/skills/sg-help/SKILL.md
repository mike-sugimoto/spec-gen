---
name: sg-help
description: spec-gen の現在地と次にやることを示す。「次は何をすればいい？」「spec-gen の進捗は？」と聞かれたときに使う。
allowed-tools: Bash(npx spec-gen *) Read
---

# /sg-help — where we are, what is next

## Current state

!`npx spec-gen status`

## Do

1. Summarize the state above in {{COMM_LANG}} in ≤ 5 lines (phase, finished steps, feature counts by status, open items).
2. Recommend exactly one command — the one under "next" — with its reason. If an "also" line is shown, add it in one line
   as work that can run beside it (pages, in another session).
3. If the user asked something else, answer from the map below; `npx spec-gen help` lists every CLI command.

## Map

| phase | command | what | human |
|---|---|---|---|
| sources & setup | `/sg-init` | product brief → existing documents (public / design / supplements) → source code → GitHub Pages + Astro/Starlight → templates and site structure | confirms understanding, fixes settings |
| planning | `/sg-plan` | picks the stage from the state: code / documents changed since last time → reopen only the affected work (drift) → skeleton of the spec (document-based hypothesis → 大項目 / 中項目) → module designs (inventory → partition tied to the 中項目 → parallel designs + review) → feature catalog (per-lens extraction → merge into the 中項目, the skeleton changes where the code disagrees → coverage and structure review) → pages (screens / external interfaces, captures; beside `/sg-run`, never blocking it). `/clear` → `/sg-plan` between stages | approves skeleton, partition, catalog (with the skeleton diff), pages |
| plan + build | `/sg-run` / `/sg-run F-xxx` | per feature: plan (when missing) → plan review → approval → writer → check → reviewers → revision loop (parallel / one feature). Enters the resolve mode when nothing is buildable | approves the plans not approved automatically (all with `plan.approval: manual`), decides when needed |
| plan only | `/sg-run --plan [N]` | create, review and approve plans without building (approve many at once) | approves plans |
| roll-up | `/sg-run --overview [A-xx \| root]` | once every feature of a 大項目 is done: its overview (diagrams, every feature by ID) → review → stamp; then the system overview. `npx spec-gen outline status` shows what is due | — |
| resolve | `/sg-run --resolve` | decide open items, conflicts, blocked features (DW from any phase) | decides |
| publish | `/sg-publish` | sync to the site, build, GitHub Pages | publication scope |
| re-review | `/sg-run F-xxx --review` | review a hand-edited spec again | — |
| unattended | `npx spec-gen loop` (terminal, not inside Claude Code) | repeats `/sg-run` headless while features are buildable | — |

Cycle: `/sg-init` → `/sg-plan` → `/sg-run` → `/sg-publish` → `/sg-plan` (or `/sg-run` when nothing changed) → … (`/clear` after each).
Whenever the context gets heavy: `/clear` → `/sg-help` resumes (all state is in `{{WS}}/`).
