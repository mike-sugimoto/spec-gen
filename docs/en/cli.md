# CLI — the deterministic processing behind the skills

**English** | [日本語](../ja/cli.md)

In spec-gen, everything that should not be left to an LLM is done by the CLI (`npx spec-gen`): state transitions, numbering,
deciding what is next, checking that evidence exists, measuring coverage, comparing code and documents with their baselines,
tallying reviews and generating the site. Skills (`/sg-*`) and subagents decide when, who and what, and always read and write state through this CLI.

```mermaid
flowchart LR
    SK["Skills /sg-*<br/>subagents"] -->|npx spec-gen …| CLI["spec-gen CLI"]
    CLI <-->|read and write under a lock| WS[("sg-workspace/")]
```

- **Safe in parallel**: shared files (registry, deferred, decisions, feature status, state, baselines) are updated only while holding a lock,
  so parallel subagents, or an unattended loop and an interactive session, do not conflict.
- **List of all commands**: `npx spec-gen help`

## Commands people use directly

| Command | Purpose |
|---|---|
| `npx spec-gen hook bash` | Claude Code PreToolUse hook (registered by `install`; you never type it). Sends back shell commands from `sg-*` subagents that would trigger a permission prompt. It never allows anything |
| `npx spec-gen install [--yes] [--lang <language>] [--permissions standard\|minimal]` | Deploys skills, agents, templates and rules. Run it again to update (files you changed are protected as `*.sg-new`). `standard` (default) also allows read-only commands such as `ls`, `find`, `grep` and `git log` to reduce prompts; `minimal` allows only what spec-gen itself needs |
| `npx spec-gen doctor` | Checks the environment (Node, local dependency, converters, source locations). Changes nothing |
| `npx spec-gen loop [--parallel N] …` | Repeats `/sg-run` unattended (run in a terminal; see [workflow.md](workflow.md#running-unattended-spec-gen-loop)) |
| `npx spec-gen source locate <SRC-ID> <path>` | Registers where the target code is on this machine, when the location differs between machines |
| `npx spec-gen status` / `next` | Where you are and the next step (the same information as `/sg-help`) |

## Commands skills and subagents use

```bash
npx spec-gen status | next [--json] | paths   # `stage` in next --json picks the stage/mode of /sg-plan and /sg-run (also: page work that can run alongside /sg-run)
npx spec-gen status --plan                    # table of remaining planning work and where to continue (shown by /sg-plan before it starts; covers drift, outline, design, survey, and the outline review after catalog approval)
npx spec-gen state set init.product done      # state of the init / outline / design / survey steps
npx spec-gen log "handover" --session sg-run  # handover at the end of a session

npx spec-gen source add --type public-doc --title "User manual" --location sg-workspace/inbox/public-docs/manual.pdf
npx spec-gen source fetch SRC-003             # save the original text of a website locally
npx spec-gen code scan ../product-src         # language-agnostic structure scan (lines and estimated tokens by language and directory)
npx spec-gen code inventory                   # code units such as screens, APIs, jobs and tables (the first run also records the baseline)

npx spec-gen outline check [A-xx|root]        # shape of the outline and placement of features (each in one group, no empty group) / sections, diagrams and mentions of an overview
npx spec-gen outline summary | diff | approve [--skeleton]   # diagram and table of the outline, difference since approval, record approval (reference: outline/approved.yaml; --skeleton checks structure only)
npx spec-gen outline status | packet A-01 | stamp A-01   # state of overviews (waiting/ready/stale/current), the writer's packet, finalise after review
npx spec-gen outline diagram [A-01]           # Mermaid diagram of the outline (whole system, or one area and its features)

npx spec-gen design scaffold | list | claim   # module (M-xxx) design documents
npx spec-gen design export                    # export the tables of design documents to design.json and design/index.json (data for AI and tools)
npx spec-gen page scaffold|list|check         # scaffold, list and check pages (screens, external interfaces)
npx spec-gen page capture P-001|--all         # capture screens (Playwright; needs the URL of a test environment)
npx spec-gen page compare P-001|--all         # match images in the documents with the live screens
npx spec-gen coverage --gate design|catalog   # coverage of code units (also files, estimated tokens and units per module)
npx spec-gen drift | drift apply [--only M-001,F-012,SRC-003,outline] | drift accept   # changes in code and documents and what they affect (followup of apply: whether to finish in this session)

npx spec-gen feature scaffold | list | ready --for plan | claim --limit 3 | status F-012 approved
npx spec-gen check F-012                      # check sections, confidence labels and evidence references (files, line ranges, IDs)
npx spec-gen check F-012 --bundle             # also write an excerpt of what each claim cites (code range, document anchor, decision) to evidence-bundle.md (for the evidence reviewer)
npx spec-gen check F-012 --plan               # check the plan (references exist, amount to read)
npx spec-gen review summary F-012             # tally the reviewers' verdicts (approved / changes-requested / incomplete / stale)
npx spec-gen review plans [--approve-clean]   # list plans for approval (--approve-clean: approve those with a clean check and a passing review)
npx spec-gen review plans --sheet [--limit 10] # table for human approval (scope, issues, questions and serious findings taken from the plans)
npx spec-gen catalog plan | merge             # merge extracts with one agent or in shards / join shard results into features.yaml and assign IDs
npx spec-gen feature summary                  # summary for catalog approval (group (category without an outline) × priority, by basis, names of docs-only / code-only features)

npx spec-gen defer add --type conflict --title "Cancellation window: docs 48h / code 24h" --feature F-012
npx spec-gen decision add --title "..." --decision "..." --refs DW-004,F-012
npx spec-gen template path feature-spec       # resolve a template (workspace > custom > default)
npx spec-gen site init | sync | update        # the Astro + Starlight site (update: this version's astro.config.mjs, package.json, themes)
```

## Commands by category

| Category | Commands | Details |
|---|---|---|
| Session state | `status` `next` `paths` `state` `log` | [file-formats.md](file-formats.md) (state.yaml, sessions/) |
| Sources | `source` `code scan` `code inventory` | [file-formats.md](file-formats.md) (registry.yaml, inventory) |
| Following changes | `drift` | [architecture.md](architecture.md#42-following-changes-in-code-and-documents-drift) |
| Outline and overviews | `outline` | [architecture.md](architecture.md#43-consistency-of-the-outline-and-upper-levels-mechanical), [file-formats.md](file-formats.md) (outline.yaml) |
| Module design and coverage | `design` `coverage` | [architecture.md](architecture.md#41-coverage-of-code-units-mechanical) |
| Features | `feature` | [architecture.md](architecture.md#3-feature-lifecycle) (state transitions) |
| Open items and decisions | `defer` `decision` | [file-formats.md](file-formats.md) (deferred.yaml, decisions.md) |
| Quality gates | `check` `review` | [file-formats.md](file-formats.md) (evidence notation, review files) |
| Templates and site | `template` `site` | [customization.md](customization.md) |
| Unattended runs | `loop` | [workflow.md](workflow.md#running-unattended-spec-gen-loop) |
| Environment | `install` `doctor` | [workflow.md](workflow.md#0-installation) |

Each command is implemented in `src/commands/<command>.js` (see [developing.md](developing.md) for developers).
