# Customization

**English** | [日本語](../ja/customization.md)

`npx spec-gen install` (including running it again to update) touches only the following.

| Target | Treatment |
|---|---|
| `.spec-gen/` (except `custom/`), `.claude/skills/sg-*`, `.claude/agents/sg-*` | Overwritten by the new version. Files you edited are not overwritten; the new version is placed beside them as `*.sg-new`. Files that the new version no longer has are deleted unless you edited them |
| `CLAUDE.md` | Only between `<!-- spec-gen:start -->` and `<!-- spec-gen:end -->`. Everything else you wrote stays |
| `.claude/settings.json` / `settings.local.json` | Permission rules are only added, never removed |
| `.gitignore` | Missing lines are appended |
| `sg-workspace/` | Missing files are created (existing data is not overwritten) |
| `.spec-gen/custom/`, `docs-site/`, `.github/workflows/` | Not touched (`site init` creates `docs-site/` and the workflow only when they do not exist) |

See [manifest.json in file-formats.md](file-formats.md#spec-genmanifestjson-record-of-installed-files) for details.

## Settings

Keys in `.spec-gen/custom/config.yaml` override `.spec-gen/config.yaml`.
`.spec-gen/config.yaml` belongs to the installer and keeps only your answers to the install questions (product name, languages, folder names, permission level, parallelism). Any other key in it is dropped on every update so that the new version's defaults apply (including, for example, a `plan.approval: manual` written by an older version). To keep a value that differs from the default, put it in the custom file.

```yaml
project:
  name: Foo                   # used for the site title, etc.
communication_language: English   # language of the conversation
document_language: English        # language of the generated specs
build:
  parallel: 4                 # features processed at once by /sg-run
  max_iterations: 3           # limit of review → fix rounds
  reviewers: [evidence, completeness, consistency]
  reviewers_by_priority:      # reviewers per priority (scaffold writes them to `reviewers` in plan.md). P0/P1 use `reviewers`
    P2: [evidence, completeness]
    P3: [evidence, completeness]
  drift_reviewers: [evidence] # reviewers for features reopened by drift after done
  carry_over_passes: true     # do not rerun a reviewer that passed earlier in the same cycle…
  always_review: [evidence]   # …except these, which always run
  lease_minutes: 30           # a feature whose state changed within this time may be in use by another session (active)
design:
  reviewers: [evidence, consistency]   # reviewers of module designs (completeness is checked per unit by check M-xxx)
coverage:
  min_entry_coverage: 1.0     # share of entry units that must map to a feature (exclude the rest with a reason in scope.yaml)
inventory:
  patterns:                   # add entry points and data definitions of frameworks not in the pattern table
    - { id: acme-screen, kind: screen, files: "\\.xml$", pattern: "<screen\\s+id=\"([^\"]+)\"", name_group: 1 }
  disable: [react-router]     # turn off built-in patterns with many false positives (the id is in the pattern column of inventory.md)
plan:
  review: auto                # sg-plan-reviewer before approval. auto: skip small clean plans (at most 1 module, at most half the reading budget) / true: all / false: none
  approval: auto              # auto: approve plans with 0 check errors and a passing (or unneeded) review; people see only the rest / manual: people approve all (unattended runs always use auto)
  max_read_files: 20          # above this many files to read, check --plan suggests splitting
  max_read_tokens: 40000      # estimated tokens of code to read (a line range counts only its lines; ±30%; 0 disables). Above this, splitting is suggested and the plan is not approved automatically
sources:
  fetch_max_pages: 30         # maximum number of web pages saved by source fetch
survey:
  lenses: [functional-spec, user-manual, ui, external-api, code, batch]   # you can add viewpoints
  coverage_reviewers: [docs-to-catalog, cross-check, structure]   # entry coverage is checked by coverage --gate catalog, placement by outline check
  merge_max_tokens: 60000     # above this many estimated tokens of extracts, merging is split into parallel shards (catalog plan)
outline:
  max_groups_per_area: 8        # above this many groups in an area, outline check suggests splitting
  max_features_per_group: 12    # above this many features in a group, outline check suggests splitting
drift:
  inline: true                # for a small drift, continue in the same session through re-reading, module designs and the catalog
  inline_max_documents: 5     # above this many documents to re-read, go stage by stage (/sg-init → /sg-plan)
  inline_max_modules: 0       # 0 = build.parallel (one wave). Above this many modules to update, go stage by stage
loop:                         # defaults for spec-gen loop (unattended). Command-line options win
  max_runs: 20
  max_minutes: 480
  max_cost_usd: 0             # 0 = no limit
  run_timeout_minutes: 120
  claude: claude              # the Claude Code executable to start
  claude_args: ["--model", "sonnet"]
labels:                       # text of the confidence labels (the defaults follow document_language)
  confirmed: "[OK]"
  inferred: "[Assumed]"
  gap: "[Open]"
site:
  site_url: https://acme.github.io
  base: /foo-spec
  code_base_url: https://github.com/acme/foo/blob/main
  include_drafts: false
  theme: notes                # notes | modern | default | corporate | print | docs-site/themes/<name>.css
```

`labels` adds labels the CLI recognises; the built-in ones keep working. The templates and the rules given to the agents (`.spec-gen/rules/evidence.md`) name the built-in labels, so if you change `labels`, change those as well.

Settings for screen capture (`spec-gen page capture`, which uses the optional Playwright):

```yaml
capture:
  base_url: http://localhost:3000   # URL of a test environment (do not capture production data)
  viewport: { width: 1280, height: 800 }
  full_page: true
  wait_ms: 500
  storage_state: .spec-gen/custom/auth.json   # logged-in session (not in git). Create it with `npx playwright codegen --save-storage=<file> <url>`
  require_screenshots: true          # page check reports an error when a screen page has no capture
```

Install Playwright in the spec repository with `npm i -D playwright && npx playwright install chromium` (`doctor` shows whether it is present).

`paths.workspace` / `paths.site` (defaults `sg-workspace` / `docs-site`) are set at install time. To change them later, move the folder, run `npx spec-gen install` again **without** `--yes`, and answer with the new folder name (`--yes` would keep the previous setting; the permission `Edit(/<workspace>/**)` is also added for the new name).
Site settings (`site.*`) and templates can be settled in conversation in the site and templates steps of `/sg-init`.

## Language

| Setting | What follows it |
|---|---|
| `document_language` | Templates, confidence labels, section names quoted in skills, agents and rules, initial workspace files, tables and notes the CLI writes, the site |
| `communication_language` | The conversation, the reasons shown by `next` and `status`, the skill descriptions in the `/` menu |

Japanese uses the Japanese set, and every other language the English one. Agents always write in the language you set.

To switch an existing workspace, run `npx spec-gen install --yes --lang <language>` (or set the two keys in the custom file and run `npx spec-gen install`).

- Specs already written stay as they are and stay valid: the built-in labels of both languages are always recognised, and the CLI finds sections by marker, not by heading
- Files that already exist in `sg-workspace/` and `docs-site/` are not replaced (for example `outputs/how-to-read.md` and `glossary.md`). To get the new version of one, delete it and run install again
- Templates of your own are used as they are

## Templates

Resolution order: `sg-workspace/outputs/templates/` → `.spec-gen/custom/templates/` → `.spec-gen/templates/`

- Specific to a project → `outputs/templates/`
- Standard for an organisation (shared by several projects) → `.spec-gen/custom/templates/` (distribute the folder internally)

If you write your own `feature-spec.md`, put a `<!-- sg:section id="..." required claims -->` marker directly before each section.
We strongly recommend keeping sections equivalent to "Differences between documents and code", "Open items" and "Evidence list".

The default templates come in English and Japanese. For another language you can translate the headings of `feature-spec.md`: the CLI finds spec sections by their markers (`id`), so they only have to stay.
Text in the form `(TODO: ...)` (Japanese: `（…）`) is guidance, which `check` counts as missing content.
In the plan template the CLI finds sections by number (`## 2.`, `## 3.` and so on), so keep the numbers. `design export` uses the column names of `module-design.md` as keys, so do not rename those midway.

## Adding a reviewer

1. Create `.claude/agents/sg-reviewer-<name>.md` (copy an existing reviewer). Examples: `security` (authorisation, input validation), `ops` (operation, behaviour on failure)
2. Add `<name>` to `build.reviewers` (functional specs) or `design.reviewers` (module designs) in `.spec-gen/custom/config.yaml`
3. To apply it to existing features or modules, also update `reviewers` in the frontmatter of plan.md / packet.md (newly scaffolded ones get it automatically)

The pipeline launches `sg-reviewer-<name>` from the names in `reviewers` and tallies `reviews/<name>-itN.md`.

## Handling changes in code and documents (drift)

If code or documents changed since the last analysis, `/sg-plan` in the next cycle reopens only what is affected ([2.0 in workflow.md](workflow.md#20-drift-stage--reflecting-changes-in-code-and-documents-from-the-second-cycle)).

- **Files that should not count as changes** (generated code, build output, tests and so on): exclude them with a reason in `sources/code/scope.yaml`, on an entry without `kinds`. Excluded files are also left out of coverage, and changing them is not drift (an entry with `kinds` excludes only units, so file changes still count)
- **Changes that need no review** (formatting or comments only): choose `drift accept` in the drift stage to advance the baseline without reopening anything
- **Reviewing only part**: `drift apply --only M-001,F-012,catalog` selects the modules, features and steps (`modules` / `catalog`) to reopen
- **Redoing everything** (for example after a large refactoring): `npx spec-gen drift apply --all`
- **Keep the target code in a git working tree and commit before analysing it.** Drift then works per line, and only features whose evidence lines changed are reopened. Files that were uncommitted at analysis time are compared per file in the next drift
- **Documents** are compared at the location where they were registered. Overwrite a file with its new version and the next `/sg-plan` suggests re-reading it (if you put it elsewhere, change the location with `source set <ID> --location <path>`)
- **Websites** are not fetched again automatically. To reflect an update, run `npx spec-gen source fetch <ID>` and then `/sg-plan`
- Directories that are not scanned by default (`node_modules`, `dist`, `build`, `target`, dot directories and so on) are in the CLI's data table (`src/commands/code.js`), shared by the inventory and the baseline

## Changing a skill's procedure

You can edit `.claude/skills/sg-*/` directly (updates protect your edits with `*.sg-new`). `/sg-plan` keeps the procedure for each stage in supporting files,
`.claude/skills/sg-plan/stages/{drift,outline,design,survey}.md`, so to change only how the catalog is built, for example, edit just `stages/survey.md`. `/sg-run` is likewise split into `.claude/skills/sg-run/modes/{batch,single,plan,review,overview,resolve}.md`.
The shared generation pipeline (how a wave runs, and writer → mechanical check → review → fix) is `.spec-gen/pipeline.md`.
The instructions are in English; the languages of deliverables and conversation come from `document_language` / `communication_language`.

## Themes

Add `docs-site/themes/<name>.css`, set `site.theme: <name>` and run `npx spec-gen site sync`.
Make individual adjustments in `docs-site/src/styles/custom.css` (spec-gen does not touch it).
`notes` (the default) is a clear-blue tech style: deep navy × bright blue in dark mode and white × deep blue in light mode, the Inter + Noto Sans JP web fonts, a wide centred body, a circuit-board background behind page titles, blue callouts and draw.io-style diagrams (blue boxes, yellow decisions, green data stores, edges at right angles).
`modern` has the colours, spacing, sidebar, tables and code blocks of a generic technical documentation site.
Built-in themes added in a newer spec-gen are used even if `docs-site/themes/` has no copy of them; a copy there wins.
Mermaid sizing (natural size, wide diagrams scroll, click for full screen) is shared by all themes and applied on every `site sync`. Pages have no "previous / next" links; readers move with the sidebar and the table of contents.

A theme can ask for two things outside CSS with `@sg` lines in a comment. `site sync` copies them into `docs-site/sg-site.json`, and `astro.config.mjs` uses them:

| Line | Effect |
|---|---|
| `@sg fonts <stylesheet URL>` | Loads the web fonts in `<head>` |
| `@sg color-scheme dark` (or `light`) | The mode a first-time visitor sees (`notes`: dark). A visitor's own choice in the theme menu, "Auto" included, wins. Without it, the device setting decides |
| `@sg diagrams drawio` | Renders Mermaid once with the neutral `base` theme and orthogonal ELK edges (`@mermaid-js/layout-elk`); the theme's CSS colours the diagrams for light and dark mode. Without it, Mermaid's own light/dark themes are used |

### Updating a site made with an older version

`npx spec-gen install` (an update) and `npx spec-gen site update` bring the site's spec-gen files — `astro.config.mjs`, `package.json`, `README.md`, `src/content.config.ts` and the built-in `themes/*.css` — to the installed version. Then run `npm install` in the site folder (when `package.json` changed) and `npx spec-gen site sync`.

- A file is replaced only if it is as spec-gen wrote it. spec-gen records what it wrote in `docs-site/.sg-files.json` (commit it); a site from v0.8.1 or earlier has no record, and its files are compared with every version spec-gen shipped.
- A file you changed is kept. If spec-gen's version changed too, the new one is saved beside it as `*.sg-new` for you to merge.
- `src/styles/custom.css` is yours and never touched; `sg-site.json`, `src/styles/theme.css` and the pages are regenerated by `site sync`.
- `.spec-gen/custom/config.yaml` is yours too. If it sets `site.theme` (for example `modern`, which `/sg-init` used to write), that theme stays; the update says so. Remove the line, or set `notes`, for the new look.

## Permissions (fewer prompts)

`install` sets Claude Code permissions. With `permissions.level` (or `install --permissions`) at `standard`, the default, **read-only** commands such as `ls`, `find`, `grep`, `wc`, `cat`, `git log` and `git diff` are also allowed, so that analysing code does not ask for approval each time. Commands that write, delete or execute are not allowed. `minimal` covers only what spec-gen itself needs.

Permission rules alone still leave prompts for commands with loops, shell variables, `sed`, here-documents and so on. spec-gen therefore does three more things, with nothing extra to install.

| Mechanism | What it does |
|---|---|
| Instructions to agents (`.spec-gen/rules/shell.md`) | Read with Read, create with Write, change with Edit. The shell is only for `npx spec-gen`, converters and simple read commands. The target code is never run |
| Send-back hook (PreToolUse in `.claude/settings.json` → `spec-gen hook bash`) | **For `sg-*` subagents only**, a command likely to trigger a prompt is not run but sent back with an alternative. **It only sends back and never allows anything** (a missed case becomes an ordinary prompt). It does not affect the main conversation |
| Sources outside the repository | `source add` also registers the folder in `additionalDirectories` (reading does not prompt) and as a deny for `Edit` (no changes), in `.claude/settings.local.json` |

To do without the hook, put `permissions: { bash_guard: false }` in `.spec-gen/custom/config.yaml` and run `npx spec-gen install` again. The hook calls the local dependency (`node_modules/spec-gen`).
`rm`, `npm install`, access to new websites and so on still ask for confirmation.

### If there are still too many prompts: the sandbox (optional)

With Claude Code's sandbox (isolation at OS level), Bash inside the sandbox runs without prompts. On Linux / WSL2 it needs `bubblewrap` and `socat`, so spec-gen does not set it up automatically.
Example for `.claude/settings.local.json` (replace `<target-code>`). For details, see [sandboxing in Claude Code](https://code.claude.com/docs/en/sandboxing).

```json
{
  "sandbox": {
    "enabled": true,
    "autoAllowBashIfSandboxed": true,
    "failIfUnavailable": true,
    "filesystem": { "denyWrite": ["./<target-code>"], "denyRead": ["~/.ssh", "~/.aws"] }
  }
}
```

## Models

A subagent's model is set by `model:` in `.claude/agents/sg-*.md`. By default, agents that write the deliverables themselves or decide structure use
the same model as the main session (`inherit`), and agents with a fixed scope that run in large numbers in parallel use `sonnet`.

| `model:` | Agents | Reason |
|---|---|---|
| `inherit` | sg-spec-writer, sg-design-writer, sg-overview-writer, sg-outline-architect, sg-code-mapper, sg-catalog-integrator, sg-page-mapper, sg-coverage-reviewer, sg-reviewer-consistency | Write the final deliverables, or judge overall structure and coverage |
| `sonnet` | sg-source-reader, sg-feature-extractor, sg-planner, sg-plan-reviewer, sg-page-writer, sg-page-reviewer, sg-reviewer-evidence, sg-reviewer-completeness | Reading, extraction and comparison with a fixed scope per item, in large numbers (reviewed at a later stage) |

Giving reviewers a different model from the writers also brings a different perspective. To use one model for everything, change `model:` to
`inherit` (or `opus` / `sonnet`). Files you change are not overwritten by updates; the new version is placed beside them as `*.sg-new`.
`claude_args: ["--model", "sonnet"]` sets the model of the main session, so it affects only the `inherit` agents.
