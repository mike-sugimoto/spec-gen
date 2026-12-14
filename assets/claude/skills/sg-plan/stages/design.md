# Stage: design — module design documents (system structure)

Reading the code once by structure lets the catalog and plans start from these documents instead of re-reading code,
and the unit inventory proves mechanically that nothing was left out. You orchestrate; subagents read code.

First run `npx spec-gen design list` to see module states.

Start from the step in the arguments (`/sg-plan design <step>`), else the first unfinished step (all four done → "5. Build").
At each step start: `npx spec-gen state set design.<step> in-progress`.
To skip the module designs (e.g. small code), get the user's consent, still run Step 1 (inventory: it records the code
baseline for drift and the entry units for the coverage gates; the CLI refuses to skip it), set `outline`, `modules`
and `modules_approved` `skipped`, and point to `/clear` → `/sg-plan` (survey).

## Step 1: inventory — code units

1. `npx spec-gen code inventory`; show counts per kind (screen, route, api, job, consumer, cli, table, entity).
2. Check **implausible counts** with the user against the product brief and code map (e.g. a web app with 0 routes).
   - Missed: the framework is not in the pattern table. From the examples in `{{WS}}/sources/code/inventory.md` and
     the target code, propose a regex for `inventory.patterns` in `.spec-gen/custom/config.yaml`; add it after consent and re-run.
     ```yaml
     inventory:
       patterns:
         - { id: acme-screen, kind: screen, files: "\\.xml$", pattern: "<screen\\s+id=\"([^\"]+)\"", name_group: 1 }
     ```
   - Too many (tests, samples, generated code): propose globs **with reasons** for `{{WS}}/sources/code/scope.yaml`; add after consent.
3. On consent: `npx spec-gen state set design.inventory done`.

## Step 2: outline — feature hypothesis from the documents (outside-in)

Why here: code alone shows *how* the system is built, not *what users do with it*. Cutting modules and writing designs
with a documented list of functions in hand gives business-aligned module names and lets each design say
"documented / not in code" per function. The hypothesis is only a **hypothesis (【推定】 at best)**: the code stays the fact,
and a design must never bend a code statement to match a document.

**Skip** (`npx spec-gen state set design.outline skipped`, one line to the user) when the registry has no design-doc / public-doc /
website source: the entry units of the inventory already seed the catalog.
**Reopened by drift**: re-run only the lenses whose digests changed.

1. `npx spec-gen source list`. Lenses without a source are not run: functional-spec (design-docs), user-manual (public-docs / website),
   ui (screen specs), external-api (API specs). The code lens is **not** run here (it starts from the designs, in survey).
2. Launch one `sg-feature-extractor` per lens **in a single message**, reading digests only (no code reading), output
   `{{WS}}/survey/extracts/<lens>.md` (same format as in survey). Give `{{WS}}/sources/product-brief.md`.
3. Show one line per lens (count, concerns) → `npx spec-gen state set design.outline done`.
   Survey's extract step reuses these files and adds only the code / design lenses.

## Step 3: modules — partition

**Reopened by drift** (modules.yaml exists and some code files are in no module): do not rebuild. Tell
`sg-module-partitioner` to "add only the unassigned files from `npx spec-gen coverage` to existing or new modules;
keep existing IDs and splits". In Step 4 show only the changes and run `npx spec-gen design scaffold --refresh`.

1. Launch the `sg-module-partitioner` subagent (tell it whether `{{WS}}/survey/extracts/*.md` exist — its vocabulary hint) to write `{{WS}}/design/modules.yaml` (until `npx spec-gen coverage --gate design` passes).
2. Show its summary and the `npx spec-gen coverage` summary. For each exclusion proposed in `{{WS}}/design/partition-notes.md`,
   ask the user; add accepted ones to scope.yaml.
3. `npx spec-gen state set design.modules done`.

## Step 4: modules_approved — human approval (G1b)

1. Show modules.yaml as a table: ID / name / summary / paths / source files / **estimated tokens** / units (from "by module" in `npx spec-gen coverage`).
   Use plain words: *source file* = one analysed file, *unit* = a screen / route / job / table found inside files, *module* = one design document.
   Tokens are a rough estimate (±30%) of what one subagent must read; flag modules marked ⚠ (over budget) and say the split rationale in terms of tokens and units.
2. Ask whether any split, granularity or name should change. Have `sg-module-partitioner` apply changes; re-check `--gate design`.
3. On approval: `npx spec-gen design scaffold` (creates `design/M-xxx-slug/packet.md` with its units) →
   `npx spec-gen state set design.modules_approved done`.

## 5. Build — module designs in parallel

Read `.spec-gen/pipeline.md` and run its **Waves** with the module column.

- N: the N of `/sg-plan design run N`, else `build.parallel`.
- Tell each `sg-design-writer` the extract files (`{{WS}}/survey/extracts/*.md`) if they exist; it greps them for its module's functions.
- `check M-xxx` fails if any unit of packet.md is missing from design.md.
- Report table per wave: | ID | module | result | iteration | units described/total | 確定/推定/不明 | open DW |
- Log with `--session sg-plan` ("sg-plan design wave: ..."). If long, `/clear` → `/sg-plan` resumes (same as `/sg-plan design run`).

## Done

1. When every module is done (or blocked / needs-info waiting for `/sg-run --resolve`), show that "described in design"
   in `npx spec-gen coverage` is 100% (otherwise list the missing units and why).
2. `npx spec-gen log "sg-plan design done: modules=N, units=M" --session sg-plan`
3. Tell the user: `/clear` → `/sg-plan` for the feature catalog (survey). It starts from the design documents, not the code.
