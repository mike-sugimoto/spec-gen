# Stage: drift — absorb code and document changes

The code or the documents changed since the baseline (per-file hashes of the code when it was analyzed and of each
document when it was read). **Do not redo everything**: reopen only what the changed files affect. The CLI decides
what to reopen deterministically; you show the result and get the human's consent (HIL gate G1a).

## 1. Show the difference

Website documents change only when re-fetched. If the user says a site was updated, or it has not been fetched for a
while, suggest `npx spec-gen source fetch <ID>` first.

Run `npx spec-gen drift` and show this table (counts and a few examples, never full file lists):

| target | content | on apply |
|---|---|---|
| files | added / removed / changed | — |
| modules | modules containing changed files (status) | done → revising (update the design) |
| outside modules | new code files in no module | design `modules` and approval steps → pending |
| entry points | new / removed entry units | if the catalog is affected: survey `coverage_review` and approval → pending |
| features | features whose plan.md / spec.md citations changed (status); with git only changed line ranges (`level: line`) | done → revising, approved → planned (re-approval) |
| moved citations | same content, shifted lines (`citations`) | the CLI renumbers them (nothing reopens) |
| documents | documents whose content changed (`documents`) | back to `registered`; init `documents` → pending (re-read in `/sg-init`) |
| features citing documents | features citing a changed document via `ev:src:` | done → revising, approved → planned |
| outline (documents) | 大項目 / 中項目 whose `evidence` cites a changed document (`outline`) | outline `hypothesis` and `skeleton_approved` → pending (the human reviews the skeleton before the catalog; `outline/drift.md`) |
| catalog (documents) | a catalog exists and a document changed | survey `coverage_review` and approval → pending (docs-to-catalog again) |

Items in progress (drafting / reviewing / revising) or not started keep their status and only get a `drift.md`
(list of changed files). Say so.

## 2. Get consent

Ask whether to reopen this scope (all, part, or nothing):

- **All** → `npx spec-gen drift apply`
- **Part** (unrelated changes mixed in) → `npx spec-gen drift apply --only <list>`. The list takes module / feature /
  document (SRC-xxx) IDs and the step keywords `modules` (re-partition), `outline` (skeleton review) and `catalog`
  (update the catalog), e.g. `--only M-001,F-012,SRC-003,outline,catalog`. Tell the user that unpicked items count as "no update needed" and the baseline
  moves past them (they will not come back). An ID outside the impact makes the CLI fail without changes: show the table again.
- **Nothing** (formatting, comments, out-of-scope changes) → `npx spec-gen drift accept` (adopt the current state as the baseline).
- **No baseline** (workspace analyzed by an older version; `drift` says so): offer `drift accept` (recommended) or
  `drift apply --all` (reopen every module and feature; slow).

## 3. Report, then follow up or stop

Run the chosen `drift apply` with `--json` (its `followup` says what the reopened work needs and whether it is small).

1. Show the result as a table (modules / features to revising, steps to pending, plans needing re-approval, documents
   to re-read, items not picked with `--only`).
2. `npx spec-gen log "sg-plan drift: files=N, modules=.., features=.., steps=.." --session sg-plan`
3. Then:
   - `followup.inline: true` (small: few documents, at most one wave of module designs, no re-partition) — say so in one
     line ("このセッションで続けて <followup.work> を済ませ、/sg-run に引き渡します") and, after the user agrees, Read
     `.claude/skills/sg-plan/stages/drift-followup.md` and run it. This is the one case where a `/sg-plan` session
     continues past its stage.
   - `followup.inline: false` — say why (`followup.reason`) and stop: `/clear` → `/sg-plan` continues from the reopened
     stage (documents to re-read → `/sg-init` first → skeleton review → module partition → module designs → catalog).
     A reopened skeleton is never followed up inline: its review is a session of its own.
   - no `followup.work` — only plans / specs reopened: `/clear` → `/sg-run` (it re-approves plans and updates specs).
