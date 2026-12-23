# Roadmap

**English** | [日本語](../ja/roadmap.md)

## v0.1

- [x] Installer (skills, agents, templates, rules, workspace; protects your changes on update, removes skills no longer needed, migrates old state.yaml files)
- [x] CLI: status / next / paths / state / log / source (add, set, list, show, locate, fetch) / code scan, inventory / design / coverage / drift / loop / feature / defer / decision / check / review / template / site / doctor
- [x] Five skills (init / plan / run / publish / help). People only go round the cycle init → plan → run → publish → plan, and `stage` in `next --json` decides where to start
      (site and template setup are steps of init; drift, module designs and the feature catalog are stages of plan; plans, generation and decisions per feature are modes of run)
- [x] 13 subagents (document reader, code map, module split, module design writer, feature extraction, merge, coverage review, planning, plan review, writer, three reviewers)
- [x] Inventory of code units and coverage gates (`coverage --gate design|catalog`, `check M-xxx`). In scope.yaml, entries with `kinds` exclude only units, and entries with only `paths` exclude whole files
- [x] **Drift detection**: compares the baseline (a hash per file) with the current code and reopens only the affected modules, features and steps (`spec-gen drift [apply|accept]`, the drift stage of /sg-plan).
      Partial apply reopens only what a person chose (`drift apply --only M-001,F-012,catalog`). With git the comparison is per line, and evidence that only moved is renumbered.
      Documents (files, folders, website snapshots) are also compared with their content as read, reopening only the re-reading, the features that cite them with `ev:src:` and the catalog
- [x] Website snapshots (`source fetch`) and machine-specific source locations (`source locate`)
- [x] Templates for functional specs and module designs (section markers, confidence labels, evidence references)
- [x] Astro + Starlight site, GitHub Pages workflow, three themes
- [x] **Headless runner**: `spec-gen loop` keeps starting `claude -p "/sg-run N --headless"` in new sessions. It continues while there are features to generate and
      stops when something must come first (init, drift, design, survey), nothing is left to generate, a limit is reached (runs, time, cost), a run times out, or there is no progress. Recorded in `sessions/loop.jsonl`
- [x] Tests (e2e, parallel locks, choosing the stage, drift, loop)

## v0.6 (analysis from an outline)

- [x] **Outline stage**: drafts and approves the areas and groups of the functional spec from the documents first (G1c), then adjusts the outline while placing features in groups in the catalog.
      `spec-gen outline check / summary / diff / approve` show placement and the difference from the approved outline mechanically. A structure reviewer joins the coverage review
- [x] **Roll-up**: an overview for each area once its features are complete, and finally a system overview (`/sg-run --overview`, `outline packet / check / stamp / status`).
      Disagreements with children go back to an outline review as a DW (structure)
- [x] **Required diagrams**: `check` verifies the `diagram` attribute of templates. Functional spec v2 (processing flow, state changes), overviews, processing flows in module designs
- [x] **Module designs as data**: `design export` writes fixed-column tables to design.json / design/index.json, and the site publishes the JSON
- [x] The site shows functional specs as area → group → feature, with area pages (overviews) and each feature's place in the outline

## v0.7 (distribution and English documentation)

- [x] Distribution through APM (Agent Package Manager): `apm install mike-sugimoto/spec-gen --target claude` adds the entry-point skill `/sg-setup`
- [x] English README and documentation (`README.md`, `docs/en/`; Japanese moved to `README.ja.md`, `docs/ja/`)

## v0.8 (built-in English)

- [x] **Built-in English**: templates, confidence labels, section names in the instructions, workspace and site files, CLI tables and messages follow `document_language` / `communication_language`.
      Existing Japanese-labelled specs stay valid
- [x] v0.8.1: overview packets list every open DW the specs cite, reopened features can be built at once, `check` verifies the number of cells in table rows
- [x] v0.9.0: `notes` theme (clear-blue tech style, dark by default, draw.io-style diagrams) as the default, no previous / next links, `site update` (also run by `install`) brings existing sites to the new version

## Candidates for the next versions

- [ ] **Detailed specifications** (how): templates and pipeline for sequence diagrams, class responsibilities, CRUD tables, state transitions
- [ ] **Generated cross-cutting documents**: lists of screens, APIs and batches, and a table CRUD matrix (aggregated from features.yaml and the specs)
- [ ] Extensions to `spec-gen check`: whether a quoted phrase exists on the evidence line (`ev:code:...#L10 "CANCEL_WINDOW"`), a minimum number of claims per section
- [ ] A document conversion command, `spec-gen source convert` (markitdown / pandoc / splitting PDFs by chapter)
- [ ] Distribution as a Claude Code plugin (`/plugin install`), and output for other agents that support AGENTS.md

## Later candidates

- [ ] Characterization tests: an `ev:run:` workflow that runs an Inferred claim and raises it to Confirmed (isolated in a worktree)
- [ ] A golden set for evaluation: measure how well claims in regenerated specs match human-approved ones, to detect regressions when templates or prompts change
- [ ] Progress dashboard (HTML output of status, a progress page on the site)
- [ ] Multilingual site (Starlight locales)
