# Stage: survey — feature catalog (fill the skeleton from the code)

You **only orchestrate**. Subagents read documents and code, write their results to files, and return ≤ 10-line summaries.

Here the approved skeleton (`{{WS}}/outline/outline.yaml`, 大項目 → 中項目) meets the code: every feature is placed in one
中項目, and where the code disagrees with the skeleton the skeleton changes (中項目 added, split, dropped) — checked
mechanically by `npx spec-gen outline check` and by the structure reviewer, and shown to the human as a diff at approval.
Without an outline (the outline stage was skipped), features keep a flat `category` as before.

First run `npx spec-gen source list` to see the available sources.

Start from the step in the arguments (`/sg-plan survey <step>`), else the first unfinished step.
At each step start: `npx spec-gen state set survey.<step> in-progress`.

## Step 1: extract — per-lens extraction (parallel)

0. **Document lenses are normally done already** (`outline.hypothesis` produced `{{WS}}/survey/extracts/<lens>.md`). Do not rerun them: launch only the
   lenses whose extract file is missing (e.g. outline was skipped, or a new document was added).
1. Lenses: `survey.lenses` in `.spec-gen/config.yaml` (default: functional-spec, user-manual, ui, external-api, code).
2. Pick each lens's sources from the registry (user-manual → public-doc / website; functional-spec → design-doc;
   external-api → API specs among design-docs, and code; ui → screen specs among design-docs, and the UI layer of code; code → code).
   - **If the design stage produced module designs**, the code lens reads the designs (`{{WS}}/design/M-xxx-*/design.md`),
     not the code. With many modules, split by groups of modules as lenses named `design-<M-001..M-005>` (5–8 designs per agent).
   - **Large code without designs** (thousands of files in `sources/code/*-scan.md`): split the code lens by top-level
     areas of code-map.md as lenses named `code-<area>`.
   - A lens with no source: infer it from code or skip it (one line with the reason in `{{WS}}/survey/extracts/README.md`).
3. Launch all `sg-feature-extractor` subagents **in a single message**. Give each:
   - the lens and its source IDs (with digest paths)
   - output `{{WS}}/survey/extracts/<lens>.md` (template: `npx spec-gen template path feature-extract`)
   - `{{WS}}/sources/product-brief.md` and `{{WS}}/sources/code-map.md`
   - `{{WS}}/outline/outline.yaml` if it exists (「カテゴリ案」 = the 中項目)
4. When all summaries are back, show one line per lens (count, concerns) → `npx spec-gen state set survey.extract done`

## Step 2: merge — build the catalog

0. `npx spec-gen catalog plan` decides how (by the estimated size of the extracts, `survey.merge_max_tokens`):
   **single** (fits one integrator, or a catalog already exists and is updated incrementally) → item 1;
   **sharded** (too large for one context) → item 1s.
1. **single**: launch one `sg-catalog-integrator` subagent to build `{{WS}}/survey/features.yaml` from all extracts
   (format: `npx spec-gen template path features.yaml`; reasons in `{{WS}}/survey/merge-notes.md`).
   It validates with `npx spec-gen doctor` and assigns uncovered entry units itself.
   Tell it to **classify every feature by basis** (field `basis` in features.yaml, reasons in `merge-notes.md`): `both` (document and code agree), `docs-only` (documented, not found in code), `code-only`
   (in code, undocumented). Each docs-only / code-only feature gets a DW (it checks the hypothesis against the facts).
   With an outline, tell it to **fill the skeleton** (its rule 7): `outline:` for every feature, and the skeleton changes the
   code calls for, each with its reason in `{{WS}}/outline/changes.md`.
1s. **sharded**:
   1. Launch one `sg-catalog-integrator` per shard **in a single message** (mode: shard). Give each its `input`
      (`survey/catalog-parts/<shard>.input.md`: its extracts, modules and the document rows matched to it by ev:src
      anchor) and its `output` (`survey/catalog-parts/<shard>.yaml`), from `npx spec-gen catalog plan --json`.
   2. When all are back: `npx spec-gen catalog merge` (features.yaml with IDs, and `survey/merge-candidates.md`:
      duplicate candidates across shards, document rows no feature cites). On "not written yet", relaunch that shard.
   3. Launch one `sg-catalog-integrator` (mode: final) with `survey/merge-candidates.md`: it settles only those,
      records the docs-only / code-only DWs (IDs exist now), and assigns uncovered entry units as in item 1.
2. If `doctor` still reports catalog errors, or `npx spec-gen outline check` fails (a feature without a 中項目, an empty
   中項目), have the integrator fix them → `npx spec-gen state set survey.merge done`

## Step 3: coverage_review — coverage review (parallel + mechanical)

**Reopened by drift** (extract / merge stay done; this step is pending; reasons in `{{WS}}/survey/drift.md`) — light procedure:
- entry points added / removed: no reviewers. Start at `coverage --gate catalog` (item 2) and have `sg-catalog-integrator`
  reflect only the new / removed entry points.
- documents changed: launch one docs-to-catalog `sg-coverage-reviewer` subagent with only those digests, then have
  `sg-catalog-integrator` apply its findings (no cross-check).
- with an outline, in both cases also launch the `structure` `sg-coverage-reviewer` (in the same message): new entry points
  and changed documents can leave features in the wrong 中項目. Its findings go to the integrator like the others; a
  finding that would merge or split 大項目 goes to the human in Step 4. Then `npx spec-gen outline check`.
Keep existing feature IDs; new features get new IDs. In Step 4 show only added / changed features and run
`npx spec-gen feature scaffold`. Marking `survey.catalog_approved` done makes the CLI delete `survey/drift.md`.

1. Launch one `sg-coverage-reviewer` subagent per reviewer in `survey.coverage_reviewers` (default: docs-to-catalog,
   cross-check, structure — structure only when an outline exists), in parallel. Output `{{WS}}/survey/coverage/<reviewer>.md` (template: coverage-review).
   Entry-unit coverage and the mechanical placement are not their job: the CLI checks them (`coverage --gate catalog`, `outline check`).
2. Any `verdict: fail` → pass the finding files to `sg-catalog-integrator`, then rerun only the failed reviewers.
   Then `npx spec-gen coverage --gate catalog` and `npx spec-gen outline check`; if either fails, pass the uncovered entry
   units (`npx spec-gen coverage`) or the placement errors to `sg-catalog-integrator`. **At most 2 rounds in total.**
   A structure finding that would merge or split 大項目 is not applied here: it goes to the human in Step 4. For entry units still left, either record a DW
   (`--type gap`) or draft an exclusion **with a reason** for `{{WS}}/sources/code/scope.yaml` (the human decides in Step 4).
3. Anything still undecided: `npx spec-gen defer add --type gap|question --title "..." --by sg-plan` (**always record it**).
4. `npx spec-gen state set survey.coverage_review done`

## Step 4: catalog_approved — human approval (G2)

1. With an outline, first show `npx spec-gen outline summary` as is: the system diagram, the tree with feature counts and
   bases per 中項目, and **the changes since the approved skeleton** (added / dropped / renamed / moved, reasons in
   `{{WS}}/outline/changes.md`). This is where the human sees how the code reshaped the hypothesis.
   Then show `npx spec-gen feature summary` as is (counts by 中項目 (or category) × priority, **by `basis` with the docs-only / code-only
   features by name**, feature names per 中項目; do not read features.yaml yourself), then
   `npx spec-gen defer list --status open`, the entry-point coverage of `npx spec-gen coverage`, and remaining entry points
   (with exclusion proposals).
2. Ask for additions, removals, merges, splits, priority changes — of features and of the skeleton (大項目 / 中項目:
   `sg-outline-architect`, mode revise, moves the features with them). features.yaml may be edited directly (never renumber IDs;
   to drop a feature, set `out_of_scope: true`).
3. Add accepted exclusions to scope.yaml and confirm `npx spec-gen coverage --gate catalog` passes
   (to proceed without passing, confirm the rest is recorded as DW and get the user's consent).
4. On approval: `npx spec-gen outline approve` (when an outline exists; `outline check` must pass) →
   `npx spec-gen feature scaffold` (feature folders and plan.md, with each feature's place in the outline) →
   `npx spec-gen state set survey.catalog_approved done`
5. **Break point.** From here `/sg-run` can plan and build features. Pages (Steps 5–6) run **beside** it and never block it.
   Ask whether to continue with pages now in this session, or stop here (`/clear` → `/sg-run`; pages later with `/sg-plan`,
   possibly in a second session while `/sg-run` or `spec-gen loop` builds).

## Step 5: pages — screens / external interfaces above the features

The specification starts from **pages** (one main screen, or one API / command group when there is no UI); each page links to the
features behind it and shows screenshots. Break point: this step may continue into Step 6 in the same session.
Pages need only the approved catalog, not the feature specs: they run beside `/sg-run` (features may be in any status).

0. **Decide how** (ask before any work; skip the question when `$ARGUMENTS` named this step and the answer is already known):
   - Use the page layer? No → `npx spec-gen state set survey.pages skipped` and `npx spec-gen state set survey.pages_approved skipped`; stop.
   - Screen pages: is a **test environment** available (URL, how to start it, login)? If not: screenshots placed by hand,
     or without screenshots (`capture.require_screenshots: false`, said at approval). Products without UI need no environment.
   Then `npx spec-gen state set survey.pages in-progress`.

1. **Map**: launch `sg-page-mapper` → `{{WS}}/survey/pages.yaml` (+ `pages-notes.md`). Loop `npx spec-gen page check` (fix with the mapper;
   at most 2 rounds, then record the rest as DW or exclusion proposals). Then `npx spec-gen page scaffold`.
   - Product without UI: pages are `api` / `command`. The mapper bases them on an existing API / command spec when there is one,
     else derives the external spec from the code (`external_spec: code`).
2. **Capture** (screen pages): ask the user for a **test environment** URL (never production data), how to start it, and login.
   Set `capture.base_url` (and `capture.storage_state` for a logged-in session: `npx playwright codegen --save-storage=<file> <url>`)
   in `.spec-gen/custom/config.yaml`, then `npx spec-gen page capture --all`. If Playwright is missing, tell the user the install line the CLI prints
   (`npm i -D playwright && npx playwright install chromium`) and wait; if no app can be run, ask for screenshots to be placed
   into `{{WS}}/pages/P-xxx-*/shots/` (or proceed without — `capture.require_screenshots: false` — and say so at approval). Failed steps: fix the
   `capture:` entry in pages.yaml (selectors, URL) and re-run for that page only.
3. **Compare with documents**: for pages with `doc_images`, run `npx spec-gen page compare --all`, then launch one `sg-page-reviewer` per such page
   (parallel) → `pages/P-xxx-*/compare.md`. Differences needing a decision become DW (`--type conflict`).
4. **Write**: launch one `sg-page-writer` per page, in parallel, in a single message. Each must pass `npx spec-gen check P-xxx`
   (screen pages: screenshots / elements / flows; api / command pages: the interface section).
5. `npx spec-gen page check` must pass → `npx spec-gen state set survey.pages done`

## Step 6: pages_approved — human approval (G2b)

1. Show a table: ID / page / surface / route / features / screenshots / document-image differences. For `api` / `command` pages show
   the **external spec in full** (calls → input → output → errors) and say whether it is based on a document or derived from the code —
   the human confirms it.
2. Ask for merges, splits, renames, missing states to capture. pages.yaml may be edited directly (never renumber IDs; drop with
   `out_of_scope: true`); re-run `page scaffold` / `capture` / the writer for what changed.
3. On approval: `npx spec-gen state set survey.pages_approved done`

## Done

`npx spec-gen log "sg-plan survey done: features=N, pages=P|open|skipped, deferred(open)=M" --session sg-plan`, then tell the user:
`/clear` → `/sg-run` creates per-feature plans (in parallel, reviewed, then approved) and builds the specs.
If pages are still open: `/sg-plan` continues them, beside `/sg-run` (`npx spec-gen next` shows them under `also`).
