# spec-gen build pipeline (shared by /sg-run and /sg-plan design stage; per-feature plans are made before it, see /sg-run modes/plan.md)

One pipeline builds both feature specs (F-xxx) and module design documents (M-xxx).
Read the column for the kind of item you are building:

| | feature (F-xxx, /sg-run) | module (M-xxx, /sg-plan design) |
|---|---|---|
| CLI noun | `feature` (`feature claim`, `feature status`, `feature ready`) | `design` (`design claim`, `design status`, `design ready`) |
| writer subagent | `sg-spec-writer` | `sg-design-writer` |
| work packet / document | `plan.md` / `spec.md` | `packet.md` / `design.md` |
| template | `feature-spec` | `module-design` |
| reviewers | plan.md `reviewers` (default: evidence, completeness, consistency) | packet.md `reviewers` (default: evidence, consistency; unit coverage is checked by `check M-xxx`) |

Below, `<noun>` is `feature` or `design`, and paths come from `npx spec-gen <noun> show <ID>`.

```mermaid
stateDiagram-v2
    [*] --> approved
    approved --> drafting: 1 claim + writer
    drafting --> drafting: 2 check NG (max 2)
    drafting --> reviewing: 2 check OK
    reviewing --> done: 3 all reviewers pass
    reviewing --> revising: 3 findings (iteration < max)
    revising --> reviewing: 4 fix → 2
    reviewing --> blocked: iteration = max
    drafting --> needs_info: cannot write (missing info)
    done --> [*]
```

## Waves (parallel build of N items)

1. **Pick items** (N = the caller's parallelism):
   - Resume first: `npx spec-gen <noun> ready --for resume --json`. An item with `active: true` changed within
     `build.lease_minutes` and **may be in progress in another session**. Interactive: ask the user
     ("F-xxx was updated n min ago — is another session working on it?") and drop it if yes.
     Headless: add `--skip-active` instead of asking.
     Items with `active: false` (reopened by a decision or drift, or left behind) need no question: take them with
     `npx spec-gen <noun> claim <ID...>` before any work, and drop those it prints as `skipped`.
   - Then new items: `npx spec-gen <noun> claim --limit <N − resumed> --json`. The CLI selects and moves them to
     drafting under one lock, so two sessions never take the same item. Never do `ready --for build` + `status drafting`.
   - Resumed items start at the position in the **Resume table**.
2. **Stage A — writers in parallel**: launch one writer per item **in a single message** (Step 1).
3. **Stage B — check**: as writers return, run Step 2 per item (fix rounds in parallel).
4. **Stage C — reviewers in parallel**: all reviewing items × their reviewers **in a single message**
   (N=3 features → 9 subagents). Throughput depends on Claude Code and account rate limits; if it is slow or
   errors appear, suggest lowering `build.parallel`.
5. **Stage D — aggregate**: Step 3.3 per item; changes-requested → Step 4 (revision writers in parallel) → Stage B.
6. When every item of the wave is done / blocked / needs-info, report a table (columns given by the caller) and
   write `npx spec-gen log "<caller> wave: done=.. blocked=.. needs-info=.." --session <caller>`.

## Step 1 — draft (writer)

1. `npx spec-gen <noun> claim <ID>` (approved → drafting). If it prints `skipped`, another session took it: stop.
   Not needed for items already claimed in Waves 1.
2. Launch the writer subagent with:
   - item ID, packet and document paths
   - template: output of `npx spec-gen template path <template>`
   - "Write within the packet's reading list (「読むべきコード」/「参照する資料」). If you need much more than that, stop and report."
   - "Run `npx spec-gen check <ID>` until it has 0 errors before returning. Summary ≤ 5 lines."
3. If the writer reports the scope is insufficient or too large: `<noun> status <ID> needs-info --note "..."`,
   `npx spec-gen defer add --type todo --feature <ID> --title "<plan revision needed: what>"` (title in the document
   language), and end the pipeline for this item.

## Step 2 — deterministic check

1. Run `npx spec-gen check <ID> --bundle` **yourself** (do not trust the writer's report). `--bundle` also writes
   `<item folder>/evidence-bundle.md` (every claim with excerpts of what it cites) for the evidence reviewer.
2. On errors, give the writer the path of `<item folder>/check.json` to fix (resume the same writer with SendMessage if
   possible; otherwise a new writer gets check.json and the document). At most 2 rounds.
3. Still failing → `<noun> status <ID> blocked --note "check failed"` + `defer add --type todo`. End.
4. OK → `npx spec-gen <noun> status <ID> reviewing` (iteration +1).

## Step 3 — multi-agent review

1. `npx spec-gen review summary <ID>` lists the reviewers **missing** for the current iteration; launch only those.
   The CLI picks them (by priority, evidence only after drift) and carries over earlier passes of this cycle
   (`carried_from`); evidence runs every iteration.
2. Launch in parallel **in a single message**, each in its own context (never pass the writer's summary):
   - evidence → `sg-reviewer-evidence` subagent (opens every cited source: hallucination check)
   - completeness → `sg-reviewer-completeness` subagent (gaps against template, packet, code branches, documents)
   - consistency → `sg-reviewer-consistency` subagent (terms, decisions, other specs, documents)
   - any other name `<name>` → `sg-reviewer-<name>` (project-specific reviewer)
   Give each: item ID, document and packet paths, iteration, output `reviews/<reviewer>-it<iteration>.md` (template: review-report);
   the evidence reviewer also gets the path of `evidence-bundle.md` (from the last Step 2).
3. `npx spec-gen review summary <ID>`:
   - `approved` → `npx spec-gen <noun> status <ID> done` (the CLI refuses done unless the summary is approved; `--force` only on a human's explicit decision)
   - `changes-requested` → Step 4
   - `incomplete` → relaunch only the missing reviewers (once)
   - `stale` → the document changed after review started; the verdicts are void.
     `<noun> status <ID> revising --note "spec changed during review"` → Step 2. If iteration is at the limit: blocked + DW.

## Step 4 — revise

1. If iteration has reached `max_iterations`: `<noun> status <ID> blocked --note "review not converged"`, record the main
   findings with `defer add --type todo --feature <ID>`, and stop (a human decides in `/sg-run --resolve`).
2. `npx spec-gen <noun> status <ID> revising`
3. Relaunch the writer with:
   - review findings: the review file paths of this iteration, and "Address every critical / major finding. For a finding
     you do not apply, write the reason in `reviews/response-it<N>.md`, not in the document. Business decisions
     (e.g. document vs code conflicts) become 【不明】 + DW."
   - reopened by code / document changes (the item folder has `drift.md`, no review files): the path of `drift.md`, and
     "Re-open the listed files and align the affected statements and citations with the current code / documents."
     (The iteration was reset to 0.)
4. Back to Step 2.

## Resume table

| status | resume at |
|---|---|
| approved | Step 1 (`claim <ID>`) |
| drafting, document missing | Step 1 |
| drafting, document exists | Step 2 |
| reviewing | Step 3 (missing reviewers only) |
| revising | Step 4.3 (pass `drift.md` if present) |

## Rules

- Take only the short summaries from subagents. Do not read documents or review bodies yourself; aggregation is done by the CLI.
- Shared files change only through the CLI. Writers and reviewers write only inside their own item folder.
