# Drift follow-up — finish the reopened work in this session (small drift)

Read by the drift stage when `npx spec-gen drift apply --json` says `followup.inline: true` (few documents, at most one
wave of module designs, no re-partition), and by `/sg-init` (section A) when documents were reopened by drift.
The CLI decided the size; you only run the steps it lists, in the order `next` gives.

## Driver

Repeat: run `npx spec-gen next --json` and act on it.

| `next` says | do |
|---|---|
| `stage: init`, `step: documents` | A. Re-read documents |
| `stage: design`, `step: run` | B. Module designs |
| `stage: survey`, `step: coverage_review` or `catalog_approved` | C. Catalog |
| `stage: build` / `publish` | Done (below) |
| anything else (`drift` again, `outline`, `design` `modules`, `init` other steps) | stop: log, then "`/clear` → `/sg-plan`" (the stage files take over) |

If the conversation grows long, stop at a step boundary with a log line; `/clear` → `/sg-plan` resumes from the state
(the stages pick up the same work one session each).

## A. Re-read documents

Changed documents are back in `registered` with the note `content changed, re-read`. Do not ask for new documents.

1. `npx spec-gen source list`; launch one `sg-source-reader` subagent per `registered` source **in a single message**
   (at most 5 at a time). Give: source ID, location, type, product brief path, output `digestPath` of
   `npx spec-gen source show <ID>` (the digest is overwritten; `source set <ID> --status digested` records the new baseline).
2. Show per document **what changed since the previous digest** (functions / rules added, changed, removed).
3. On consent: `npx spec-gen source set <ID> --status confirmed` for each → `npx spec-gen state set init.documents done`.

## B. Module designs

Read `.spec-gen/pipeline.md` and run **one** wave with the module column for the modules in `revising` / `approved`
(`npx spec-gen design ready --for resume --json`, then `design claim`). Writers get `drift.md` (the Resume table says so);
tell each the extract files (`{{WS}}/survey/extracts/*.md`) if they exist. Report: | ID | module | result | iteration | open DW |.

## C. Catalog

Read the "Reopened by drift" paragraph of Step 3 and Step 4 in `.claude/skills/sg-plan/stages/survey.md` and run them
(the light procedure: `coverage --gate catalog` and the integrator for new / removed entry points, one docs-to-catalog
reviewer for changed documents; approval shows only added / changed features; `feature scaffold` for new ones).
If the approval brings up larger changes (re-merge, many new features), stop after C and say `/clear` → `/sg-plan`.

## Done

1. `npx spec-gen log "sg-plan drift follow-up: documents=.., modules=.., catalog=yes|no" --session sg-plan`
2. Tell the user: `/clear` → `/sg-run` re-approves the plans that went back to planned and updates the reopened specs
   (`followup.then_run` of the apply output: replanned / revising).
