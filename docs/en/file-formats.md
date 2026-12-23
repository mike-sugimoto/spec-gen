# File formats

**English** | [日本語](../ja/file-formats.md)

> The examples show a workspace whose `document_language` is English. With Japanese, the headings, table columns, notes and confidence labels
> (【確定】, 【推定】, 【不明】) are in Japanese; IDs, keys and markers are the same. See [Language](customization.md#language).

## sg-workspace/state.yaml

```yaml
phase: survey            # init → outline → design → survey → build → publish (advances when all steps are closed)
steps:
  init:    { product: done, documents: done, code: done, site: done, templates: done }
  outline: { hypothesis: done, skeleton: done, skeleton_approved: done }
  design:  { inventory: done, modules: done, modules_approved: done }
  survey:  { extract: done, merge: in-progress, coverage_review: pending, catalog_approved: pending }
history:
  - { at: 2026-12-01T10:00:00Z, set: init.product, to: done }
  - { at: 2026-12-08T09:00:00Z, set: survey.coverage_review, to: pending, note: drift since 2026-12-01T10:00:00Z }
```

- Update with `npx spec-gen state set <phase>.<step> pending|in-progress|done|skipped` (phase is init / outline / design / survey)
- `drift apply` returns only the affected steps from `done` to `pending` and sets `phase` to match (the reason stays in history)
- A state.yaml from before v0.6 (without an `outline` phase) is migrated when read: `design.outline` moves to `outline.hypothesis`. If the catalog was approved (`survey.catalog_approved` is done / skipped), `outline.skeleton` and `skeleton_approved` become skipped and generation continues with features in categories (use `/sg-plan outline skeleton` to add an outline later). If not, work starts from the outline as in a new workspace. The next `state set` writes this back and records it in history

## next --json (deciding what to do next)

This is not a file, but skills use this output to decide where to start, so its format is fixed. The decision is made by `recommend()` in `src/commands/status.js`.

```json
{ "command": "/sg-plan", "stage": "survey", "step": "merge", "phase": "survey", "reason": "survey stage: next is merging into the feature catalog (merge)" }
```

With `stage: build`, `/sg-plan` work that can run in parallel is given in `also` (an outline review if there is one, otherwise the remaining page layer).
`step: review` (outline review) is not a step in the state; it is expressed with `args: "outline review"`.

| `stage` | `command` | Condition (checked from the top) |
|---|---|---|
| `init` | `/sg-init` | init steps remain |
| `drift` | `/sg-plan` | The code changed since the baseline, or it was analysed but has no baseline |
| `outline` | `/sg-plan` | outline steps remain |
| `design` | `/sg-plan` | design steps remain, or some module designs are unfinished (`step: run`) |
| `survey` | `/sg-plan` | survey steps remain, or there are no feature folders |
| `outline` (`step: review`) | `/sg-plan outline review` | After catalog approval, `outline check` reports errors (features outside the outline). Comes before `/sg-run` |
| `build` | `/sg-run F-xxx` | A feature is in progress (drafting / reviewing / revising) |
| `build` | `/sg-run` | There are approved features (unplanned ones are then planned as well) |
| `build` | `/sg-run` | There are features awaiting approval (planned) or without a plan (identified); starts with planning and approval |
| `outline` (`step: review`) | `/sg-plan outline review` | Nothing can be generated, and there are open structure DWs or outline changes since approval (listed in `also` while features can be generated) |
| `build` | `/sg-run --overview` | The overview of an area whose features are all done, or the system overview, is missing or stale (`mode: "overview"`) |
| `build` | `/sg-run --resolve` | Decisions are pending (needs-info / blocked / open DWs) |
| `publish` | `/sg-publish` | Everything is done |

## sources/registry.yaml (source registry)

```yaml
sources:
  - id: SRC-002
    type: public-doc        # product-brief | website | public-doc | design-doc | code | supplement
    title: User manual v3.2
    location: sg-workspace/inbox/public-docs/manual.pdf   # path (repo-relative or absolute) or URL
    kind: file              # file | dir | url
    status: confirmed       # registered → digested → confirmed | excluded
    digest: public-docs/SRC-002.md                         # relative to sources/
    sha256: 3f1c…
    added: 2026-12-01
```

- `location` is recorded relative to the repository if it is inside it or in a sibling directory up to two levels away, and as an absolute path otherwise.
- **Machine-specific locations** are recorded in `sources/locations.local.yaml` (not in git) with `npx spec-gen source locate SRC-004 /path/on/this/machine` and take precedence over the registry.
  If a path differs on a team member's machine, `doctor` shows the source and the `source locate` command.
- For websites, `npx spec-gen source fetch SRC-003` saves the original text in `sources/converted/SRC-003/` (Markdown per page and an `index.md`)
  and records it as `snapshot` in the registry. sg-source-reader reads the snapshot if there is one.
- `sg-source-reader` converts Word / PowerPoint / Excel to Markdown in `sources/converted/<ID>.md` before reading (the converted text is kept as evidence).
- `source add` adds the Claude Code permission subagents need to read the source without a prompt: for a URL, `WebFetch(domain:<host>)` in `.claude/settings.json`; for a path outside the repository, `Read(//<absolute path>/**)` in `.claude/settings.local.json`.

## outline/outline.yaml (the outline — areas and groups of the functional spec)

sg-outline-architect builds it from the documents and the product brief (without reading code), and a person approves it (`outline approve` records it in `outline/approved.yaml`).
In the catalog (survey), each feature is placed in a group, and items are added, removed or split where the code disagrees. The functional specs on the site follow this order.

```yaml
title: "Foo functional specification"
areas:
  - id: A-02                # A-01 … Never change or reuse
    title: Orders
    slug: order             # optional; folder name outline/A-02-order/
    summary: From receiving an order to cancelling it
    origin: docs            # what the item is based on: docs (documents) | code (code only) | brief (product brief only)
    evidence: [ev:src:SRC-002#order]
    groups:
      - id: A-02-01         # A-02-01 … The ID stays the same even if the group moves
        title: Placing orders
        summary: A user confirms an order from the cart
        includes: Choosing a payment method
        excludes: Changes after ordering (A-02-02)
        origin: docs
        evidence: [ev:src:SRC-002#checkout]
      - id: A-02-03
        title: Bulk import
        summary: Import orders from CSV
        origin: code        # not in the documents, found in the code
      - id: A-02-04
        title: Gift orders
        out_of_scope: true  # excluded without deleting it
        note: Documents only. Discontinued in 2024 (DEC-007)
```

What `npx spec-gen outline check` verifies:

| Target | Errors | Warnings |
|---|---|---|
| The outline itself | Malformed or duplicate IDs, missing title, an area without groups, a third level | Missing summary, more groups in an area than `outline.max_groups_per_area` (default 8) |
| After features are placed (features.yaml has features) | A feature without a group; an `outline:` naming an ID that does not exist, is out of scope or is an area; **a group without features** | More features in a group than `outline.max_features_per_group` (default 12); a group moved to another area |

Related files:

| File | Written by | Contents |
|---|---|---|
| `outline/approved.yaml` | `outline approve` | The outline a person last approved (G1c, G2, the G1d review). Reference for `outline diff` / `summary`. Do not edit. At G1c, `--skeleton` checks structure only |
| `outline/drift.md` | `drift apply` | Why the outline needs review after a document it cites changed (the changed documents, and the areas and groups with them in `evidence`). The CLI deletes it on `state set outline.skeleton_approved done` |
| `outline/outline-notes.md` | sg-outline-architect | Why the outline was cut this way, and undecided points |
| `outline/changes.md` | sg-catalog-integrator / sg-outline-architect | Why the outline changed after approval (date, item, change, reason, trigger) |
| `outline/A-xx-slug/overview.md` | sg-overview-writer | Area overview (template `area-overview`). `outline stamp` adds `stamp` to the frontmatter after review |
| `outline/A-xx-slug/packet.md` | `outline packet A-xx` | Work packet for the overview (groups and features, the summary and processing flow of each spec, a structure diagram, open DWs that name or are cited by its features; for `root`, all open DWs) |
| `outline/A-xx-slug/review.md` | sg-reviewer-consistency (overview mode) | Review of the overview (it can be stamped with `verdict: pass`) |
| `outline/overview.md`, `overview-packet.md`, `overview-review.md` | Same (`root`) | System overview (template `system-overview`) |

State of an overview (`npx spec-gen outline status`):

```mermaid
stateDiagram-v2
    [*] --> waiting
    waiting --> ready: all features of the area done
    ready --> current: check → review pass → outline stamp
    current --> stale: a child spec.md or outline item changed
    stale --> current: rewrite → review → stamp
```

`stamp` is a hash of what the overview summarises (names and summaries of the area and its groups, and the spec.md of the features under it). The system overview becomes `ready` once every area overview is `current`, and is judged the same way by a hash of the area overviews' text.

## survey/features.yaml (feature catalog — the single authority on features)

```yaml
features:
  - id: F-012               # never change or reuse
    title: Cancel order
    slug: order-cancel      # alphanumeric; folder name features/F-012-order-cancel/
    outline: A-02-02        # group in the outline (required if there is an outline; checked by `outline check`)
    category: Orders        # used only without an outline (with one, it is the name of the area)
    priority: P1            # P0–P3 (used to order ready)
    summary: A user cancels a confirmed order
    found_in: [user-manual, code]
    evidence: [ev:src:SRC-002#cancel, ev:code:src/orders/cancel.py#L5-L14]
    depends_on: [F-010]
    modules: [M-003]        # related modules (module designs)
    units: [U-5e205693]     # entry units the feature handles (optional if an ev:code in evidence includes the unit's line)
    basis: both             # both (documents and code agree) | docs-only (documents only: perhaps not implemented or discontinued) | code-only (code only: hidden, or missing from the documents)
    out_of_scope: false     # true: not scaffolded (exclude with this instead of deleting)
    note: ""                # reason for out_of_scope, etc.
```

sg-catalog-integrator sets `basis` and records a DW for `docs-only` / `code-only` features, with the reason in `survey/merge-notes.md`. `doctor` / `feature scaffold` validate the value (it is optional).

## sources/code/inventory.json (inventory of code units)

Created by `npx spec-gen code inventory` (neither people nor agents edit it). `inventory.md` is the readable list.

```json
{
  "generated_at": "…",
  "roots": [{ "id": "SRC-001", "path": "/work/product-src" }],
  "counts": { "route": 120, "screen": 45, "job": 12, "table": 60 },
  "files": [{ "root": "SRC-001", "file": "src/orders/routes.js", "lang": "JavaScript", "lines": 80, "tokens": 900 }],
  "units": [{ "id": "U-5e205693", "kind": "route", "name": "GET /orders", "root": "SRC-001", "file": "src/orders/routes.js", "line": 2, "pattern": "js-router" }]
}
```

- `kind`: route / api / screen / job / consumer / cli / program (these are **entries**), table / entity (**data**)
- `id` is a hash of `kind|root|file|name`. The same unit has the same ID after a rescan
- **Terms**: a *source file* is one analysed file; a *unit* is something checked inside a file (a screen, route, job, table and so on; a file may hold several); a *module* is what one design document covers; a *feature* is what one spec covers
- `tokens` is estimated from the number of characters (about 4 characters per token for ASCII, about 1.5 for Japanese and similar; roughly ±30%). It indicates how large a module is (how much one subagent reads) and is not exact. `coverage` shows each module as a percentage of 150,000 tokens and marks those above 100% with ⚠
- `files` holds source files, excluding configuration and data formats (md / json / yaml / xml and so on). These are what is split into modules
- `drift apply` recreates it when the code changed. The first run also records the baseline `snapshot.json`

## sources/code/scope.yaml (excluded from coverage)

```yaml
exclude:
  - paths: ["**/test/**", "SRC-002:legacy/**"]   # glob (relative to the code root; "SRC-xxx:" selects a root)
    reason: Test code                             # required; without it the coverage gate fails
  - units: [U-1a2b3c4d]
    reason: Health check
  - kinds: [cli]
    paths: ["tools/**"]
    reason: Developer tools
```

| Entry | Excluded | Not excluded |
|---|---|---|
| `paths` only | Those files and every unit in them | — |
| `kinds` only | Units of that kind, anywhere | Files |
| `kinds` + `paths` | Units of that kind within the paths | Files, and units of other kinds within the paths |
| `units` | Those units | Files |

- Excluded files do not need a module (`--gate design`) and their changes are not drift. Excluded units do not need to appear in a design or map to a feature (`--gate catalog`), and do not count as new entries in drift
- An entry with `kinds` does not exclude files, so that code must still belong to a module. To exclude the files as well, add an entry without `kinds` (when `--gate design` fails and such an entry exists, it tells you so)

## sources/code/snapshot.json (baseline — the code as analysed)

Per-file hashes of the code. The first `npx spec-gen code inventory` records them, and after that only `drift apply` / `drift accept` update them.
`status` / `next` compare the current code with it (files with the same size and modification time are not hashed again) and suggest the drift stage of `/sg-plan` if there are differences.

```json
{
  "taken_at": "2026-12-01T10:00:00Z",
  "roots": {
    "SRC-003": {
      "orders/routes.js": { "size": 1234, "mtime": 1764583200000, "hash": "3f9a0c1d2e4b5a67" }
    }
  },
  "git": {
    "SRC-003": { "head": "9c1e2f…", "dirty": ["orders/new.js"] }
  }
}
```

`git` is recorded only when the code root is in a git working tree (HEAD at that time, and the files that differed from it, that is, were uncommitted).
The next drift takes the changed line ranges from `git diff -U0 <head>` and decides **per line**:

| Evidence | Decision |
|---|---|
| `ev:code:f#La-Lb` where changed lines overlap a–b (including lines added inside the range) | Affected (reopened) |
| Same, with no overlap, but lines added or removed above moved it | The CLI renumbers the lines (evidence in plan.md, spec.md, design.md, features.yaml) |
| Evidence without a line range (a whole file); added or deleted files | Affected |
| No git, HEAD no longer exists (rebase, etc.), or the file was uncommitted at the baseline | Per file (affected if it cites the file) |
| Items in progress (drafting / reviewing / revising) | Always per file, and lines are not renumbered (a writer is editing) |

Module designs are still reopened when they contain a changed file, even with per-line comparison, because they describe structure. Only the renumbering applies to them.

- The files covered are the same as for `code scan` / `code inventory` (all files except the default exclusions such as `node_modules`, and dot directories). Changes to files excluded in scope.yaml do not count
- Code roots that are not on this machine (no `source locate`) are not compared

## sources/docs-snapshot.json (baseline of documents — as read)

Per-file hashes for each document (website / public-doc / design-doc / supplement). Recorded when sg-source-reader finishes reading and runs `source set <ID> --status digested`
(a document moved straight to `confirmed` is recorded only if it was not already). After that, `drift apply` / `drift accept` and a new `digested` after re-reading update it.

```json
{ "sources": { "SRC-002": { "at": "2026-12-01T10:00:00Z", "files": { "": { "size": 52011, "mtime": 1764583200000, "hash": "a1b2c3d4e5f60718" } } } } }
```

- A document that is a file has one entry with the key `""`; a folder has one per relative path (excluding dot directories)
- Websites are compared by their `source fetch` snapshot (`sources/converted/<ID>/`), so updates become visible when you fetch again. Sites never fetched (read with WebFetch) are not covered
- The product brief (product-brief) is written by spec-gen and is not covered. Code is in `snapshot.json`
- `status` / `next` compare documents that have been read (digested / confirmed) with this baseline (files with the same size and modification time are not hashed again). Documents not on this machine are not judged

## drift.md in design/M-xxx and features/F-xxx (list of changes)

`drift apply` writes this in the folders of modules and features related to changed files or documents. The code section is a table of the kind of change, the file and the changed lines (with the previous line numbers), or "whole file" where a per-line decision is impossible; the documents section gives the ID, kind and title of changed documents. With `--only`, it is written only for what you chose. The writer receives it and updates just the relevant parts.
When the item becomes `done`, the CLI deletes it. It is also written for items in progress or not started, but their state does not change.

| Target | What `drift apply` does |
|---|---|
| Module (containing a changed file) | `done` → `revising` (iteration counts from 0 again) |
| New code file that belongs to no module | `design.modules` / `design.modules_approved` in the state become `pending` |
| New entry units, or the loss of a unit listed in `units` in features.yaml | `survey.coverage_review` / `survey.catalog_approved` become `pending` |
| Feature (its `ev:code:` evidence in plan.md / spec.md changed; per line with git) | `done` → `revising` (from iteration 0), `approved` → `planned` (approve again) |
| Document whose content changed | Registry status returns to `registered`, and `init.documents` becomes `pending` (even if skipped). Re-read in `/sg-init` |
| Feature (a document cited with `ev:src:SRC-xxx` in plan.md / spec.md changed) | `done` → `revising` (from iteration 0), `approved` → `planned` (approve again) |
| Area or group of the outline (a document cited with `ev:src:SRC-xxx` in `evidence` changed) | `outline.hypothesis` / `outline.skeleton_approved` become `pending`, and `outline/drift.md` is written |
| A catalog exists and a document changed | `survey.coverage_review` / `survey.catalog_approved` become `pending` |

`drift apply --only M-001,F-012,SRC-003,outline,catalog` reopens only the modules, features and documents named, and the steps given by keyword (`modules` = the 2 design steps, `outline` = the 2 outline steps, `catalog` = the 2 survey steps).
What you did not choose is treated as needing no review, and the baseline advances past it too (for documents not chosen, the current content becomes the baseline). An ID that is not affected, or a keyword with nothing to reopen, is an error and changes nothing.

## survey/drift.md (why the catalog needs review)

Written when `drift apply` returns coverage_review of survey to `pending`. It has sections on entry points added and removed in the code and on documents whose content changed.
The survey stage of /sg-plan uses it to do only the assignment of entries (`coverage --gate catalog`) and a docs-to-catalog review of the changed documents.
The CLI deletes it on `state set survey.catalog_approved done`.

## design/modules.yaml (list of modules)

Created by sg-code-mapper (partition) and approved by a person. `npx spec-gen coverage --gate design` verifies that every source file and unit belongs to
**exactly one** module (nothing unassigned, no overlap).

```yaml
modules:
  - id: M-001               # never change or reuse
    title: Order management
    slug: order
    summary: Creating, changing and cancelling orders, and managing their state
    paths: ["src/order/**", "SRC-002:batch/order*.cbl"]
    depends_on: [M-002]     # for information (does not constrain the order of writing)
    outline: [A-02-01, A-02-02]  # groups it mainly supports (omit for shared infrastructure)
```

## design/M-xxx-slug/packet.md and design.md (module design)

- `packet.md`: the state (the frontmatter is the same as a feature's plan.md; `approved` from `design scaffold`) and
  **the list of units and files this module covers** (`<!-- sg:units:start -->` to `<!-- sg:units:end -->`, regenerated by `design scaffold --refresh`)
- `design.md`: template `module-design`. The rules for section markers, confidence labels and evidence are the same as for functional specs.
  In addition, `npx spec-gen check M-xxx` verifies that **every** unit in packet.md appears in the text
  (an `ev:code:` range containing its line, the unit ID, or its name in backticks such as `` `GET /orders` ``)
- Reviews, state transitions and the conditions for `done` are the same as for features (`spec-gen design status / claim / ready`, `review summary M-xxx`)
- It has two kinds of reader: people (prose and diagrams; section 6, the main processing flows, requires a diagram) and AI agents (tables). Keep the table columns as they are in the template,
  with one item per row, and put IDs (`U-`, `M-`, `F-`, `A-xx-yy`) in their own column

### design/M-xxx-slug/design.json and design/index.json (module designs as data)

`npx spec-gen design export` (also run by `site sync`) reads the tables in design.md and writes these files. No LLM is involved.
The keys of `row` are the column names of the template:

```json
{
  "module": "M-003", "title": "Order management", "status": "done", "outline": ["A-02-01"],
  "summary": "Creates, changes and cancels orders, and manages their state.",
  "entries": [
    { "row": { "Unit": "U-5e205693", "Kind": "route", "Entry point": "`POST /orders/:id/cancel`", "What it does": "Cancels an order", "Group": "A-02-02", "Confidence, evidence": "[Confirmed] `ev:code:src/orders/routes.js#L40-L52`" },
      "label": "confirmed", "refs": ["ev:code:src/orders/routes.js#L40-L52"], "units": ["U-5e205693"], "outline": ["A-02-02"], "modules": [], "features": [], "dw": [] }
  ],
  "interfaces": [], "data": [], "dependencies": [], "structure": [], "crosscutting": [], "feature_hints": []
}
```

`design/index.json` summarises all modules (`modules`: ID, name, state, summary, groups, dependencies, related features, counts) and
indexes unit → module (`units`), data → the modules that handle it (`tables`) and dependencies between modules (`dependencies`).
The site publishes it as `sg-data/design-index.json` and shows a dependency diagram on the list of module designs.

## survey/catalog-parts/ and survey/merge-candidates.md (split merge)

Created only when `npx spec-gen catalog plan` decides to split.

| File | Written by | Contents |
|---|---|---|
| `catalog-parts/<shard>.input.md` | `catalog plan` | The shard's extract files and modules, and the document rows assigned by `ev:src` anchor |
| `catalog-parts/<shard>.yaml` | sg-catalog-integrator (shard) | Features in the features.yaml format **without `id`** |
| `catalog-parts/<shard>-notes.md` | sg-catalog-integrator (shard) | Reasons for merging, variations in terms (collected in merge-notes.md at the end) |
| `features.yaml` | `catalog merge` | IDs assigned from F-001 in shard order. The origin stays in `part:` (removed in the final merge) |
| `merge-candidates.md` | `catalog merge` | Possible duplicates (same entry unit, same document anchor, same name) and document rows that no feature cites |

`catalog merge` cannot run after features are scaffolded (a catalog with fixed IDs is corrected incrementally).

## survey/coverage/code-units.{md,json} (coverage report)

Created by `npx spec-gen coverage`. It also appears in the site's appendix on code coverage.

| Gate | Condition |
|---|---|
| `--gate design` | 0 files and units unassigned, 0 files in more than one module, 0 missing reasons in scope.yaml |
| `--gate catalog` | Share of entry units mapped to a feature ≥ `coverage.min_entry_coverage` (default 100%) |

A unit is mapped to a feature if `evidence` / `units` in features.yaml, or an `ev:code:` in plan.md or spec.md, points to it.

## features/F-xxx-slug/plan.md (work packet and state)

The CLI manages the frontmatter (`feature scaffold` / `feature status`). sg-planner writes the body.

```yaml
---
feature: F-012
title: Cancel order
status: reviewing          # identified planned approved drafting reviewing revising done needs-info blocked deferred
priority: P1
iteration: 2               # +1 on each entry to reviewing. Counts from 0 again when returning from done / blocked / needs-info (drift, re-review, decision)
max_iterations: 3          # beyond this it cannot go to revising and becomes blocked
depends_on: [F-010]
reviewers: [evidence, completeness, consistency]   # set by scaffold from the priority (P2/P3: evidence, completeness). In a cycle reopened by drift, drift_reviewers wins
review_base: 3f1c9a…       # hash of spec.md on entering reviewing. If it changed, review summary is stale
history:
  - { at: …, from: planned, to: approved, note: approved by human }
  - { at: …, from: approved, to: drafting, note: claimed, by: run-1 }   # feature claim
  - { at: …, from: done, to: revising, note: drift since 2026-12-01T10:00:00Z }   # drift apply
---
```

- It can become `done` only when `review summary` is approved (use `--force` to pass it by human judgement).
- A feature whose last history entry is within `build.lease_minutes` has `active: true` in `feature ready --for resume` (another session may be working on it).
  A feature just reopened (`done` → `revising` by a decision, drift or a re-review) is not active: nobody is on it yet. `feature claim F-xxx` takes such a feature, or one whose lease ran out, keeps its status and writes `claimed_at`, which makes it active for other sessions.

## features/F-xxx-slug/plan-review.md (plan review)

`check --plan` also reports the estimated tokens of the code to read (`read_tokens`) and suggests splitting above `plan.max_read_files` / `plan.max_read_tokens`.
sg-plan-reviewer writes the review. `npx spec-gen review plans` tallies the reviews into a table for approval, and `--approve-clean` approves only plans with a clean mechanical check, a reading amount within budget and `verdict: pass` (or small plans that need no review). This is used by the default `plan.approval: auto` and by unattended runs.

```yaml
---
feature: F-012
reviewer: plan
verdict: concerns       # pass | concerns
findings: { critical: 0, major: 1, minor: 2 }
questions: 1
---
```

The mechanical check `npx spec-gen check F-012 --plan` verifies that every `ev:` reference in plan.md exists, that section 3 (code to read) is not empty,
and that the number of files is within `plan.max_read_files`, and writes the result to `plan-check.json`.
Sections are found by number (`## 2.` entry points, `## 3.` code to read), so keep the numbers if you change the plan template.
The table for human approval, `npx spec-gen review plans --sheet`, also finds `## 1.` (scope), `## 6.` (issues and risks) and `## 8.` (questions for people) by number,
and adds the finding column of the critical / major rows in plan-review.md.

## features/F-xxx-slug/evidence-bundle.md (excerpts of evidence, generated)

`npx spec-gen check <ID> --bundle` writes an excerpt of what is cited, with line numbers, for every Confirmed and Inferred claim in a spec (design documents and pages too).
sg-reviewer-evidence reads this and opens the original file only when an excerpt is cut off or the surrounding code is needed.

| Citation | Excerpt |
|---|---|
| `ev:code:path#L10-L20` | That line range (cut after 60 lines, with the remaining range shown). Without a range, a note that the whole file is cited |
| `ev:src:SRC-xxx#anchor` | From the anchored heading in the digest to the next heading (up to 15 lines) |
| `ev:decision:DEC-xxx` | That decision in decisions.md (up to 15 lines) |
| `ev:run:...` | No excerpt |

`spec_sha` in the frontmatter is the hash of spec.md at the time of generation. Recreate the bundle when spec.md changes (step 2 of the pipeline does so every time).
It is in `.gitignore` (added by install).

## features/F-xxx-slug/spec.md (functional spec)

Written with the **section markers** of the template (`feature-spec@2`) left in place. The primary readers know the business but not the code; developers come second.
Section 1 (summary) gives the feature's place in the outline (area > group, copied from plan.md), and the diagram in section 3 (processing flow) lets readers grasp the whole.

```markdown
<!-- sg:section id="rules" required claims -->
## 6. Processing and business rules

1. [Confirmed] A shipped order cannot be cancelled `ev:code:src/orders/cancel.py#L9-L10`
2. [Inferred] Stock returns when an order is cancelled (inferred from the name) `ev:code:src/stock/restore.py#L3`
3. [Unknown] How refunds are handled after cancellation DW-004
```

Marker attributes:

| Attribute | Meaning | What check looks at |
|---|---|---|
| `id="..."` | Section ID (lowercase letters and hyphens) | Every required section of the template is present |
| `required` | Must not be empty | There is content other than headings, table headers and guidance left from the template, `(TODO: ...)` |
| `claims` | A section of claims | Each top-level list item and table row has a confidence label; `[Confirmed]` has code evidence; `[Unknown]` has a DW |
| `diagram` | A section with a diagram | At least one Mermaid diagram (` ```mermaid `). With `required`, always; otherwise only when there is content other than `N/A (reason)` |

In every table, each row must have as many cells as the header (leave a cell empty rather than out; write a bar inside a cell as `\|`). `check` also verifies this in module designs, pages and overviews.

Sections that need a diagram in the default templates:

| Document | Diagram required | Diagram if there is content |
|---|---|---|
| Functional spec (feature-spec) | 3. Processing flow | 8. State changes, 10. Screens and operation flow |
| Module design (module-design) | 6. Main processing flows | — |
| Area overview (area-overview) | 2. Structure of features, 3. Business flow | 5. Shared data and state |
| System overview (system-overview) | 2. Overall structure, 3. Users and main business flows | 5. Relations with external systems |

A diagram is not a claim (it gets no confidence label). Steps and states shown in a diagram are also written as labelled claims somewhere in the same document.

## Evidence refs

| Notation | Meaning | What check verifies |
|---|---|---|
| `` `ev:code:src/a.py#L10-L20` `` | Code (relative to a registered code root) | The file exists and the range is within it |
| `` `ev:code:SRC-004/src/a.py#L10` `` | Code, naming the code root | Same |
| `` `ev:src:SRC-002#cancel` `` | Document (an anchor in its digest) | The source ID exists (warns if the anchor is not in the digest) |
| `` `ev:decision:DEC-003` `` | A human decision | It exists in decisions.md |
| `` `ev:run:trace-123` `` | Runtime observation (log, trace, test) | Notation only |
| `` `ev:run:shot:initial.png` `` | Screen capture in a page spec (a file in that page's `shots/`) | The file exists (only in `check P-xxx`) |
| `DW-004` | Open item | It exists in deferred.yaml |

With `site.code_base_url` set, `ev:code:` becomes a link to the code lines on GitHub or similar on the site.

## survey/pages.yaml (list of pages — screens and external interfaces)

Created by `sg-page-mapper` and approved by a person (`survey.pages_approved`). For an example of the format, see `npx spec-gen template path pages.yaml`.
**A page (P-xxx) is one level above features (F-xxx)**: one main screen in a product with screens, or one set of external APIs / commands in a product without.
On the spec site, pages are the entry point leading to the functional specs.

```mermaid
flowchart LR
    P["Page P-001<br/>screenshot, components, transitions"] --> F1["Feature F-001"]
    P --> F2["Feature F-002"]
    A["Page P-002 (api / command)<br/>external interface spec"] --> F3["Feature F-003"]
```

| Key | Meaning |
|---|---|
| `surface` | `screen` / `api` / `command`. A product without screens uses api / command pages as its entry point |
| `route` | URL path of a screen, base path of an API, or command name |
| `features` | Features used from this page (IDs in features.yaml). **Every feature appears on some page** |
| `units` / `evidence` | Code units (U-xxxx) and evidence the page covers. Evidence of its features also counts. Every entry unit belongs to some page (or is excluded with a reason in scope.yaml) |
| `capture` | How to capture it (`name` / `url` / `actions` (click, fill, select, press, goto, wait, wait_for) / `wait_for` / `full_page`). If omitted, opens `route` and takes one image |
| `doc_images` | Images of this screen in the documents (paths relative to the workspace), compared with the live screen |
| `external_spec` | api / command only. `SRC-xxx` = based on that document; `code` = an external specification drafted from the code (confirmed by a person at approval) |

- If there is an external specification (OpenAPI, API design document, command reference), the page is based on it. Otherwise what was confirmed in the code is written in the external interface section of `page.md` and shown to you at approval
- `npx spec-gen page check` verifies that IDs and references exist, every feature is on a page, every entry unit belongs to a page, and screen pages have captures (`capture.require_screenshots`)

## pages/P-xxx-slug/ (page spec)

```
pages/P-001-order-list/
├── page.md          # page spec (template page-spec; checked with `check P-001`)
├── shots/           # screen captures (created by page capture; images placed by hand also work)
├── shots.json       # record of captures (URL, viewport, time, hash)
├── compare.json     # matches between document images and live screens (page compare; similarity is a rough guide)
└── compare.md       # sg-page-reviewer's report on the differences
```

- The required sections of `page.md` depend on the surface. Screens: screenshot, screen components, operations and transitions. api / command: external interface specification. Both: summary, and the features used from this page
- Claims about components and so on are checked for confidence labels and evidence as in functional specs. What can only be confirmed from an image can cite `` `ev:run:shot:<file>` ``
- Images in `![description](shots/initial.png)` and `ev:run:shot:` are checked for existence

## survey/deferred.yaml (open items)

```yaml
items:
  - id: DW-004
    type: conflict          # question | gap | conflict | todo | structure (an area or group of the outline does not fit)
    title: "Cancellation window: manual 48h / code 24h"
    status: open            # open | resolved
    features: [F-012]
    source: ev:src:SRC-002#cancel
    raised_by: sg-spec-writer
    raised_at: …
    resolution: The 24h in the code is correct. Revise the manual   # when resolved
    decision: DEC-003
```

## features/F-xxx/reviews/&lt;reviewer&gt;-it&lt;N&gt;.md (reviews)

```yaml
---
feature: F-012
reviewer: evidence          # evidence | completeness | consistency
iteration: 2
verdict: fail               # fail if there is at least one critical or major finding
findings: { critical: 0, major: 1, minor: 3 }
---
```

`npx spec-gen review summary F-012` tallies the latest iteration and returns `approved | changes-requested | incomplete | stale`
(`stale` = spec.md was rewritten after the review began; the feature cannot become done on that review).
When a new cycle begins (a transition that resets iteration to 0), the previous cycle's review files move to `reviews/cycle-<k>/` and are no longer counted.

## outputs/templates/root-structure.yaml (structure of the site)

```yaml
title: "Foo functional specification"
sections:
  - label: Product overview
    pages:
      - { slug: overview/product, title: Product brief, from: sources/product-brief.md }
  - label: Functional specs
    generate: features      # expands the spec.md of done features (drafts too with --include-drafts)
    group_by: outline       # area → group → feature, with an overview page per area (structure diagram and list until written). Category without an outline
  - label: Appendix
    pages:
      - { slug: appendix/deferred, title: Open items, generate: deferred }
```

`site sync` generates the Starlight pages and `docs-site/sg-site.json` (title, base, sidebar, and the theme's `fonts` / `diagrams`) from this file.
Generated pages are recorded in `.sg-generated.json`, and the next sync replaces only those (pages you added by hand stay).
`docs-site/.sg-files.json` records the hash of each spec-gen file of the site (`astro.config.mjs`, `package.json`, themes …) as spec-gen last wrote it; `site update` uses it to tell your edits from spec-gen's.

## sessions/loop.jsonl (record of unattended runs)

`spec-gen loop` appends one line per session.

```json
{"at":"…","run":3,"prompt":"/sg-run 3 --headless","exit":0,"seconds":1260,"cost_usd":1.84,"session_id":"…","changes":["F-012 reviewing#1→done#1"],"result":"…"}
```

`changes` lists how each feature's state#iteration changed. If it is empty, the loop stops there. Failed runs also keep the end of `stderr`.

## .spec-gen/manifest.json (record of installed files)

Written by `npx spec-gen install`. Neither people nor agents edit it.

```json
{ "version": "0.9.0", "installed": "…", "files": { ".claude/skills/sg-plan/SKILL.md": "<sha256>", ".spec-gen/pipeline.md": "<sha256>" } }
```

On reinstall, the hash at installation, the current hash and the hash of the new version are compared for each file.

| Situation | Action |
|---|---|
| You did not change it | Overwritten with the new version |
| You changed it | Not overwritten; the new version is placed as `<file>.sg-new` |
| Not in the new version (a merged skill, for example), and you did not change it | Deleted (with folders left empty) |
| Not in the new version, but you changed it | Kept, and reported every time so you can decide whether to delete it |
