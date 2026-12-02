# Mode A — batch (parallel waves)

## Parameters

- N (items per wave): the first number in `$ARGUMENTS`, else `build.parallel` in `.spec-gen/config.yaml` (default 3).
- K (waves): `--waves K` (default 1). After each wave, summarize and decide whether to continue.
- `--headless`: started by `spec-gen loop` as `claude -p "/sg-run N --headless"`. Nobody is watching, so **never ask
  a question**: skip active items with `--skip-active`, run exactly one wave, turn anything that needs a human into
  blocked / needs-info + DW and move on, and end with the table and the log line.

## Waves

Run "Waves" in `.spec-gen/pipeline.md` with the feature column.

- If Waves 1 finds nothing to build: when started with no arguments and human decisions are pending
  (needs-info / blocked features or open DW items in the status above), Read `.claude/skills/sg-run/modes/resolve.md`
  and continue there. Otherwise show `npx spec-gen next` and stop.
- Report table per wave: | ID | feature | result | iteration | 確定/推定/不明 | open DW |
- Log: `npx spec-gen log "sg-run wave: done=.. blocked=.. needs-info=.." --session sg-run`

## Continue or stop

- After K waves, or when this session has grown long, stop: tell the user "`/clear` → `/sg-run` continues from the files".
- If blocked / needs-info items exist, tell the user that `/sg-run` enters the resolve mode once nothing is buildable
  (`/sg-run --resolve` to decide right away).
