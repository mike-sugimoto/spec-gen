# Mode A — batch (parallel waves)

## Parameters

- N (items per wave): the first number in `$ARGUMENTS`, else `build.parallel` in `.spec-gen/config.yaml` (default 3).
- K (waves): `--waves K` (default 1). After each wave, summarize and decide whether to continue.
- `--headless`: started by `spec-gen loop` as `claude -p "/sg-run N --headless"`. Nobody is watching, so **never ask
  a question**: skip active items with `--skip-active`, run exactly one wave, turn anything that needs a human into
  blocked / needs-info + DW and move on, and end with the table and the log line.

## Waves

Each wave starts with **Stage 0 — plans**, then runs "Waves" in `.spec-gen/pipeline.md` with the feature column.

- **Stage 0**: count features that are `identified` (no plan) and `planned` (waiting for approval) in the status above.
  If any exist, Read `.claude/skills/sg-run/modes/plan.md` and run it with L = N − the approved features that can be
  built now (`npx spec-gen feature ready --for build --json`). Plan just in time: a wave never plans far ahead of what it builds.
  Nothing to plan or approve → skip. Stage 0 may approve nothing (plans left for a human and the user declines): continue with what is approved.

- If Stage 0 and Waves 1 find nothing to do and the session was started with no arguments: when `npx spec-gen next --json`
  has `mode: overview` (finished 大項目 to roll up), Read `.claude/skills/sg-run/modes/overview.md` and continue there;
  else when human decisions are pending (needs-info / blocked features or open DW items in the status above), Read
  `.claude/skills/sg-run/modes/resolve.md` and continue there. Otherwise show `npx spec-gen next` and stop.
- At the end, if `npx spec-gen next --json` has `also` (pages left), mention it in one line: `/sg-plan` continues them
  in another session. Headless: do not mention it.
- Report table per wave: | ID | feature | result | iteration | 確定/推定/不明 | open DW |
- Add a line with the Stage 0 result: planned / approved / waiting for a human.
- Log: `npx spec-gen log "sg-run wave: done=.. blocked=.. needs-info=.." --session sg-run`

## Continue or stop

- After K waves, or when this session has grown long, stop: tell the user "`/clear` → `/sg-run` continues from the files".
- If blocked / needs-info items exist, tell the user that `/sg-run` enters the resolve mode once nothing is buildable
  (`/sg-run --resolve` to decide right away).
