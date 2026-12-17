# Mode F — overviews (roll-up: features → 大項目 → system)

The specification was cut top-down (skeleton → features); now the finished parts are rolled back up. A 大項目 overview is
written once **every feature of the 大項目 is done**, the system overview once **every 大項目 overview is current**. Each
step up is also the root-level consistency check: the writer may say only what the children say, and a reviewer
compares the overview with its children. Overviews never read code.

## Pick the targets

1. `npx spec-gen outline status --json`. Targets: the ID in `$ARGUMENTS` (`--overview A-03` / `--overview root`), else
   `pending` (大項目 that are `ready` or `stale` first; `root` only when every 大項目 is `current`). At most N per wave
   (N = `build.parallel`).
2. Nothing pending: show the table of `outline status` (waiting 大項目 with their unfinished features) and `npx spec-gen next`; stop.

## Per target (targets in parallel, each step in a single message)

1. **Packet**: `npx spec-gen outline packet <target>` (writes `packet.md` in the 大項目's folder, root: `outline/overview-packet.md`).
2. **Write**: one `sg-overview-writer` subagent per target with the target, packet path, overview path (from
   `outline status --json`: `file`) and template name (`area-overview` / `system-overview`). It runs
   `npx spec-gen outline check <target>` until 0 errors.
3. **Check** yourself: `npx spec-gen outline check <target>`. Errors → back to the writer with `check.json` (at most 2 rounds).
4. **Review**: one `sg-reviewer-consistency` subagent per target in overview mode, with the overview, packet, the outline,
   and the output path (`review.md` in the 大項目's folder, root: `outline/overview-review.md`).
5. Verdict `fail` → the writer fixes from the review (at most 2 rounds; then record the rest with
   `npx spec-gen defer add --type todo --title "..." --by sg-run` and stamp nothing).
   Verdict `pass` → `npx spec-gen outline stamp <target>` (the overview is current until a child spec or the outline changes).

## Structure findings

Writers and reviewers record `structure` DWs when the children show the skeleton is wrong (a feature that belongs to
another 中項目, a 中項目 that is really two, two 大項目 that are one). Do not restructure here: list them in the report;
`npx spec-gen next` then routes to `/sg-plan outline review`, which decides them with the human before the overviews.

## Report

| target | 大項目 | result | diagrams | review | structure DW |

`npx spec-gen log "sg-run --overview: stamped=.., failed=.., structure DW=.." --session sg-run`; next: `npx spec-gen next`
(the system overview after the last 大項目, else `/sg-publish`).
