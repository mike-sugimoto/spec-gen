# Workflow — how sessions run

**English** | [日本語](../ja/workflow.md)

You type four commands (plus `/sg-help`) and go round the cycle below. Each command takes **one or more sessions**, and
one session handles one stage (one mode). At the end of a session the state is always in files, so `/clear` and the same command continue from there.
The CLI decides where to start from the state (`stage` in `npx spec-gen next --json`).

```mermaid
flowchart LR
    INIT["/sg-init<br/>sources, setup"] --> PLAN["/sg-plan<br/>drift → outline<br/>→ design → survey"]
    PLAN --> RUN["/sg-run<br/>plans, generation,<br/>overviews, decisions"]
    RUN --> PUB["/sg-publish<br/>publish"]
    PUB -->|next cycle| PLAN
```

Specs are **written top-down and verified bottom-up**. The outline (areas and groups) is drafted from the documents first, corrected while features are filled in from the code,
and completed functional specs are rolled up into area overviews and a system overview.

```mermaid
flowchart TB
    subgraph TD["Top-down (/sg-plan)"]
        direction TB
        SK["① Outline<br/>from documents and product brief<br/>areas → groups (approved)"] --> MD["② Module designs<br/>read all the code by module<br/>modules ↔ groups"]
        MD --> CT["③ Feature catalog<br/>place features in groups<br/>adjust the outline (approve the diff)"]
    end
    subgraph BU["Bottom-up (/sg-run)"]
        direction TB
        FS["④ Functional specs<br/>with diagrams, within a group"] --> AO["⑤ Area overviews<br/>only from the child specs"]
        AO --> SO["⑥ System overview"]
    end
    CT --> FS
    FS -.->|"outline does not fit<br/>DW (structure)"| CT
    AO -.->|"disagrees with its children<br/>DW (structure)"| CT
```

`/clear` after each stage, wave or decision, then type the same command to continue.

Within a session, work proceeds as follows (Main = main session, workspace = `sg-workspace/`).
`status` / `next --json` are loaded automatically when a skill starts. Subagents are told their task, input and output location, run in parallel,
write results to files and return a summary of at most 15 lines to the main session.

```mermaid
sequenceDiagram
    actor H as Human
    participant M as Main
    participant A as Subagents
    participant CLI as CLI
    participant WS as workspace

    H->>M: /sg-xxx
    M->>CLI: status / next --json
    CLI-->>M: where we are, next step
    loop for each step
        M->>H: questions, confirmation
        H-->>M: answers, location of documents
        M->>CLI: state set in-progress
        M->>A: launch in parallel
        A->>WS: write results
        A->>CLI: defer add, etc.
        A-->>M: short summary
        M->>H: confirm understanding (HIL)
        M->>CLI: state set done
    end
    M->>CLI: log "handover"
    M->>H: /clear → next command
```

## 0. Installation

```bash
npm install -D github:mike-sugimoto/spec-gen#v0.9.0 && npx spec-gen install
# when developing spec-gen: npm install -D /path/to/spec-gen && npx spec-gen install
```

`install` ends with the same environment check as `doctor` (local dependency, Node, converters, source locations) and marks problems with ✖. To repeat only the check, run `npx spec-gen doctor` (it changes nothing).

`install` also sets Claude Code permissions, so that parallel subagents do not stop at permission prompts.

| Permission | Written to | When it is added |
|---|---|---|
| `Bash(npx spec-gen *)`, `Edit(/sg-workspace/**)`, `Bash(markitdown *)`, `Bash(pandoc *)` | `.claude/settings.json` | `install` |
| `WebFetch(domain:<host>)` | `.claude/settings.json` | `source add --type website` |
| `Read(//<absolute path outside the repository>/**)` (for a folder, also `additionalDirectories` and a deny for `Edit`) | `.claude/settings.local.json` (not in git) | `source add` (code and documents outside the repository) |
| PreToolUse hook `spec-gen hook bash` (sends back, does not allow) | `.claude/settings.json` | `install` |

When an `sg-*` subagent writes a shell command that would stop at a prompt (loops, variables, `sed`, redirects to files and so on), the hook does not run it and explains an alternative. See [Permissions in customization.md](customization.md#permissions-fewer-prompts).

On another machine, running `npx spec-gen install` again recreates the permissions for sources already in the registry.
If the target code is in a different place on each machine, `npx spec-gen doctor` lists the sources it cannot find; register their location with `npx spec-gen source locate SRC-xxx <path>` (`sources/locations.local.yaml`, not in git).

The interactive install asks for the product name, the language of the conversation, the language of the specs, the workspace and site folder names, the permission level and the parallelism. `--yes` uses the defaults.

## 1. `/sg-init` — sources and setup

| Step | What you do | What spec-gen does | Deliverable |
|---|---|---|---|
| product | Answer questions about the product | Writes a product brief and confirms it with you | `sources/product-brief.md` |
| documents | Hand over URLs and files in the order public documents → design documents → supplements (`inbox/<category>/`). Say if there are none or they are old | Registers them → (saves websites with `source fetch`) → launches sg-source-reader in parallel → confirms the summary per category | `sources/{public-docs,design-docs,supplements}/SRC-xxx.md`, `sources/converted/SRC-xxx/` |
| code | Say where the source is and what to exclude | `code scan` (language-agnostic) → sg-code-mapper (map) | `sources/code/SRC-xxx-scan.md`, `sources/code-map.md` |
| site | Decide the URL and base, links to code and who can see the site. Run `npm install` | Confirms GitHub Pages + Astro/Starlight → `site init` | `.spec-gen/custom/config.yaml`, `docs-site/`, `.github/workflows/deploy-docs.yml` |
| templates | Hand over an in-house template if you have one. Decide required sections and any change to the structure | Sets up the functional spec template (Office documents are converted and given `sg:section` markers) and the site structure. Nothing is written if you keep the defaults | (only if changed) `outputs/templates/feature-spec.md`, `outputs/templates/root-structure.yaml` |

The product to code steps produce the confirmed set of sources (everything in the registry that a person has confirmed); site and templates decide the shape of the site and the specs. With many documents you can stop partway through (each source's status in the registry records what has been read, so `/sg-init` continues from there).

spec-gen does not fetch wikis and issue trackers that need a login (Confluence, Jira and so on). Export the pages or tickets to Markdown with a tool of your own (narrowed by space, epic or query) and register the folder as a document. To update, export to the same folder again and the drift stage of the next `/sg-plan` suggests re-reading. Record how it was exported (tool, scope, date) with `source add --note`.

## 2. `/sg-plan` — planning (reflect changes → outline → module designs → feature catalog)

`/sg-plan` covers all planning stages (reflecting changes in code and documents, the outline, module designs, the feature catalog) in one command. Plans for individual features are made by `/sg-run` (3.0). The CLI decides where to start (`stage` in `npx spec-gen next --json`),
so you just type `/clear` → `/sg-plan` for each stage. Each stage has its own procedure file (`.claude/skills/sg-plan/stages/{drift,outline,design,survey}.md`), and
the main session reads only the file for the chosen stage. One session handles one stage.

Before starting, `/sg-plan` shows a table of the remaining work and where to continue (◀), from `npx spec-gen status --plan`.
It asks for your agreement before entering a new stage or step. When you name the destination (`/sg-plan design run`), or when continuing a step begun in an earlier session (`resume: true` in `next --json`: a step is in-progress, or a wave of module designs has started), it shows the table and carries on.

| Stage | Remaining work | Next |
|---|---|---|
| Outline | Approve the outline | ◀ Approve the outline |
| Module designs | Inventory → module split → approve the split → write the designs | |
| Feature catalog | Extract features → merge → coverage review → approve the catalog → organise pages → approve pages | |

If only the page layer (organising and approving pages) remains after catalog approval, it gets the ◀ as work that can run alongside `/sg-run`.
If the outline becomes doubtful after catalog approval (structure DWs, changes since approval, `outline check` errors), the outline row shows "outline review" and gets the ◀ before the page layer (2.1).

```mermaid
flowchart LR
    S["/sg-plan"] --> N{"next --json<br/>stage"}
    N -->|drift| DR["2.0 drift<br/>reflect changes in code and documents"]
    DR -.from the reopened stage.-> N
    N -->|outline| O["2.1 outline"]
    N -->|design| D["2.2 design<br/>module designs"]
    N -->|survey| V["2.3 survey<br/>feature catalog"]
    N -->|build / publish| X["points to /sg-run or /sg-publish"]
```

You can also name a stage: `/sg-plan drift`, `/sg-plan outline [step]`, `/sg-plan design [step | run N]`, `/sg-plan survey [step]` (`F-xxx` and `--approve` have moved to `/sg-run`).

### 2.0 drift stage — reflecting changes in code and documents (from the second cycle)

The `code inventory` in the first design stage records per-file hashes of the analysed code (the baseline). For documents, the content is recorded when sg-source-reader finishes reading (`digested`).
From then on, `/sg-plan` (`next`) compares the current code and documents with the baseline and enters this stage first if anything changed. Changes to a website become visible when you fetch it again with `source fetch`.

| Step | What you do | What spec-gen does |
|---|---|---|
| Review | Look at what is affected and decide: reopen everything (apply), only part (apply --only), or nothing (accept) | `drift`: added, deleted and changed files; the unit of comparison (per line with git); affected modules and features; evidence that only moved; new and removed entry points; changed documents and the features that cite them; whether the catalog needs updating |
| Reflect | — | `drift apply [--only <IDs, modules, outline, catalog>]` reopens only what is affected (or what you chose), renumbers evidence that only moved, writes `drift.md` and advances the baseline. Modules and features go to revising; approved plans to planned; changed documents to registered with init.documents pending; if a document the outline cites changed, the outline's hypothesis and skeleton_approved become pending; design / survey steps become pending |

**A small drift continues in the same session.** From the amount of reopened work, `drift apply` decides whether the rest can be finished in this session (`followup.inline`).
If at most `drift.inline_max_documents` (default 5) documents need re-reading, the modules to update fit in one wave (`build.parallel`), and neither the outline nor the module split needs review,
then after your agreement the same session re-reads the documents → updates the module designs → lightly updates the catalog (in the order given by `next`) and hands over with `/clear` → `/sg-run` (procedure: `sg-plan/stages/drift-followup.md`).
Beyond that (or with `drift.inline: false`), work is split by stage as follows.

After reopening, `/clear` → `/sg-plan` continues as usual from the reopened stage. If documents must be re-read, you are pointed to `/sg-init` first, which reads only the changed documents and confirms what changed. For the outline, hypotheses are rebuilt only for the viewpoints of changed documents and a person approves again; the module split is reviewed only for unassigned files; the catalog only for new entry points and changed documents; plans are approved again.

**The outline follows changes in documents too.** Areas and groups keep the documents they are based on in `evidence` (`ev:src:SRC-xxx`). When such a document changes,
`drift` lists the items concerned (`outline`), and `drift apply` sets `outline.hypothesis` and `outline.skeleton_approved` to pending and writes `outline/drift.md` (the changed documents and items).
Work then proceeds: re-read the document → rebuild hypotheses for its viewpoints → sg-outline-architect corrects the outline → a person approves the difference (G1c) → update the catalog. The catalog is never changed on top of an unconfirmed outline.
Reviewing the outline needs human judgement, so even a small drift does not continue in this session (`followup.inline: false`).

```mermaid
flowchart LR
    DC["A document changes<br/>SRC-xxx"] --> RD["/sg-init<br/>re-read"]
    RD --> HY["outline hypothesis<br/>only viewpoints of that document"]
    HY --> AP{{"skeleton_approved<br/>human approves the diff (G1c)<br/>outline approve --skeleton"}}
    AP --> CR["survey coverage_review<br/>docs-to-catalog, structure"]
    CR --> CA{{"catalog_approved (G2)"}}
```

For specs returned to revising, `/sg-run` gives the writer `drift.md` and updates them. In an older workspace without a baseline, choose `drift accept` (take the current code as the reference) or `drift apply --all` (survey everything again).

### 2.1 outline stage — areas and groups

Before reading the code, spec-gen builds the **table of contents of the functional spec** from the documents and the product brief. An area (A-01) is a chapter of the published site; a group (A-01-01) is
a section holding roughly 2–12 features. They are cut by how the business sees the system, not by the code structure (that is what modules are for).

```mermaid
flowchart LR
    DOC[("Document digests<br/>product brief")] --> H["hypothesis<br/>feature hypotheses by viewpoint<br/>sg-feature-extractor (parallel)"]
    H --> S["skeleton<br/>areas → groups<br/>sg-outline-architect"]
    CM[("code-map<br/>(top-level structure only)")] -.compare.-> S
    S --> C{"outline check"}
    C -->|NG| S
    C -->|OK| AP{{"skeleton_approved<br/>human approval (G1c)<br/>outline approve"}}
```

| Step | What happens | Deliverable |
|---|---|---|
| hypothesis | **Form feature hypotheses from the documents** (only the functional-spec / user-manual / ui / external-api viewpoints; the code is not read). `skipped` if there are no documents. After drift, only the viewpoints of changed documents run again | `survey/extracts/<lens>.md` |
| skeleton | sg-outline-architect builds areas and groups from the hypotheses and the product brief (each with a summary, what it includes and excludes, origin and evidence), until `outline check` passes | `outline/outline.yaml`, `outline/outline-notes.md` |
| skeleton_approved | A person checks names, boundaries, order and gaps (G1c), using the diagram and table from `outline summary`. On approval, `outline approve --skeleton` records `outline/approved.yaml` (it checks structure only; features for new groups are filled in by the catalog). After drift, sg-outline-architect first corrects the outline for the changed documents, and the difference from the approved outline is shown | `outline/approved.yaml` |
| (review) | Review when the outline becomes doubtful after catalog approval (G1d, below). Not a step in the state but a destination of `next` | `outline/approved.yaml`, `outline/changes.md` |

The outline is a **hypothesis**. The catalog (2.3) adds and removes items according to what the code shows, and a person checks that difference when approving the catalog.
For a product without documents, the outline is built from the product brief and the top-level structure in code-map (origin `brief` / `code`).

**Checking the outline again later (outline review).** Mistakes in the outline can still come to light after catalog approval (G2), while generating specs or writing overviews.
`status --plan` and `next` watch the outline after approval and suggest an outline review (`/sg-plan outline review`) if any of the following holds.

| What is checked | Example | `/sg-run` |
|---|---|---|
| `outline check` errors | A feature's `outline:` names a group that does not exist; a group became empty | **Stopped** (a spec could not state its place) |
| Open structure DWs | A writer or reviewer says "this feature belongs to another group" or "this group should be split in two" | Not stopped (listed in `also`) |
| Outline changed since approval | `outline.yaml` was edited without approval (`outline diff` is not empty) | Not stopped (listed in `also`) |

While features remain to be generated, the review runs alongside `/sg-run`. Once none remain, it comes before overviews (3.2) and decisions (4), because overviews are written on a settled outline.
The review shows the difference, errors and findings in one table. A person decides each item with the options and a recommendation at hand (G1d), sg-outline-architect applies the decisions together,
and `outline approve` (with the placement check) makes the result the new reference. Finished features whose place changed go back to revising.

```mermaid
flowchart LR
    H["State of the outline<br/>status --plan / next"] -->|check errors| B["/sg-plan outline review<br/>/sg-run waits"]
    H -->|structure DW, changes since approval| A["also: /sg-plan outline review<br/>alongside /sg-run"]
    B --> R["A person decides (G1d)<br/>sg-outline-architect applies"]
    A --> R
    R --> AP["outline approve<br/>resolve the DWs"]
```

**Why the outline comes first** (hypotheses from outside → facts from inside → reconcile → build up) is explained under [Approach in the README](../../README.md#approach-outline-first-fill-in-and-correct-from-code-then-build-up-and-verify).

### 2.2 design stage — module designs (system structure)

Before extracting functional features, the code is read through in **structural units (modules)**. Feature extraction and planning later start from these design documents,
so the code does not have to be read from scratch again. The inventory of code units also verifies mechanically that nothing was left out.
Each module names the groups it mainly supports (`outline` in `modules.yaml`) and each entry point the group it belongs to (a column in the design document), which helps the catalog fill in the outline.

```mermaid
flowchart TB
    subgraph P1["Split"]
        direction LR
        INV["inventory<br/>code units"] --> MOD["modules<br/>sg-code-mapper (partition)<br/>(outline vocabulary, groups)"] --> G1{"gate design<br/>every file in<br/>exactly one module"}
        G1 -->|NG| MOD
    end
    subgraph P2["Approve"]
        direction LR
        AP{{"modules_approved<br/>human approval"}} --> SC["design scaffold<br/>packet.md"]
    end
    subgraph P3["Generate (parallel)"]
        direction LR
        W["sg-design-writer"] --> CK{"check M-xxx<br/>all units, diagrams"}
        CK -->|NG| W
        CK -->|OK| RV["evidence /<br/>consistency"] --> DONE([done])
        RV -->|findings| W
    end
    P1 -->|OK| P2 --> P3
    P3 --> EX["design export<br/>design.json, index.json"]
```

| Step | What happens | Deliverable |
|---|---|---|
| inventory | `code inventory` extracts code units (the first run also records the code baseline). If the counts look wrong, decide with a person on extra patterns (`inventory.patterns`) or exclusions (`scope.yaml`, reason required) | `sources/code/inventory.{json,md}`, `sources/code/scope.yaml`, `sources/code/snapshot.json` |
| modules | sg-code-mapper (partition) splits the code into modules and assigns groups (`outline`) to each, until `coverage --gate design` passes (nothing unassigned, no overlap). After drift, only unassigned files are added | `design/modules.yaml` |
| modules_approved | A person approves the split (G1b) → `design scaffold` (after drift, `--refresh` also updates the unit lists of existing packets) | `design/M-xxx-slug/packet.md` |
| Generation | The same pipeline as `/sg-run` (claim → writers in parallel → check → reviewers in parallel → fixes), applied to modules. Then `design export` | `design/M-xxx-slug/design.md`, `design.json`, `design/index.json` |

Module designs are read by **both people and AI**. People get an overview and diagrams (section 6, the main processing flows, requires one); AI gets tables with fixed columns, which
`design export` writes to `design.json` (per module) and `design/index.json` (an index of unit → module, data → module and dependencies).

The module split itself is **decided by the code structure**. The outline only supplies vocabulary and mapping; descriptions of the code are never bent to fit the documents or the outline.

For a small codebase, the design documents (modules and modules_approved) can be `skipped` with your agreement.
The **inventory cannot be skipped**, because it records the code baseline for drift detection and its entry units are used to check coverage (the CLI refuses `skipped` if a code source is registered).

### 2.3 survey stage — feature catalog (filling in the outline from the code)

```mermaid
flowchart TB
    subgraph EX["extract (parallel)"]
        direction LR
        L1[functional-spec] ~~~ L2[user-manual] ~~~ L3[ui] ~~~ L4[external-api] ~~~ L5["code / design-…"]
    end
    subgraph CR["coverage_review (parallel)"]
        direction LR
        R1[docs-to-catalog] ~~~ R3[cross-check] ~~~ R4["structure<br/>outline consistency"]
        G{{"coverage --gate catalog<br/>every entry in some feature"}} ~~~ G2{{"outline check<br/>every feature in one group<br/>no empty group"}}
    end
    EX --> MG["merge<br/>sg-catalog-integrator → features.yaml<br/>place features in groups, adjust the outline<br/>also fixes failed findings (up to 2 rounds)"]
    MG --> CR
    CR --> AP{{"catalog_approved<br/>human approval (and outline diff)<br/>outline approve"}} --> SC[feature scaffold]
    CR -.->|undecided| DW[("deferred.yaml<br/>DW-xxx")]
```

**Filling in the outline**: sg-catalog-integrator gives every feature an `outline:` (group). Where the code disagrees with the outline, the outline is corrected.

| What the code shows | Change to the outline | Recorded in |
|---|---|---|
| A feature fits no group | Add a group to the right area (`origin: code`). Add an area only when a whole cluster of features fits nowhere | `outline/changes.md` |
| A group is in the documents but not in the code | Keep it as a docs-only feature (DW), or if the hypothesis was wrong, `out_of_scope: true` with a reason | Same, and a DW |
| Too many features in a group (more than about 12) | Split the group (do not renumber; add a new ID and move features) | Same |
| Areas should be merged or split | The integrator does not do this but proposes it in `merge-notes.md`; a person decides at approval | — |

The coverage review includes the **structure** viewpoint (consistency of the outline). It checks whether areas are business units that do not overlap, whether feature summaries fit their group,
whether groups are uneven in weight, whether a group has only document-based or only code-based features (a sign it was cut from one side), and whether changes since approval have reasons.
Mechanical placement (every feature in exactly one group, no empty group) is checked by `outline check`.
At approval (catalog_approved), `outline summary` shows the **difference from the approved outline** (added, out of scope, renamed, moved), and `outline approve` makes it the new reference.

When drift returns to coverage_review, a lighter procedure applies. New and removed entry points start from `coverage --gate catalog` and only those are reflected; changed documents are checked by a single docs-to-catalog reviewer for just those documents (existing feature IDs do not change).
If there is an outline, **the structure reviewer also runs** in both cases, so that new entry points or document changes do not leave features in a group that no longer fits.

For a large codebase, the code viewpoint is split by area and run in parallel. Anything undecided is **always recorded as a DW**, to be followed up later with `/sg-run --resolve`.

**Merging is split too when it is large.** `npx spec-gen catalog plan` measures the estimated tokens of the extracts. Up to `survey.merge_max_tokens` (default 60,000), one sg-catalog-integrator merges everything as usual.
Above that, the code-side extracts (code / code-* / design-*) are divided into shards by group of modules. A row from the documents goes to a shard whose extracts or design documents cite the same `ev:src:SRC-xxx#anchor`;
rows cited nowhere go mechanically to a docs shard (candidates found only in documents).

```mermaid
flowchart LR
    PL["catalog plan<br/>measure and<br/>split into shards"] --> S1["integrator<br/>part-01"] & S2["integrator<br/>part-02"] & SD["integrator<br/>docs-01"]
    S1 & S2 & SD --> MG["catalog merge<br/>assign IDs<br/>possible duplicates,<br/>uncited document rows"]
    MG --> FN["integrator (final)<br/>settle only the candidates<br/>record DWs"]
```

Shards are merged in parallel into partial catalogs without IDs (`survey/catalog-parts/<shard>.yaml`). `catalog merge` joins them, assigns IDs and
writes possible duplicates across shards (same entry unit, same document anchor, same name) and document rows no feature cites to `survey/merge-candidates.md`.
The final integrator settles only these candidates. Sharded merging is used only when building a new catalog; once features are scaffolded, the existing features.yaml is corrected incrementally.

The document viewpoints (functional-spec / user-manual / ui / external-api) were already extracted in the hypothesis step of the outline stage, so only the code / design viewpoints run here (if hypothesis was skipped, they all run here).
The code viewpoint starts from sections 3 (entry points) and 9 (feature hints) of the module designs. Coverage of entry points is not left to an LLM reviewer:
sg-catalog-integrator assigns every entry unit that `coverage` reports as mapped to no feature, and `coverage --gate catalog` verifies it mechanically.
Reviewers concentrate on omissions from the documents (docs-to-catalog) and on granularity, duplication and what the inventory missed (cross-check).

#### pages (continues survey, alongside `/sg-run`) — grouping by page and capturing screens

Once the catalog is approved, features are organised by **page (screen)**. The spec site then opens with a list of pages, each with a screenshot and links to the features used from it.

The page layer needs only the approved catalog and does not wait for functional specs. It therefore **does not stop `/sg-run`**: after catalog approval, `/sg-run` (and `spec-gen loop`) can start planning and generating while the page layer proceeds in another session.

- While features remain to be generated, `next` shows `/sg-run` and lists the remaining page work under `also` (the `also` line in `status`). `/sg-plan` reads `also` and starts with the page layer
- When no feature is left to generate, `next` shows the remaining page work (`/sg-plan survey pages`) before pending decisions (`--resolve`) and publishing
- If captures must wait for a test environment, specs can still be generated in the meantime. The pages step begins by asking whether to use the page layer and whether a test environment exists

```mermaid
flowchart TB
    M["map<br/>sg-page-mapper → pages.yaml<br/>page check → page scaffold"] --> C["capture<br/>page capture (Playwright)<br/>screens of the test environment"]
    C --> D["compare<br/>page compare → sg-page-reviewer<br/>document images vs live screens"]
    D --> W["write<br/>sg-page-writer (parallel, per page)<br/>check P-xxx"]
    W --> AP{{"pages_approved<br/>human approval"}}
```

- For a product without screens, **api / command pages** are the entry point. They are based on external specification documents if there are any; otherwise an external specification derived from the code is drafted and shown to you in full at approval
- Captures need the URL of a test environment (`capture.base_url`, and `capture.storage_state` if it needs a login). If you cannot run the application, images placed in `pages/P-xxx-*/shots/` are treated the same way
- If the documents contain screen images (`doc_images`), they are matched to the live screens automatically (by rough similarity), and sg-page-reviewer compares them and writes the differences to `compare.md`. Differences that need a decision become DWs
- To do without the page layer, skip it with `npx spec-gen state set survey.pages skipped` (and `pages_approved`)
- Pages are linked to functional specs by feature ID. On the site, each functional spec also ends with the pages that use the feature

## 3. `/sg-run` — plans and specs per feature

### 3.0 Plans (the first step of `/sg-run`)

If there are features without a plan (`identified`) or plans awaiting approval (`planned`), `/sg-run` starts with planning automatically (procedure: `.claude/skills/sg-run/modes/plan.md`). Each wave plans just what it is about to write, so planning → approval → generation follow on from one command.

1. Create: sg-planner runs in parallel for `identified` features → `check --plan` (references exist, amount to read) → `planned`
2. In the same session, sg-plan-reviewer runs in parallel per feature (missed entry points, calls and documents; overlap with other features). On concerns, the planner fixes the plan once.
   Small, clean plans (0 check errors, at most one module, at most half the reading budget, not reopened by drift) skip the review (`plan.review: auto`; `true` reviews all, `false` none)
3. Approval (G3) depends on `plan.approval` (`.spec-gen/custom/config.yaml`).
   - `auto` (default): `review plans --approve-clean` approves plans with 0 check errors, a reading amount within budget (files and estimated tokens) and a `pass` (or unneeded) plan review.
     Interactive `/sg-run` shows people only the rest (concerns, `OVERSIZE`, check errors) in the table below. Unattended, they stay `planned` and wait for a person
   - `manual`: a person approves every plan, in bulk from the table in `review plans --sheet` (scope, entry points and reading amount, issues, questions and serious findings that the CLI takes from the plans, one feature per row) → `approved`. If a feature has too much code to read, splitting is suggested (the budget is 20 files or an estimated 40,000 tokens, shown by `check --plan` and in the table). One session handles at most 10 features; the next `/sg-run` continues with the rest
   - Unattended runs (`--headless`, `spec-gen loop`) always behave like `auto`
4. Features that drift returned from approved to planned are marked as a code change in the table. If `check --plan` reports errors (deleted files, lines out of range), the planner fixes the plan using `drift.md` before approval

```mermaid
flowchart LR
    P[sg-planner<br/>parallel] --> C1[check --plan] --> R[sg-plan-reviewer<br/>parallel]
    R -->|concerns, 1 round| P
    R --> H{{"Approval G3<br/>auto (default): clean plans automatically<br/>the rest, and manual: human"}}
    H --> W["writer → check → review (3.1)"]
```

`/sg-run --plan [N]` only creates and approves plans, without generating (for approving many plans at once).

### 3.1 Generation

| Type | Mode |
|---|---|
| `/sg-run` | Batch. Features without a plan or awaiting approval are planned and approved first (3.0). With nothing to generate (to resume, or approved), it enters overview mode (3.2) if an overview can be written, or resolve mode (4) if decisions are pending |
| `/sg-run --plan [N]` | Only create, review and approve plans (no generation) |
| `/sg-run N` / `--waves K` | Batch only (never enters resolve mode) |
| `/sg-run N --headless` | Batch, unattended (asks nothing; used by `spec-gen loop`, see "Running unattended" below) |
| `/sg-run F-xxx` | One feature, reporting at each step (creates the plan first if there is none) |
| `/sg-run F-xxx --review [reviewer...]` | Re-review a spec edited by hand, or one that is done |
| `/sg-run --overview [A-xx \| root]` | Overview mode (3.2): overviews of areas whose features are complete → system overview |
| `/sg-run --resolve [DW-xxx \| F-xxx]` | Resolve mode (4) |

Batch mode processes approved features in waves of N.

```mermaid
flowchart TB
    subgraph WAVE["One wave (example: N=3)"]
        direction TB
        A1[writer F-001] & A2[writer F-002] & A3[writer F-003] --> B[check × 3]
        B --> C["reviewers (2–3) × 3 in parallel"]
        C --> D{summary}
        D -->|approved| DONE([done])
        D -->|changes| A1
    end
    WAVE --> REPORT[result table + log] --> Q{continue?}
    Q -->|yes| WAVE
    Q -->|stop here| CLR["/clear → /sg-run"]
```

For new features, `feature claim` **selects them and moves them to drafting under a single lock**, so two sessions (or an unattended loop and an interactive session) running `/sg-run` at once never take the same feature.
Among features that could be resumed, recently updated ones are marked `active`; spec-gen checks that no other session is working on them before resuming. Features just reopened by a decision or drift are not `active`; the next `/sg-run` takes them at once.
If spec.md is rewritten during review, `review summary` returns `stale` and the feature cannot become `done` on that review.

`review summary` decides which reviewers are needed, and only those missing are launched.

- Priority: three reviewers for P0 / P1; two, evidence and completeness, for P2 / P3 (`build.reviewers_by_priority`; change it per feature with `reviewers` in plan.md)
- From the second round: reviewers that passed last time carry over (`carried_from`), and only those that failed, plus evidence, run again (evidence runs every time because fixes move evidence lines)
- Done features reopened by drift: evidence only (`build.drift_reviewers` / `design.drift_reviewers`)

The procedure for each mode is in its own file (`.claude/skills/sg-run/modes/*.md`), and `/sg-run` reads only the one it needs. How a wave runs is in `.spec-gen/pipeline.md`, shared with the design stage of /sg-plan.

To go one feature at a time and watch, use `/sg-run F-xxx` (it reports at each step, and you can comment on how to fix things).
To review a spec you edited by hand, or one that is done, use `/sg-run F-xxx --review [reviewer...]`.

Specs that drift returned to `revising` are processed in the same waves as work to resume. Instead of review findings, the writer gets `drift.md` (a list of changed files)
and updates only the relevant statements and evidence to match the current code (iteration counts from 0 again). When the spec is done, the CLI deletes `drift.md`.

### Running unattended (`spec-gen loop`)

When many features are approved, run `npx spec-gen loop` in a terminal (outside Claude Code) to continue generating unattended, for example overnight.

```mermaid
flowchart TB
    START["npx spec-gen loop --parallel N"] --> FIRST{"next is init, drift,<br/>outline, design or survey?"}
    FIRST -->|yes: something must come first| STOP["Stop (a person is needed)"]
    FIRST -->|no| WORK{"Features to generate?<br/>approved (dependencies met), unplanned,<br/>in progress (not active elsewhere)"}
    WORK -->|none| STOP
    WORK -->|some| LIM{"Limits<br/>runs, time, cost"}
    LIM -->|exceeded| STOP
    LIM -->|not yet| RUN["claude -p &quot;/sg-run N --headless&quot;<br/>one wave in a new session"]
    RUN --> CHK{"Failed, timed out or<br/>nothing changed?"}
    CHK -->|yes| STOP
    CHK -->|no| FIRST
```

For unplanned features, the unattended session also creates the plan, approves it automatically (clean plans only) and goes on to generate. Plans that cannot be approved automatically, and pending decisions, do not stop the loop while other features can be generated (people can deal with them in parallel).
If drift, module designs or the feature catalog still need work, however, the loop stops even when features could be generated, so that it does not keep writing from outdated code, documents or catalog (the page layer is parallel work and does not stop it).

| Option | Default (change with `loop.*`) | Meaning |
|---|---|---|
| `--parallel N` | `build.parallel` | Features per wave |
| `--max-runs K` | 20 | Maximum number of sessions started |
| `--max-minutes M` | 480 | Maximum total time |
| `--max-cost USD` | 0 (no limit) | Limit on the total cost reported by `claude -p` (`total_cost_usd`) |
| `--run-timeout M` | 120 | Maximum time per session (ends it and stops) |
| `--claude <bin>` / `--claude-args "<args>"` | `claude` / none | The Claude Code to start, and extra arguments (for example `--model sonnet`) |
| `--dry-run` | — | Only show what would run and when it stops |

- The result of each run (exit code, time, cost, state changes, session_id) is recorded in `sessions/loop.jsonl`, and a summary at the end in `sessions/log.md`
- The loop stops if a session changes no feature's state. `claude -p` cannot ask for permission, so it stalls on any operation that is not allowed.
  Run one wave interactively with `/sg-run` first and make sure no prompt appears (install and `source add` add the permissions needed)
- Only one loop can run per workspace (a second is refused). It can run at the same time as an interactive `/sg-run`; the lock in `feature claim` keeps them from taking the same feature
- After it stops, run the command `next` shows (`/sg-run`, `/sg-run --resolve`, `/sg-plan` and so on) yourself

### 3.2 Overviews (`/sg-run --overview`) — building up and verifying

When all features of an area are done, its overview is written. When every area has one, the system overview is written last.
When nothing is left to generate, `/sg-run` without arguments enters this mode by itself (`next` shows `/sg-run --overview`).

```mermaid
flowchart TB
    ST["outline status<br/>waiting / ready / stale / current"] --> PK["outline packet A-xx<br/>list of groups and features<br/>summary and flow of each spec<br/>structure diagram"]
    PK --> W["sg-overview-writer<br/>only what the child specs say<br/>diagrams first, cites F-xxx"]
    W --> CK{"outline check A-xx<br/>required sections, diagrams<br/>every group and feature mentioned"}
    CK -->|NG| W
    CK -->|OK| RV["sg-reviewer-consistency<br/>(overview mode)<br/>conflicts with children, unsupported statements"]
    RV -->|fail| W
    RV -->|pass| SP["outline stamp A-xx<br/>current"]
    SP -.->|"a child spec.md or the outline changes"| STALE["stale<br/>rewrite"]
```

- An overview only summarises what its children say (functional specs, or area overviews for the system overview) and does not read code. Conflicts between children or with the outline are not smoothed over;
  they become open items and DWs (`structure`). `next` points to `/sg-plan outline review` (2.1), where a person decides. sg-outline-architect applies the decided outline changes, and the affected overviews become stale automatically
- A functional spec (`feature-spec@2`) states its place in the outline in section 1 (summary) and has a required diagram in section 3 (processing flow); see spec.md in [file-formats.md](file-formats.md).
  On the site, functional specs are ordered area → group → feature, and an area's page shows its overview (or, until it is written, a structure diagram and a list of features)

## 4. `/sg-run --resolve` — decisions

Resolve mode runs when `/sg-run` without arguments finds nothing to generate, or when you ask for it with `/sg-run --resolve [DW-xxx | F-xxx]`.
It settles DWs (question / gap / conflict / todo / structure, whichever phase recorded them), `needs-info` and `blocked` one at a time, with the material for a decision (evidence, options, recommendation).
Generation and decisions are not continued in the same session; separate them with `/clear` → `/sg-run`. `/sg-run N` with a number (the form the unattended loop uses) does not enter resolve mode.
Decisions are kept in `decisions.md` (DEC-xxx), and the affected features are reopened and regenerated.

## 5. `/sg-publish` — publishing

`check --all` → `site sync` → `npm run build` → push, and GitHub Pages deploys the site. By default only `done` features are published; add drafts with `--include-drafts`.
Then `/clear` → `/sg-plan` starts the next cycle. If the code changed since the last analysis, it begins with the drift stage. If not, `next` shows `/sg-run`, which continues by planning unplanned and added features.

## Guidelines for not overflowing the context

| Situation | What to do |
|---|---|
| 10 or more documents | Split the documents step of /sg-init by category (`/clear` → `/sg-init` resumes with unread sources) |
| Thousands of files of code | Split into modules in the design stage of /sg-plan, and divide the code viewpoint of the survey stage by group of modules |
| A module well over 80 files or 30 entry points | Split it in the design stage of /sg-plan (modules step) |
| Extracted features do not fit in one context | `catalog plan` splits the merge into shards (`survey.merge_max_tokens`) |
| More than 20 files of code to read for one feature | Split the feature when approving plans in /sg-run |
| A large code change reopens many modules and features | Check the scope in drift. Then continue as usual with `/clear` per stage and wave (N in `/sg-run N` adjusts how many are handled at once) |
| The conversation in /sg-plan or /sg-run has become long | `/clear` at the end of a step or wave → the same command |
| You do not know how far you got | `/clear` → `/sg-help` |
