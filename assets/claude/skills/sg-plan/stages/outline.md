# Stage: outline — the skeleton of the functional specification (outside-in)

The specification is built top-down: first its table of contents — 大項目 (A-01) → 中項目 (A-01-01) — from the documents
and the product brief, **before any code is read**. The later stages fill it with features found in the code, add or drop
items where the code disagrees, and roll the finished specs back up into overviews. You orchestrate; subagents read.

Start from the step in the arguments (`/sg-plan outline <step>`), else the first unfinished step.
At each step start: `npx spec-gen state set outline.<step> in-progress`.

## Step 1: hypothesis — functions the documents describe

Why first: code shows *how* the system is built, not *what users do with it*. The documented functions give the outline
its business vocabulary. They stay **hypotheses (【推定】 at best)**: the code is the fact.

**Skip** (`npx spec-gen state set outline.hypothesis skipped`, one line to the user) when the registry has no design-doc /
public-doc / website source; Step 2 then drafts the skeleton from the product brief and the code map.
**Reopened by drift**: re-run only the lenses whose digests changed.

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

1. Show `npx spec-gen outline summary` as is (the system diagram and the tree: 大項目 / 中項目 / summary / origin), and the
   open questions from the architect's reply. Explain in one line each: 大項目 = a chapter of the published specification,
   中項目 = a section that will hold about 2–12 features, origin = docs / brief / code (code = not in any document yet).
2. Ask about names, borders (what belongs where), order, missing or superfluous items. Say that this is a **hypothesis**:
   the catalog (survey) will add and drop items where the code disagrees, and the human sees those changes at the
   catalog approval. Have `sg-outline-architect` (mode: revise) apply changes; re-run `outline check`.
3. On approval: `npx spec-gen outline approve` (records `outline/approved.yaml`, the base of later diffs) →
   `npx spec-gen state set outline.skeleton_approved done`.

## Done

`npx spec-gen log "sg-plan outline done: areas=N, groups=M" --session sg-plan`, then tell the user: `/clear` → `/sg-plan`
for the module designs (design stage). The code is read there by structure, and each module is tied to the 中項目 it serves.
