# Mode B — one feature (`F-xxx`)

1. `npx spec-gen feature show <ID>`; pick the start from the pipeline's Resume table.
   - drafting / reviewing / revising and `npx spec-gen feature ready --for resume` says `active: true` → ask whether another session is working on it;
     `active: false` → take it without asking: `npx spec-gen feature claim <ID>` (`skipped` → another session took it: stop)
   - identified / planned → Read `.claude/skills/sg-run/modes/plan.md` and run it for this feature (create the plan if
     missing, review it, approve it — when it is not approved automatically, show its sheet row and ask), then continue below. Not approved → stop.
   - done → "Re-review it?" If yes: Read `.claude/skills/sg-run/modes/review.md`
   - blocked / needs-info → explain, ask "Decide it now?" If yes: Read `.claude/skills/sg-run/modes/resolve.md` (target: this feature)
2. Run pipeline Steps 1–4. **Report each step in 2–3 lines.** On `changes-requested`, show the summary of findings
   before revising so the user can add direction (pass it to the writer).
3. Final report: status, iterations, label counts (`stats` in check.json), open DW.
4. `npx spec-gen log "sg-run <ID>: <status> it<N>" --session sg-run`; suggest the next item from `npx spec-gen next`.
