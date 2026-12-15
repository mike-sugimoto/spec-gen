# Plan — per-feature plans and their approval (HIL gate G3)

A plan is the work packet that fixes what the writer reads and what it writes. A good plan keeps spec generation inside
one context window. This file is read by batch mode (as Stage 0 of a wave), by single mode, and by `/sg-run --plan`.

First run `npx spec-gen feature list` to see feature states.

**Approval mode** (decide once): **auto** (default `plan.approval`, and always with `--headless`): clean plans are
approved by the CLI and a human sees only the rest; **manual** (`plan.approval: manual`): a human approves every plan.

The caller gives the target: a feature ID, or a limit L (batch: `N − features already approved and buildable`;
`--plan [N]`: N, default `build.parallel` × 2). L ≤ 0 → skip A and go to B for plans already waiting.

## A. Create plans (parallel)

1. `npx spec-gen feature ready --for plan --limit L --json` (a given ID: just that feature). None → B.
2. Launch one `sg-planner` subagent per feature **in a single message**. Give each:
   - feature ID and the plan path from `npx spec-gen feature show <ID>`
   - its entry in `{{WS}}/survey/features.yaml` (title, summary, evidence)
   - `{{WS}}/sources/code-map.md` and the related digest paths
3. Each planner fills plan.md, gets `npx spec-gen check <ID> --plan` to 0 errors, sets `planned`, and returns ≤ 5 lines
   (or sets `needs-info` and records the reason with `defer add`).
4. **Plan review (parallel)**: `npx spec-gen review plans --json`; launch one `sg-plan-reviewer` subagent per planned
   feature with `review_needed: true` and `review: missing` **in a single message** (separate context; never pass the
   planner's summary). Give: feature ID, plan.md path, output `features/<ID>-*/plan-review.md`. Small clean plans
   (check ok, at most one module, half the reading budget, not reopened by drift) need none (`plan.review: auto`).
5. `npx spec-gen review plans`. For `review: concerns`: `feature status <ID> identified`, relaunch `sg-planner` with the
   plan-review.md path, then review again. **One round only**; what remains is decided in B.

## B. Approve

`npx spec-gen review plans` lists every planned feature (new ones and ones waiting from earlier sessions) with the plan
check, files to read, entry points and the review verdict.

### auto

`npx spec-gen review plans --approve-clean` approves the clean ones (check ok, reading list within budget, plan review
pass or not needed) and lists the rest (`concerns`, `OVERSIZE`, check errors are never approved automatically).
- **Headless**: leave the rest `planned`; never ask; mention them once in the report.
- **Interactive**: if any are left, run "manual" below for them only (the sheet now lists just those). Nothing left → go on.

### manual

1. Show `npx spec-gen review plans --sheet` as is (translate the cells if {{COMM_LANG}} is not Japanese). It is one row
   per feature — scope / entry points and reading size / issues and risks / questions for the human / major review
   findings, with flags `コード変更` and `OVERSIZE` — at most 10 rows (one session's worth; the rest waits for the next
   `/sg-run`). Do not read plan.md, code or digests to build it; open one plan only when the user asks about it.
   - Features with `check` errors, or a review that is needed but missing, are not candidates; redo A for them first.
   - **Returned from approved to planned by drift** (folder has `drift.md`; the sheet shows 「コード変更」). If
     `npx spec-gen check <ID> --plan` fails (removed files, ranges out of bounds), set `identified` and have `sg-planner`
     fix it with `drift.md` (A).
2. Let the user choose: approve all / approve by number / request changes.
   - approve: `npx spec-gen feature status <ID> approved --note "approved by human"`
   - answers to questions: append to plan.md section 8; business decisions also `npx spec-gen decision add ...`
   - changes: append to plan.md section 7, or relaunch the planner (`feature status <ID> identified` → A)
   - **oversize** (`review plans` shows `OVERSIZE`: the reading list is over `plan.max_read_files` files or `plan.max_read_tokens`
     estimated tokens, ±30%): show the tokens in the table and **propose a split** — use the planner's proposal in plan.md
     section 7, or a split along the entry points. On consent: add the new features to `{{WS}}/survey/features.yaml`
     (new IDs, never renumber; narrow the original's title / summary), `npx spec-gen feature scaffold`, set the original
     `identified` (`feature status <ID> identified`), and run A again for the original and the new features.
     If the user keeps it as is, approve it (the budget is a guide, not a wall).

## End

`npx spec-gen log "sg-run plan: planned=N, approved=M, waiting=K" --session sg-run`. Then the caller continues:
batch mode builds the approved features; `/sg-run --plan` stops and tells the user `/clear` → `/sg-run` builds them.
