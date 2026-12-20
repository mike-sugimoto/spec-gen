# Architecture

**English** | [日本語](../ja/architecture.md)

spec-gen takes the way BMAD-METHOD works (separate sessions, with context passed through files) and applies it
**in reverse: code and documents → specifications**.

## 1. Design principles

| # | Principle | In practice |
|---|---|---|
| 1 | Code is fact, documents are hypotheses | Confidence labels (`[Confirmed]`, `[Inferred]`, `[Unknown]`), `ev:` references, a section on differences between documents and code |
| 2 | State lives in files, conversations are disposable | All state is in `sg-workspace/`. Every skill first reads `npx spec-gen status` / `next --json`. One session = one stage (one mode) |
| 3 | Deterministic on the outside, LLM only inside | State transitions, numbering, deciding what is next, evidence checks, coverage, code diffs and site generation belong to the CLI. The LLM reads and writes prose |
| 4 | The main session orchestrates, subagents read | Subagents read source text and code, write to files and return only short summaries |
| 5 | Writers do not grade their own work | Three reviewers in contexts separate from the writer, plus mechanical checks |
| 6 | Human-in-the-loop (HIL) only at designed points | Gates G0–G5 (including G1a reflecting code changes, G1b module split approval, G1c outline approval, G1d outline review, G2b page approval) and conditional escalation (`rules/hil.md`) |
| 7 | Independent of the input | Language-agnostic code scan, documents converted and digested, replaceable templates |
| 8 | Few commands to remember | The cycle `/sg-init` → `/sg-plan` → `/sg-run` → `/sg-publish`. A command covers several stages or modes, and the CLI decides where to start |
| 9 | Redo only what changed | The code as analysed and the documents as read are recorded as per-file hashes; the next cycle reopens only the affected modules, features, documents and steps |
| 10 | Hypotheses from outside, facts from inside, then reconcile | Form feature hypotheses from documents and arrange them into an outline of areas and groups (outline stage); establish facts from the code structure and entry units (modules, designs); place features in groups in the catalog and classify them as `both` / `docs-only` / `code-only`; record disagreements as DWs and fix the outline where it does not fit. Hypotheses stay Inferred (principle 1) |
| 11 | Write top-down, verify bottom-up | Outline → features (written within their group) → area overviews → system overview. A parent only summarises its children (it does not read code); disagreements go back to an outline review as a DW (structure). The CLI checks placement with `outline check` and freshness with the hashes in `outline status` |
| 12 | Every document has a defined reader | Functional specs and overviews are for people who know the business but not the code (diagrams first; `check` verifies diagrams in `diagram` sections). Module designs are for people and AI (`design export` turns their fixed-column tables into JSON) |

## 2. Components

```mermaid
flowchart LR
    subgraph PKG["spec-gen package"]
        CLI["CLI<br/>bin/spec-gen.js"]
        ASSETS["assets/<br/>skills · agents<br/>templates · rules"]
    end
    INS["npx spec-gen install<br/>also CLAUDE.md, permissions, .gitignore"]
    SI["site init<br/>site step of /sg-init"]
    subgraph PROJ["Spec repository"]
        SK[".claude/skills/sg-*<br/>slash commands"]
        AG[".claude/agents/sg-*<br/>subagents"]
        FW[".spec-gen/<br/>config · templates · rules"]
        WS[("sg-workspace/")]
        SITE["docs-site/<br/>.github/workflows/"]
    end
    ASSETS --> INS --> SK & AG & FW & WS
    ASSETS --> SI --> SITE
```

After installation, a session works like this:

```mermaid
flowchart TB
    SK["Skill /sg-*<br/>main session = orchestrator"] -->|launch| AG["Subagent sg-*<br/>reads and writes"]
    SK -->|"status / next --json<br/>update state"| CLI["spec-gen CLI<br/>deterministic processing"]
    AG -->|"check / defer add …"| CLI
    AG -->|read| SRC[("Target code (read-only)<br/>existing documents")]
    AG -->|"write (own folder only)"| WS[("sg-workspace/<br/>state, sources, designs, specs<br/>reviews, baselines")]
    CLI <-->|read and write under a lock| WS
    CLI -->|detect drift| SRC
    CLI -->|site sync| SITE["docs-site/"] -->|GitHub Actions| PAGES[(GitHub Pages)]
```

### 2.1 Skills (slash commands)

People type the five commands below. `/sg-plan` and `/sg-run` cover several stages or modes; without arguments, the `stage` in `next --json` decides where they start.
The procedure for each `/sg-plan` stage is in a supporting file (`.claude/skills/sg-plan/stages/{drift,outline,design,survey}.md`), and for each `/sg-run` mode in `.claude/skills/sg-run/modes/{batch,single,plan,review,overview,resolve}.md`. Only the file for the chosen stage or mode is read.
How a wave runs, and the writer → check → review → fix procedure, are in `.spec-gen/pipeline.md`, shared by features (`/sg-run`) and modules (the design stage of `/sg-plan`).
Instructions (skills, agents, pipeline, rules) are in English. Deliverables are written in `document_language` and conversation uses `communication_language`.
Section names and labels quoted in the instructions are rendered in the document language on install (see [Language](customization.md#language)).

| Skill | Phase | Role of the main session | Subagents launched |
|---|---|---|---|
| `/sg-init` | Sources and setup (product → documents → code → site → templates) | Talk, confirm the understanding, record settings (site, templates) | sg-source-reader (parallel; also converts templates), sg-code-mapper |
| `/sg-plan` | Planning (drift → outline → design → survey) | Read only the stage's procedure file, orchestrate, obtain approvals. If the code changed, the drift stage reopens only what is affected | drift: — (decided by the CLI) / outline: sg-feature-extractor (parallel, one per document viewpoint), sg-outline-architect / design: sg-code-mapper (partition), sg-design-writer (parallel, one per module), sg-reviewer-evidence / consistency / survey: sg-feature-extractor (parallel, one per viewpoint), sg-catalog-integrator, sg-coverage-reviewer (parallel, including structure), sg-page-mapper, sg-page-writer (parallel, one per page), sg-page-reviewer |
| `/sg-run` | Planning, generation, overviews and decisions per feature (batch / `F-xxx` / `--plan` / `--review` / `--overview` / `--resolve`; `--headless` is for `spec-gen loop`) | Orchestrate wave by wave. Features without a plan are planned and approved first (with the default `plan.approval: auto`, and when unattended, clean plans are approved automatically and people approve only the rest). `F-xxx` for one feature, `--review` to re-review. With nothing to generate, or with `--resolve`, present the material for a decision and record it. `spec-gen loop` in a terminal can start it repeatedly, unattended | sg-planner / sg-plan-reviewer (parallel), sg-spec-writer (N in parallel), sg-reviewer-* (N×3 in parallel) |
| `/sg-publish` | Publishing (then `/sg-plan` for the next cycle) | Sync and check the build | — |
| `/sg-help` | — | Explain where you are | — |

### 2.2 Subagents

| Agent | Input | Output (where it may write) | Reply |
|---|---|---|---|
| sg-source-reader | One source | `sources/<type>/SRC-xxx.md` (indexed digest) | ≤15 lines |
| sg-code-mapper | map: code scan / partition: inventory + code-map + outline | map: `sources/code-map.md` / partition: `design/modules.yaml`, `design/partition-notes.md` | ≤15 lines / ≤10 lines |
| sg-outline-architect | Document hypotheses + product brief (for fixes: human instructions, structure findings, DWs) | `outline/outline.yaml`, `outline-notes.md`, `changes.md` | ≤8 lines |
| sg-design-writer | One module (for fixes: review findings or `drift.md`) | `design/M-xxx/design.md` | ≤5 lines |
| sg-feature-extractor | One viewpoint | `survey/extracts/<lens>.md` | ≤10 lines |
| sg-catalog-integrator | All extracts / findings (when large: parallel by shard → `catalog merge` → only the remaining candidates) | `survey/features.yaml`, `merge-notes.md`, `glossary.md` (shard: `catalog-parts/<shard>.yaml`) | ≤10 lines |
| sg-coverage-reviewer | One viewpoint | `survey/coverage/<reviewer>.md` | ≤8 lines |
| sg-page-mapper | Feature catalog + inventory + documents | `survey/pages.yaml`, `pages-notes.md` | ≤10 lines |
| sg-page-writer | One page | `pages/P-xxx/page.md` | ≤5 lines |
| sg-page-reviewer | One page (document images and live screens) | `pages/P-xxx/compare.md` | ≤5 lines |
| sg-planner | One feature | `features/F-xxx/plan.md` (body) | ≤5 lines |
| sg-plan-reviewer | One feature | `features/F-xxx/plan-review.md` | ≤5 lines |
| sg-spec-writer | One feature (for fixes: review findings or `drift.md`) | `features/F-xxx/spec.md` | ≤5 lines |
| sg-overview-writer | One area or root (the packet from `outline packet`) | `outline/A-xx-*/overview.md`, `outline/overview.md` | ≤5 lines |
| sg-reviewer-evidence | One feature | `reviews/evidence-itN.md` | ≤5 lines |
| sg-reviewer-completeness | One feature | `reviews/completeness-itN.md` | ≤5 lines |
| sg-reviewer-consistency | One feature (one overview in overview mode) | `reviews/consistency-itN.md` (`review.md` for overviews) | ≤5 lines |

**No agent writes shared files directly; they go through the CLI**: registry, deferred, decisions, feature and module status, state, inventory, baselines, the approved outline and overview stamps.
The outline (`outline.yaml`) and the catalog (`features.yaml`) are written by the integrator and the outline architect in turn within a stage, never in parallel.
The CLI serialises access with `mkdir`-based locks, so parallel runs do not conflict (see the parallel test in `test/cli.test.js`).

## 3. Feature lifecycle

```mermaid
stateDiagram-v2
    [*] --> identified: feature scaffold
    identified --> planned: sg-planner (check --plan → sg-plan-reviewer)
    planned --> approved: automatic if clean (auto) / human (G3)
    approved --> drafting: feature claim (selected under a lock)
    drafting --> reviewing: check OK (iteration+1)
    reviewing --> done: all reviewers pass and spec.md unchanged
    reviewing --> revising: findings
    revising --> reviewing: fixed → check OK
    reviewing --> blocked: iteration = max
    drafting --> needs_info: missing scope or information
    needs_info --> planned: /sg-run --resolve
    blocked --> approved: /sg-run --resolve
    done --> revising: changed decision, re-review, code change (drift)
    approved --> planned: code change (drift, re-approve)
```

Module (M-xxx) design documents use the same lifecycle, starting from `approved` at `design scaffold` once a human has approved the split.
A transition back from done, blocked or needs-info starts a new cycle: iteration counts from 0 again and the previous cycle's reviews move to `reviews/cycle-<k>/`. A feature that finished on its last allowed iteration can therefore be reviewed again, and regeneration after a decision still has room for fixes.
The CLI validates transitions (`TRANSITIONS` in `src/lib/features.js`). It refuses to start writing without an approved plan, loop beyond the limit,
mark a feature done when its reviews are not approved, or mark a spec.md done that was rewritten during review.

## 4. Three layers of quality assurance

```mermaid
flowchart TB
    W["sg-spec-writer<br/>writer"] --> C1{"① Mechanical check<br/>spec-gen check"}
    C1 -->|NG| W
    subgraph R["② Independent review (parallel)"]
        E["evidence<br/>opens and compares the evidence<br/>= detects hallucination"]
        CP["completeness<br/>missed branches, exceptions,<br/>points in the documents"]
        CS["consistency<br/>terms, decisions,<br/>other features"]
    end
    C1 -->|OK| E & CP & CS
    E & CP & CS --> S{"review summary"}
    S -->|approved| DONE([done])
    S -->|findings| W
    S -->|needs a decision| H["③ Human decision<br/>/sg-run --resolve<br/>DW → DEC"]
    H --> W
```

0. **Plan check** (before approval): `check --plan` (references exist, amount to read) and sg-plan-reviewer (missed entry points, calls or documents; duplication). Catches a wrong reading scope before anything is written
1. **Mechanical check** (deterministic): required sections, confidence labels, code evidence for Confirmed claims, existence of files, line ranges and IDs
2. **Independent review** (LLM): three reviewers with different viewpoints (two for P2 and P3; only evidence for items reopened by drift; from the second round, earlier passes carry over). They are not given the writer's summary
3. **Human decision**: only what needs a business decision. Decisions stay in `decisions.md`, and later agents treat them as settled

## 4.1 Coverage of code units (mechanical)

Independently of what the LLM reads, the CLI counts whether anything was left out.

```mermaid
flowchart TB
    CODE[(Target code)] -->|"code inventory<br/>pattern table = data"| INV[("inventory.json<br/>units U-xxxxxxxx")]
    INV --> COV{{spec-gen coverage}}
    SCOPE[("scope.yaml<br/>exclusions + reasons")] --> COV
    MODS[("modules.yaml")] -->|① belongs| COV
    DES[("design.md")] -->|② described| COV
    FEAT[("features.yaml<br/>plan / spec")] -->|"③ mapped<br/>entries only"| COV
    COV --> R1["--gate design<br/>every file and unit in<br/>exactly one module"]
    COV --> R2["check M-xxx<br/>every unit of the<br/>module described"]
    COV --> R3["--gate catalog<br/>every entry in<br/>some feature"]
```

- A unit's ID is a hash of `kind|root|file|name`, so it survives a rescan (a changed name or location makes a different unit).
- Language and framework knowledge exists only in the pattern table (`src/lib/inventory-patterns.js`, a data table). Projects can add to it with `inventory.patterns`.
- Patterns are deliberately broad. False positives appear as "unmapped", and a person can exclude them with a reason; a miss would do more harm.

## 4.2 Following changes in code and documents (drift)

The first `code inventory` records per-file hashes of the analysed code as the baseline (`sources/code/snapshot.json`).
From then on, `/sg-plan` has the CLI compare the current code with it and reopen only what relates to changed files. Everything is redone only when there is no baseline and a person chooses to (`drift apply --all`).

```mermaid
flowchart LR
    BASE[("snapshot.json<br/>baseline")] --> DIFF{{"spec-gen drift<br/>added, deleted, changed"}}
    CODE[(Current code)] --> DIFF
    DIFF --> M["Modules<br/>done → revising"]
    DIFF --> S1["In no module<br/>→ design.modules pending"]
    DIFF --> S2["Entries added or gone<br/>→ coverage_review pending"]
    DIFF --> F["Features whose evidence changed<br/>done → revising<br/>approved → planned"]
    DIFF --> RN["Evidence that only moved<br/>→ renumber lines"]
    M & S1 & S2 & F & RN --> APPLY["drift apply [--only]<br/>reopen everything, or<br/>what a person chose,<br/>and advance the baseline"]
```

If the code root is in a git working tree, the baseline also records HEAD and the comparison is **per line**. Only features whose evidence lines `ev:code:f#La-Lb` changed are reopened.
Where lines were added or removed above the evidence and it only moved, the CLI renumbers it (otherwise it would point at different lines). Without git, the comparison is per file.

The CLI decides this deterministically (`src/commands/drift.js`; line ranges in `src/lib/git.js`). The drift stage of `/sg-plan` only shows the result and asks for agreement.
Documents are followed in the same way. The content at the moment sg-source-reader finishes a document (`digested`) is recorded in `sources/docs-snapshot.json`.
A document whose content changed goes back for re-reading (`registered`, with `init.documents` pending → re-read in `/sg-init` and confirmed by a person). Only the features and
outline items that cite it with `ev:src:` (the `evidence` in `outline.yaml`), and the catalog (another docs-to-catalog and structure review), are reopened. Websites are compared using the snapshot refreshed by `source fetch`.

```mermaid
flowchart LR
    DB[("docs-snapshot.json<br/>documents as read")] --> DD{{"spec-gen drift"}}
    DOC[(Current documents)] --> DD
    DD --> R["Document → registered<br/>init.documents pending"]
    DD -->|ev:src references| F2["Feature done → revising<br/>approved → planned"]
    DD -->|outline evidence| O2["outline.hypothesis,<br/>skeleton_approved pending<br/>outline/drift.md"]
    DD -->|a catalog exists| S3["survey.coverage_review pending<br/>survey/drift.md"]
```

A reopened item gets a `drift.md` listing the changed files and documents, and the writer uses it to update only the relevant parts.
Work then follows the normal order of stages: re-read documents (`/sg-init`) → revise and approve the outline (if a document it cites changed) → module designs → feature catalog → re-approve plans → update specs with `/sg-run`.

## 4.3 Consistency of the outline and upper levels (mechanical)

Functional specs are written as the third level of the outline (`outline/outline.yaml`). The CLI counts and checks that the levels fit together, so the LLM reviewers can concentrate on content (boundaries, weight, names).

```mermaid
flowchart TB
    OL[("outline.yaml<br/>area A-xx → group A-xx-yy")] --> OC{{"outline check"}}
    FY[("features.yaml<br/>outline: A-xx-yy")] --> OC
    OC --> E1["every feature in exactly<br/>one valid group"]
    OC --> E2["no group without features<br/>no area without groups"]
    AP[("approved.yaml<br/>approved outline")] --> DF{{"outline diff / summary"}}
    OL --> DF
    DF --> D1["added, out of scope, renamed, moved<br/>shown at approval"]
    SP[("spec.md (children)")] --> ST{{"outline status"}}
    OV[("overview.md<br/>stamp")] --> ST
    ST --> S1["waiting / ready /<br/>stale / current"]
    DW[("deferred.yaml<br/>structure DW")] --> HL{{"outline health<br/>status --plan / next"}}
    OC --> HL
    DF --> HL
    HL --> R1["outline review<br/>check errors hold back /sg-run"]
```

| Check | When | What it guarantees |
|---|---|---|
| `outline check` | When the outline is created; at catalog merge, coverage review and approval | The shape of the outline (IDs, two levels, no empty area) and the placement of features (each in one group, no empty group). Imbalance is a warning |
| `outline diff` / `summary` | Catalog approval (G2) | How the code changed the outline drafted from documents (a person approves the difference) |
| `outline check A-xx` | After an overview is written | Required sections and diagrams, every group and feature mentioned, evidence references exist |
| `outline status` | When `next` decides | An overview is written once all features of the area are done. If a child spec.md or the outline changes later, it is stale (decided by hash) |
| Outline health (`outline_health` in `status --json`) | After catalog approval, on every `status --plan` / `next` | Counts open structure DWs, changes since approval (`outline diff`) and `outline check` errors. Any of them suggests `/sg-plan outline review` (errors come before `/sg-run`; the others run alongside it via `also`, and come before overviews once nothing is left to generate) |
| `outline approve --skeleton` | Outline approval (G1c) | Checks and approves the structure only (the catalog is filled in or updated afterwards). At G2, in an outline review and in `--resolve`, placement is checked too |
| `check` (`diagram` attribute) | Specs, designs, overviews | Sections that need a diagram contain a Mermaid diagram |

## 5. Context management (compared with BMAD)

| BMAD | spec-gen |
|---|---|
| Tickets (initiative/epic/story.md) are the single source of truth | `features.yaml` (the authority on features) + `plan.md` (work packet) + `spec.md` |
| Sofia moves decisions into tickets with citations | sg-catalog-integrator / sg-planner move them with `ev:`. Human decisions become DECs |
| `tickets.py` (deterministic state management) | The `spec-gen` CLI |
| status in the plan file | status / iteration / history in the plan.md frontmatter |
| `hitl` / checkpoint | G0–G5 in `rules/hil.md` |
| A new chat for every build | Writers and reviewers are subagents (a fresh context each time). The main session does `/clear` per stage or mode |
| Three-layer overrides in customize.toml | Templates: workspace > custom > default. Settings: config.yaml < custom/config.yaml |
