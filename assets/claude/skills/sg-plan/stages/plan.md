# Stage: plan — per-feature plans (BMAD story planning)

A plan is the work packet that fixes what the writer reads and what it writes. A good plan keeps spec generation inside
one context window.

First run `npx spec-gen feature list` to see feature states.

## Mode (arguments)

- `--approve` → **approval mode** (B)
- `F-xxx` → launch one `sg-planner` subagent for that feature, then go straight to approving it with the user
- none (stage `plan`) / `--limit N` → **creation mode** (A); stage `approve` → approval mode (B).
  N defaults to `build.parallel` × 2 in `_spec-gen/config.yaml`.

## A. Creation (parallel)

1. `npx spec-gen feature ready --for plan --limit N --json`. None → B.
2. Launch one `sg-planner` subagent per feature **in a single message**. Give each:
   - feature ID and the plan path from `npx spec-gen feature show <ID>`
   - its entry in `{{WS}}/survey/features.yaml` (title, summary, evidence)
   - `{{WS}}/sources/code-map.md` and the related digest paths
3. Each planner fills plan.md, gets `npx spec-gen check <ID> --plan` to 0 errors, sets `planned`, and returns ≤ 5 lines
   (or sets `needs-info` and records the reason with `defer add`).
4. **Plan review (parallel)**: if `plan.review` is true (default), launch one `sg-plan-reviewer` subagent per planned
   feature **in a single message** (separate context; never pass the planner's summary). Give: feature ID, plan.md path,
   output `features/<ID>-*/plan-review.md`.
5. `npx spec-gen review plans`. For `review: concerns`: `feature status <ID> identified`, relaunch `sg-planner` with the
   plan-review.md path, then review again. **One round only**; what remains is decided by the human in B.
6. Show all results as a table; let the user choose to continue to B or stop here (`/clear` → `/sg-plan --approve`).

## B. Approval (HIL gate G3)

1. `npx spec-gen review plans` gives, per planned feature, the plan check, files to read, entry points and the review verdict.
   Take **at most 10 features per session** (more → approve the rest after `/clear` → `/sg-plan --approve`).
   For each, read only plan.md sections 1 (scope), 6 (issues), 8 (questions) and the findings table of plan-review.md —
   never code or digests — and show **≤ 5 lines per feature** in one table:
   scope / entry points / files to read / main issues and risks / questions for the human / open review findings.
   - Features with `check` errors or `review: missing` are not candidates; recommend redoing A first.
   - **Returned from approved to planned by drift** (folder has `drift.md`): mark 「コード変更」 in the table. If
     `npx spec-gen check <ID> --plan` fails (removed files, ranges out of bounds), set `identified` and have `sg-planner`
     fix it with `drift.md` (A).
2. Let the user choose: approve all / approve by number / request changes.
   - approve: `npx spec-gen feature status <ID> approved --note "approved by human"`
   - answers to questions: append to plan.md section 8; business decisions also `npx spec-gen decision add ...`
   - changes: append to plan.md section 7, or relaunch the planner (`feature status <ID> identified` → A)
   - reading list far above 20 files → **propose a split** (new ID in features.yaml → `feature scaffold`)
3. `npx spec-gen log "sg-plan: approved=N, needs-info=M" --session sg-plan`; tell the user `/clear` → `/sg-run`
   builds the approved specs in parallel (or `/sg-plan --approve` if planned features remain).
