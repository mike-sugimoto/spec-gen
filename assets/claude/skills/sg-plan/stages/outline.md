# Stage: outline — the skeleton of the functional specification (outside-in)

The specification is built top-down: first its table of contents — 大項目 (A-01) → 中項目 (A-01-01) — from the documents
and the product brief, **before any code is read**. The later stages fill it with features found in the code, add or drop
items where the code disagrees, and roll the finished specs back up into overviews. You orchestrate; subagents read.

Start from the step in the arguments (`/sg-plan outline <step>`), else the first unfinished step.
At each step start: `npx spec-gen state set outline.<step> in-progress`.

**Reopened by drift** (`{{WS}}/outline/drift.md` exists; `outline.hypothesis` and `skeleton_approved` are pending, `skeleton`
stays done): documents the skeleton cites changed and were re-read. Step 1 re-runs only their lenses, Step 2 is skipped,
Step 3 starts with the architect revising the skeleton from the new extracts. The catalog is updated after this (survey).

**Adopted later** (`/sg-plan outline skeleton` while the catalog is already approved, e.g. a workspace from before v0.6
whose skeleton steps were skipped): draft and approve as usual; the existing features have no 中項目 yet, so `next` then
routes to `review`, where `sg-outline-architect` places them.

**`review`** (`/sg-plan outline review`, the `step` of `next --json`) is not a state step: it is the re-check of an approved
skeleton once the catalog exists. Go to "Review" below.

## Step 1: hypothesis — functions the documents describe

Why first: code shows *how* the system is built, not *what users do with it*. The documented functions give the outline
its business vocabulary. They stay **hypotheses (【推定】 at best)**: the code is the fact.

**Skip** (`npx spec-gen state set outline.hypothesis skipped`, one line to the user) when the registry has no design-doc /
public-doc / website source; Step 2 then drafts the skeleton from the product brief and the code map.
**Reopened by drift**: run only the lenses of the documents listed in `{{WS}}/outline/drift.md` (their extract files are
overwritten; the other extracts stay).

1. `npx spec-gen source list`. Lenses without a source are not run: functional-spec (design-docs), user-manual (public-docs / website),
   ui (screen specs), external-api (API specs). The code lens is **not** run here (it starts from the module designs, in survey).
2. Launch one `sg-feature-extractor` subagent per lens **in a single message**, reading digests only (no code reading), output
   `{{WS}}/survey/extracts/<lens>.md` (template: `npx spec-gen template path feature-extract`). Give `{{WS}}/sources/product-brief.md`
   and say "outline stage (hypothesis)".
3. Show one line per lens (count, concerns) → `npx spec-gen state set outline.hypothesis done`.

## Step 2: skeleton — 大項目 and 中項目

1. Launch the `sg-outline-architect` subagent (mode: draft). It writes `{{WS}}/outline/outline.yaml` and
   `{{WS}}/outline/outline-notes.md`, and runs `npx spec-gen outline check` to 0 errors.
2. Run `npx spec-gen outline check` yourself. Errors → send them back to the architect (at most 2 rounds).
3. `npx spec-gen state set outline.skeleton done`. Break point: Step 3 may follow in this session.

## Step 3: skeleton_approved — human approval (G1c)

0. **Reopened by drift**: first launch `sg-outline-architect` (mode: revise) with `{{WS}}/outline/drift.md` and the re-run
   extracts: it adjusts only the nodes the changed documents call for (features already placed move with them), and
   records each change in `{{WS}}/outline/changes.md`. In item 1 the summary's 「承認済みの骨子からの変更」 is what to review.
1. Show `npx spec-gen outline summary` as is (the system diagram and the tree: 大項目 / 中項目 / summary / origin), and the
   open questions from the architect's reply. Explain in one line each: 大項目 = a chapter of the published specification,
   中項目 = a section that will hold about 2–12 features, origin = docs / brief / code (code = not in any document yet).
2. Ask about names, borders (what belongs where), order, missing or superfluous items. Say that this is a **hypothesis**:
   the catalog (survey) will add and drop items where the code disagrees, and the human sees those changes at the
   catalog approval. Have `sg-outline-architect` (mode: revise) apply changes; re-run `outline check`.
3. On approval: `npx spec-gen outline approve --skeleton` (records `outline/approved.yaml`, the base of later diffs; only the
   structure must pass — a new 中項目 gets its features in the survey) → `npx spec-gen state set outline.skeleton_approved done`
   (removes `outline/drift.md`). Reopened by drift: the next stage is the catalog update (`/clear` → `/sg-plan`).

## Review — re-check the approved skeleton (after the catalog approval)

`next` routes here when the skeleton no longer holds: open `structure` DWs (writers and reviewers found a feature in the
wrong 中項目, a 中項目 that is really two …), changes to `outline.yaml` since the last approval, or `outline check` errors
(a feature in no or an unknown 中項目, an empty 中項目). Check errors hold up `/sg-run`; the rest runs beside it.

1. Show `npx spec-gen outline summary` (the 「承認済みの骨子からの変更」 part), the errors of `npx spec-gen outline check`, and
   `npx spec-gen defer list --status open` filtered to `structure` — one table: | item | what | proposal |.
2. Per item, a decision package (`.spec-gen/rules/hil.md`): keep / move the feature / split, merge, add or drop a node.
   Unapproved changes: accept them or revert. Errors with an obvious fix (a typo in `outline:`) need no question.
3. Launch `sg-outline-architect` (mode: revise) once with all decisions; it moves the features, records the changes in
   `{{WS}}/outline/changes.md` and runs `npx spec-gen outline check` to 0 errors.
4. Record: `npx spec-gen decision add ... --refs DW-xxx` and `npx spec-gen defer resolve DW-xxx --resolution "..." --decision DEC-xxx`
   per structure DW; then `npx spec-gen outline approve` (with the placement check).
5. Features whose 位置づけ changed and are done → `npx spec-gen feature status F-xxx revising --note "outline: moved to A-xx-yy"`.
   Overviews of the touched 大項目 become stale by themselves.
6. `npx spec-gen log "sg-plan outline review: dws=N, changes=M" --session sg-plan`; next: `npx spec-gen next`.

## Done

`npx spec-gen log "sg-plan outline done: areas=N, groups=M" --session sg-plan`, then tell the user: `/clear` → `/sg-plan`
for the module designs (design stage). The code is read there by structure, and each module is tied to the 中項目 it serves.
