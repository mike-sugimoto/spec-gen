# Developing spec-gen

**English** | [日本語](../ja/developing.md)

## Repository layout

```
spec-gen/
├── bin/spec-gen.js            CLI entry point
├── src/
│   ├── cli.js                 command dispatch and help
│   ├── lib/                   args / fsutil (atomic writes, locks) / frontmatter / glob / html (HTML→MD for fetched pages)
│   │                          project (paths, settings, phase definitions, template resolution) / features (state transitions, claim)
│   │                          settings (Claude Code permissions) / env (Node, local install detection)
│   │                          inventory, inventory-patterns (extracting code units, pattern table) / snapshot (per-file hashes and diffs)
│   │                          git (line ranges for drift: recording HEAD, parsing diffs, renumbering) / docbase (baseline and change detection for documents)
│   └── commands/              install status (status / next / paths) state source fetch code coverage drift loop
│                              feature (also handles design) defer check review template site doctor (also handles self-check)
├── assets/                    what gets installed
│   ├── claude/skills/sg-*/    5 slash commands (SKILL.md + supporting files, e.g. sg-plan/stages/*.md, sg-run/modes/*.md)
│   ├── claude/agents/sg-*.md  17 subagents
│   ├── framework/             → .spec-gen/ (pipeline.md, templates, rules, README)
│   ├── workspace/             → initial contents of sg-workspace/ (existing files are not overwritten)
│   ├── site/                  → docs-site/ (spec-gen site init)
│   ├── locales/en/            English versions of the Japanese files above (same paths), terms.yaml, skills.yaml
│   ├── github/                → .github/workflows/deploy-docs.yml
│   └── claude-md-block.md     → between the markers in CLAUDE.md
├── apm.yml                    APM (Agent Package Manager) manifest
├── .apm/skills/sg-setup/      entry-point skill distributed through APM (installs the CLI and runs install)
├── test/                      node:test (e2e, parallel locks, choosing the stage, drift)
└── docs/                      en/ (primary) and ja/
```

On install, `{{WS}} {{SITE}} {{DOC_LANG}} {{COMM_LANG}} {{PROJECT}} {{VERSION}}` are replaced in the text files under `assets/` (supporting files too).
`{{feature.id}}` and the like are for templates and are not replaced by install.

### Languages

The files under `assets/` are the Japanese version. For any other `document_language`, `install` and `site init` use `assets/locales/en/` (`src/lib/locale.js`):

- **Whole files** (templates, workspace files, site files): the file with the same path under `locales/en/` replaces the Japanese one. When you change one, change the other
- **Instructions** (skills, agents, pipeline, rules, CLAUDE.md block): a single English text. The Japanese terms quoted in it are replaced using `terms.yaml`, longest first. When you quote a new section name or term, add it there
- **Skill descriptions** in the `/` menu: `skills.yaml` (follows `communication_language`)
- **Text the CLI generates**: `tr(japanese, english)` for files and tables (`document_language`), `say(japanese, english)` for what is said to the user (`communication_language`)

`npm run lint:assets` fails when Japanese is left in the English output, when markers, placeholders, heading numbers, table widths or YAML keys differ between the two versions, or when `terms.yaml` names a numbered section that no template has.

## Commands people use and how they work inside

People type only the cycle `/sg-init` → `/sg-plan` → `/sg-run` → `/sg-publish` → `/sg-plan` → … and `/sg-help`.
One command covers several stages or modes, and **the CLI decides where to start**.

```mermaid
flowchart LR
    NEXT{{"spec-gen next --json<br/>recommend() returns command and stage"}}
    NEXT -->|init| I["/sg-init<br/>product → documents → code → site → templates"]
    NEXT -->|drift / outline / design / survey| P["/sg-plan<br/>reads only stages/&lt;stage&gt;.md"]
    NEXT -->|build| R["/sg-run<br/>reads only modes/&lt;mode&gt;.md<br/>batch, single, plan, review, overview, resolve"]
    NEXT -->|publish| PB["/sg-publish"]
```

- The stage is decided by `recommend()` in `src/commands/status.js`. A skill only picks a procedure file from that `stage`
- The procedures for `/sg-plan` stages are in `assets/claude/skills/sg-plan/stages/{drift,outline,design,survey}.md`. SKILL.md only dispatches
- The procedures for `/sg-run` modes are in `assets/claude/skills/sg-run/modes/{batch,single,plan,review,overview,resolve}.md`. How a wave runs (resume, claim, checking active, stages A–D) is in `assets/framework/pipeline.md`, because it is shared with the design stage of `/sg-plan`
- `/sg-run` also enters overview mode (`--overview`) and resolve mode (`--resolve`), in that order, when run without arguments and with nothing to generate (`mode: overview` in `next --json`). It does not when given a number (`spec-gen loop` calls `/sg-run N --headless`)

## Development commands

```bash
npm install
npm test                       # tests, including e2e
npm run lint:assets            # consistency of skill/agent frontmatter and references (self-check)
node bin/spec-gen.js install --dir /tmp/try --yes   # trial installation
```

## Branches and releases

| Branch | Role |
|---|---|
| `main` | **The released version** (GitHub's default branch). The README visitors see, and an untagged `npm install -D github:mike-sugimoto/spec-gen`, come from here. Never commit to it directly |
| `develop` | Development. Everyday changes go here (for a large change, branch from `develop` and merge back when finished) |

```mermaid
flowchart LR
    F["Topic branch"] -->|merge| D["develop<br/>development"] -->|"fast-forward<br/>on release"| M["main<br/>released version"] --> T(["tag v0.x.y"])
```

To release:

1. On `develop`, raise `version` in package.json and apm.yml and the version in `.apm/skills/sg-setup/SKILL.md` (`lint:assets` detects a mismatch), confirm that `npm test` and `npm run lint:assets` pass, and commit
2. `git checkout main && git merge --ff-only develop`
3. `git tag -a v0.x.y -m "spec-gen v0.x.y"`, then `git push origin main develop v0.x.y`

The install hint shown by `doctor` (`npx spec-gen doctor`) builds `#v<version>` from `version` in package.json, so it needs no manual change.
Changes to only the README or documentation may go from `develop` to `main` without a new version (and without a tag).

## Distribution through APM

`apm install mike-sugimoto/spec-gen --target claude` copies only what is in `.apm/` into the user's `.claude/`, unchanged.
It cannot replace `{{WS}}` and the like, or set up `.spec-gen/`, permissions and CLAUDE.md, so `assets/claude/` is not distributed through APM.
Instead, only `/sg-setup` is distributed and deployment is left to `npx spec-gen install`, which keeps a single deployment path.

- Do not add skills or agents to `.apm/`. Add them to `assets/claude/`
- `/sg-setup` installs the CLI from the tag of the same version (`#v<version>`). Until that tag is pushed, that version of `/sg-setup` does not work
- To try it locally, run `apm install <path to this repository> --target claude` in an empty folder

## Guidelines for changes

- **Put whatever can be deterministic in the CLI** (state transitions, numbering, validation, aggregation, choosing the stage, diffs, generation). Skills describe when, who and what
- Keep a skill under 500 lines. Split long procedures into supporting files and refer to them from SKILL.md as `.claude/skills/<skill>/<file>.md`. Put procedures shared by several skills in `assets/framework/` (for example `pipeline.md` → `.spec-gen/pipeline.md`)
- Automatic execution of `` !`command` `` and replacement of `$ARGUMENTS` do not work in supporting files. Say explicitly "first run `npx spec-gen ...`"
- Subagents reply briefly and write deliverables to files. Protect the main session's context. One session handles one stage (one mode)
- When adding an operation that updates a shared file, use `withLock` and add a parallel test
- When the spec format changes, update `assets/framework/templates/feature-spec.md`, its English version in `assets/locales/en/`, `src/commands/check.js`, `assets/framework/rules/evidence.md`, `docs/{en,ja}/file-formats.md` and the tests together
- Documentation is maintained in English (`README.md`, `docs/en/`, primary) and Japanese (`README.ja.md`, `docs/ja/`). Update both in the same change
- Add framework-specific knowledge (how entry points and data definitions are written) only to the pattern table in `src/lib/inventory-patterns.js`. Add one example per pattern to the tests (the inventory test in `test/cli.test.js`)
- When changing what is scanned (default excluded directories and so on), keep `code scan`, `code inventory` and the snapshot (`src/lib/snapshot.js`) on the same rules; otherwise drift reports false changes
- When adding something that returns a feature or module to an earlier state automatically, follow `TRANSITIONS` in `src/lib/features.js`. Transitions out of done / blocked / needs-info start a new cycle automatically (iteration 0, previous reviews moved to `reviews/cycle-<k>/`). To start a new cycle from another state, use `setFeatureStatus(..., { newCycle: true })`
- **Write instructions in skills, agents, the pipeline and rules in English** (to save context, and so they do not depend on `communication_language` / `document_language`). Keep strings that become part of a deliverable (template headings, section names quoted in 「」, confidence labels) as they are, add them to `assets/locales/en/terms.yaml`, and set the output language with `{{DOC_LANG}}` / `{{COMM_LANG}}`. Skill descriptions are in Japanese with an English version in `assets/locales/en/skills.yaml`, because people see them in the `/` menu; agent descriptions are short and in English, because they enter the context of every session

## Adding or merging commands and stages

When adding or merging skills (for example sg-resolve → `/sg-run --resolve`, sg-outputs → `/sg-init`, sg-design / sg-survey → `/sg-plan`), update the following together.

| Target | Where |
|---|---|
| The skill and its supporting files | `assets/claude/skills/` |
| Choosing the stage, and its tests | `recommend()` in `src/commands/status.js`, `test/cli.test.js` |
| If the step names of a phase change | `PHASES` in `src/lib/project.js`, `STEP_HINT` in `src/commands/status.js` |
| Guidance text | The map in `sg-help`, `assets/claude-md-block.md`, "next: `/clear` → …" in each skill, agent descriptions |
| Rules | `assets/framework/rules/hil.md` (where people are involved), `assets/framework/pipeline.md` |
| Documentation | `README.md`, `docs/en/workflow.md`, `docs/en/architecture.md` (table of skills), `docs/en/roadmap.md`, and their Japanese versions |

A deleted skill disappears when users run `npx spec-gen install` again, based on the manifest (if they edited it, it is kept and reported).
Finally, run `npm run lint:assets` to confirm that every agent, framework file and supporting file referred to exists.

Descriptions of skills and agents are loaded into the main session in users' repositories, where Claude uses them to choose what to run.
Unneeded descriptions lead to wrong choices, so keep to the following (`lint:assets` checks them).

- Every skill has `disable-model-invocation: true` (loaded only when a person types `/sg-*`; its description does not enter the context).
- An agent's description is one line of at most 160 characters ending with `Launched only by /sg-…; not for ad-hoc requests.` Procedures go in the body.
- For a rarely used agent, first consider whether it can be a task of an existing agent that does the same kind of work
  (for example map / partition in sg-code-mapper). Keep writers and reviewers separate.

## Developing this repository with Claude Code

Development rules are in this repository's `CLAUDE.md`. For the overall design see [architecture.md](architecture.md), and for the flow of sessions see [workflow.md](workflow.md).
