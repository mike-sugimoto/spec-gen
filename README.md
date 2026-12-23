# spec-gen

**English** | [日本語](README.ja.md)

**Spec generator from code and existing documents.** spec-gen is a framework for Claude Code that turns source code and
existing material (websites, manuals, design documents) into functional specifications backed by evidence. Like
BMAD-METHOD, it works in **separate, conversational sessions**: you can `/clear` at any time and pick up where you left off.

- **Works with any input**: code in any language, and documents in PDF, Word, web or Markdown form
- **Code is fact, documents are hypotheses**: every statement carries a confidence label (Confirmed / Inferred / Unknown) and evidence (`ev:code:path#L10-L20`), which the CLI checks mechanically
- **Multi-agent**: features are extracted from several viewpoints, specs are generated in parallel, and three kinds of reviewer (evidence, completeness, consistency) cross-check them
- **Coverage of the code is measured, not assumed**: the CLI extracts units such as screens, APIs, jobs and tables, then counts whether each one belongs to a module, appears in a design document and maps to a feature
- **Outline first, then build up and verify**: the outline of the functional spec (areas and groups) is drafted from the documents, corrected as features are filled in from the code, and rolled up into area overviews and a system overview
- **Two kinds of document for two kinds of reader**: functional specs are diagram-led and readable by business staff (the CLI checks that required diagrams exist); module design documents serve both people and AI (tables with fixed columns are also exported as JSON)
- **Module designs (system structure) first, functional specs second**: the code is read through once, module by module, and feature extraction and planning start from those design documents
- **Follows changes in code and documents**: the code as analysed and the documents as read are recorded as hashes, so the next cycle reopens only the modules, features and documents affected (down to the evidence line when git is available)
- **Four commands to remember**: the cycle is `/sg-init` → `/sg-plan` → `/sg-run` → `/sg-publish`. The CLI works out where to start from the current state
- **Human-in-the-loop (HIL) only at designed points**: confirming the sources; approving the outline, the module split, the feature catalog (with outline changes), the pages and the plans; settling contradictions; publishing
- **Unattended runs**: with many approved features, `npx spec-gen loop` keeps starting fresh sessions and generating specs
- **Output is an Astro + Starlight site**: ready for GitHub Pages, with a theme you can choose later

## Language support

You choose the language of the conversation and of the generated specs at install time (the default is Japanese):

```bash
npx spec-gen install --lang English
```

English and Japanese are built in: templates, confidence labels (`[Confirmed]`, `[Inferred]`, `[Unknown]`), the instructions for the agents, and the messages,
tables and site text the CLI generates. With any other language, the specs and the conversation are in that language, while template headings, labels and CLI text are in English;
you can [translate the templates](docs/en/customization.md#language).

## Large codebases that still fit in the context window

An LLM can only handle so much context at once. Feed thousands of files and a pile of documents into one conversation
and it overflows: earlier content is forgotten, and unread parts are filled in by guesswork. The larger the system, the
worse the specification.

spec-gen avoids this by **structurally splitting the work into pieces that each fit in one context, and keeping all state in files**.

```mermaid
flowchart TB
    M["Main session (orchestrator)<br/>reads only state and<br/>short summaries"]
    subgraph SUB["Subagents (parallel)"]
        direction LR
        A1["F-001<br/>fresh context<br/>reads only the code in its plan"] ~~~ A2["F-002<br/>fresh context<br/>reads only the code in its plan"] ~~~ A3["…<br/>F-00N"]
    end
    WS[("sg-workspace/<br/>state and deliverables (files)")]
    M <-->|"work packet<br/>summary of ≤ 15 lines"| SUB
    SUB -->|write deliverables| WS
    M <-.->|"read state<br/>resume here after /clear"| WS
```

| Mechanism | Effect |
|---|---|
| **Work units with a size limit**: code is split into modules (10–80 files), and each feature's plan narrows the code to read to about 20 files | What one writer reads stays constant whatever the size of the product. A larger system means more units, not bigger ones |
| **Subagents read, the main session orchestrates**: writers and reviewers start with a fresh context every time, write their output to files and return only a short summary | The main context does not grow, even after dozens of features |
| **Each stage's output is the map for the next**: outline → module designs → feature catalog → plans → specs → overviews | The code is not re-read from scratch again and again |
| **All state is in files**: progress, decisions and open questions live in `sg-workspace/`, and you `/clear` after each step | Nothing depends on conversation memory, so another day, another person or an unattended loop can continue |
| **Splitting cannot silently drop anything**: the CLI counts code units such as screens, APIs and jobs, and checks that none is missing from the modules, designs or features | Anything that was not read shows up |
| **Only what changed is redone**: hashes of code and documents are kept as a baseline, and the next cycle reopens only what is affected | The specs can be maintained as the product evolves |

## Approach: outline first, fill in and correct from code, then build up and verify

Reading only the code tells you how something is built but not what its users do, and the features end up fragmented along
the code's structure. Building the feature list only from documents mixes in things that are outdated, undocumented or never
implemented. spec-gen first drafts the **outline (areas and groups)** of the functional spec from the documents, corrects it
while filling it in from the code, and finally builds up from the bottom to check that the levels agree.

```mermaid
flowchart TB
    DOC[("Documents,<br/>product brief")] -->|"① Outline<br/>(code is not read)"| SK["Areas → groups<br/>approved by a human"]
    CODE[("Code")] -->|"② Module designs<br/>every entry point"| FACT["Design document per module<br/>modules, entry points ↔ groups"]
    SK -.->|vocabulary, mapping| FACT
    SK --> MG{"③ Feature catalog<br/>place features in groups"}
    FACT --> MG
    MG -->|"fix the outline where it does not fit<br/>(add, split, out of scope)"| SK
    MG --> FS["④ Functional specs<br/>with diagrams, within a group"]
    FS --> AO["⑤ Area overviews"] --> SO["⑥ System overview"]
    AO -.->|"disagrees with its children<br/>DW (structure)"| SK
```

| Step | Direction | What happens | Key point |
|---|---|---|---|
| ① | Outside → in | Form feature hypotheses from the documents and arrange them into an outline of areas and groups (outline stage of `/sg-plan`; the code is not read) | The table of contents uses the business terms readers look for. **Hypotheses stay Inferred**. Approved by a human |
| ② | Inside (facts) | Split the code into modules by its structure and write a design document for each. Map modules and entry points to the groups they support | **Code is fact.** The split follows the code, and descriptions are never bent to fit the documents or outline. `coverage` proves completeness mechanically |
| ③ | Reconcile | Place features in groups and classify them as `both` / `docs-only` / `code-only`. Fix the outline where it does not fit | `outline check` verifies that every feature is in exactly one group and no group is empty. A human approves the changes to the outline |
| ④–⑥ | Inside → out | Write the functional specs, then an overview for each completed area, then the system overview | A parent only summarises what its children say. Disagreements go back to an outline review as a DW (structure) |

For details, see [workflow.md](docs/en/workflow.md) (2.1 outline stage, 3.2 overviews) and [architecture.md](docs/en/architecture.md) (design principles 10–12).

## Quick start

In a repository for the specs (a separate repository from the code is recommended):

```bash
npm install -D github:mike-sugimoto/spec-gen   # required: the skills call `npx spec-gen`, so install it as a local dependency
npx spec-gen install --lang English            # deploy skills, agents and templates, then check the environment
claude                                         # start Claude Code and run /sg-init
```

In a terminal, `npx spec-gen install` asks for the settings interactively. Answer `English` to both language questions;
add `--yes` to skip the questions and use the defaults and flags.

spec-gen is not published on npm. **Install it from GitHub.**

- `github:mike-sugimoto/spec-gen` installs the latest release (the `main` branch). To pin a version, add a tag: `github:mike-sugimoto/spec-gen#v0.9.0`.
  Either way the installed commit is recorded in package-lock.json, so everyone using the same lock file gets the same version.
- **Always install it as a local dependency.** With `npx spec-gen` alone, npx looks for the package every time a skill calls it, and if
  someone publishes an unrelated package under the same name on npm, that package could be run. `npx spec-gen doctor` shows ✖ when it is not a local dependency.

### Installing with APM

If you use [APM (Agent Package Manager)](https://github.com/microsoft/apm), you can install the entry-point skill `/sg-setup` with it.

```bash
apm install mike-sugimoto/spec-gen --target claude   # adds .claude/skills/sg-setup/
claude                                               # /sg-setup → restart Claude Code → /sg-init
```

APM installs only `/sg-setup`. The other skills, agents and templates have project settings (language, folder names and so on) written into them, so
`/sg-setup` deploys them by running the two commands above (`npm install -D` and `npx spec-gen install`). Node.js 22 or later and npm are still required.

To update, run `apm update` and then `/sg-setup` again. `/sg-setup` installs the CLI version that matches itself.

### Updating

```bash
npm install -D github:mike-sugimoto/spec-gen#v<new version>
npx spec-gen install           # update skills, agents and templates (files you changed are protected as *.sg-new)
```

Changes in each version, and anything you need to do when updating, are listed in [Releases](https://github.com/mike-sugimoto/spec-gen/releases).

## Usage

Use the commands in order inside Claude Code, and `/clear` after each one before typing the next.
Progress is kept in files, so whenever you are unsure, `/clear` → `/sg-help` shows where you are and what to do next.

| Order | Command | What it does | Human involvement (HIL) |
|---|---|---|---|
| 1 | `/sg-init` | Registers the product brief → existing documents (public documents, design documents, supplements) → source code as the sources, confirming its understanding with you. Then sets up the site (GitHub Pages + Astro/Starlight) and the templates | Confirm the understanding; settle the site and templates |
| 2 | `/sg-plan` | Works out the stage from the state and advances it. `/clear` → `/sg-plan` for each stage.<br/>**drift**: from the second cycle on, reopens only what is affected by changes in code or documents<br/>**outline**: feature hypotheses from the documents → outline of the functional spec (areas and groups)<br/>**design**: inventory of code units → module split (mapped to groups) → a design document per module (generated and reviewed in parallel)<br/>**survey**: builds the feature catalog (parallel extraction by viewpoint), places features in groups, adjusts the outline, and reviews coverage and outline consistency. After approval, organising pages (screens, external interfaces) and capturing screens can run alongside `/sg-run` | Agree to reflect changes; approve the outline, module split, feature catalog (with outline changes) and pages |
| 3 | `/sg-run` | For each feature: **plan → plan review → approval** → specs generated in parallel (writer → mechanical check → 2–3 reviewers → fixes). Features without a plan start with one automatically. Clean plans are approved automatically (default `plan.approval: auto`). `/clear` → `/sg-run` for each wave | Approve plans that cannot be approved automatically (all of them with `manual`) |
| 3' | `/sg-run --overview` | Writes and reviews an overview (diagrams, every feature mentioned) for each area whose features are all done, and finally the system overview. `/sg-run` enters this mode by itself when no feature is left to generate | — |
| 4 | `/sg-run --resolve` | Settles pending decisions one at a time (open questions, contradictions between documents and code, blocked items). `/sg-run` enters this mode by itself when no feature is left to generate | Decide |
| 5 | `/sg-publish` | Syncs the specs to the site, checks the build and publishes to GitHub Pages | Who can see it |
| ↺ | `/sg-plan` | The next cycle. Starts from drift if code or documents changed; otherwise `/sg-run` continues by planning added or unplanned features | — |

Use these only when needed:

| Command | What it does |
|---|---|
| `/sg-help` | Shows where you are and what to do next (any time) |
| `/sg-run F-xxx` | Generates a single feature, reporting at each step |
| `/sg-run F-xxx --review` | Re-reviews a spec you edited by hand, or one that is done |
| `npx spec-gen loop` | Repeats `/sg-run` unattended (run in a terminal; see "Running unattended" below) |

### The cycle, `/clear` and human involvement

```mermaid
flowchart TB
    subgraph C1["① /sg-init"]
        direction LR
        INIT["Sources and setup<br/>product brief → documents → code<br/>→ site → templates"] -.- H0{{"HIL<br/>confirm the understanding<br/>settle the settings"}}
    end
    subgraph C2["② /sg-plan"]
        direction LR
        PLAN["Planning (stage chosen automatically)<br/>drift → outline<br/>→ design → survey<br/>/clear after each stage"] -.- H1{{"HIL<br/>agree to reflect changes<br/>approve outline and module split<br/>approve catalog and pages"}}
    end
    subgraph C3["③ /sg-run"]
        direction LR
        RUN["Plan and approve → generate specs<br/>/clear after each wave"] -->|"no feature left<br/>to generate"| OVR["Overview mode<br/>--overview<br/>areas → system"] --> RES["Resolve mode<br/>--resolve"] -.- H2{{"HIL<br/>approve plans<br/>decide contradictions,<br/>unknowns, outline"}}
    end
    subgraph C4["④ /sg-publish"]
        direction LR
        PUB["Sync and publish the site<br/>next cycle:<br/>/clear → /sg-plan"] -.- H3{{"HIL<br/>who can see it"}}
    end
    C1 -->|/clear| C2 -->|/clear| C3 -->|/clear| C4
```

The steps inside each command (flow per stage, HIL, what runs in parallel) are described in [workflow.md](docs/en/workflow.md).

### Running unattended (`npx spec-gen loop`)

When many features are approved, run `npx spec-gen loop` in a **terminal**, outside Claude Code. It keeps starting `/sg-run` in new
sessions, so generation can continue overnight, for example. Every run is a fresh session, so the context does not overflow however many features there are.

```bash
npx spec-gen loop --dry-run                     # only show what would run and when it stops
npx spec-gen loop --parallel 3 --max-cost 20    # 3 features per wave, stop at USD 20
```

First run one wave interactively with `/sg-run` and make sure no permission prompt stops it. Stop conditions and options are in
[workflow.md](docs/en/workflow.md#running-unattended-spec-gen-loop). When the loop stops, `/sg-help` in Claude Code shows the next step.

## What gets installed

```
<your-spec-repo>/
├── CLAUDE.md                     spec-gen rules (only the part between the markers is managed)
├── .gitignore                    adds locks, machine-specific settings, site build output, etc.
├── .claude/
│   ├── settings.json             permissions that keep subagents from stopping at prompts, and a hook that sends back prompt-prone shell commands
│   ├── settings.local.json       Read permissions for code and documents outside the repository (machine-specific, not in git)
│   ├── skills/sg-*/SKILL.md      5 slash commands such as /sg-init (/sg-plan and /sg-run have a procedure file per stage or mode)
│   └── agents/sg-*.md            17 subagents
├── .spec-gen/                    the framework (overwritten by updates; files you changed are protected as *.sg-new)
│   ├── config.yaml / custom/     settings, and your overrides
│   ├── manifest.json             hashes of installed files (protects your changes and removes files no longer needed)
│   ├── pipeline.md               generation pipeline (shared by /sg-run and the design stage of /sg-plan)
│   ├── templates/                default templates
│   └── rules/                    rules for evidence, writing, context, shell and HIL
├── sg-workspace/                 the project's memory (state, sources, designs, catalog, specs, reviews, decisions, code baseline)
├── docs-site/                    Astro + Starlight (created in the site step of /sg-init)
└── .github/workflows/deploy-docs.yml   deployment to GitHub Pages (same)
```

Running `npx spec-gen install` again updates the framework. Files you changed are not overwritten; the new version is saved beside them as `*.sg-new`.
Skills that no longer exist in the new version (merged ones, for example) are deleted unless you changed them. Data in `sg-workspace/` is not touched.

## Documentation

- [architecture.md](docs/en/architecture.md) — design principles and components
- [workflow.md](docs/en/workflow.md) — the flow of each session, and where to cut the context
- [cli.md](docs/en/cli.md) — reference for the CLI (the deterministic processing the skills use)
- [file-formats.md](docs/en/file-formats.md) — state files, evidence notation, template markers
- [customization.md](docs/en/customization.md) — changing templates, settings, themes and reviewers
- [roadmap.md](docs/en/roadmap.md) — what is planned
- [developing.md](docs/en/developing.md) — how to develop the framework itself

## Requirements

- Node.js 22 or later (CLI). **Building the site needs Node.js 22.23.4 or later**, as required by Astro (24 recommended)
- Git and Claude Code
- Optional: `markitdown` (Word/PowerPoint/Excel → Markdown) or `pandoc`
- `npx spec-gen install` checks these at the end. After upgrading Node or on another machine, check again with `npx spec-gen doctor`

## Before you use it

- Check your contracts and company policies on whether Claude may read the source code and documents.
- If you publish on GitHub Pages, remember that the specs contain code fragments and internal names. Check who can see them, and consider Pages with access control or an internal server.

## License

MIT
