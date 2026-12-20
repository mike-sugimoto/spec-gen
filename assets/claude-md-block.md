## spec-gen (specs generated from code and existing documents)

This repository uses spec-gen {{VERSION}} to write the specifications of "{{PROJECT}}".

- Language: talk to the user in {{COMM_LANG}}; write every generated file (specs, designs, digests, plans, reviews, DW / DEC titles, log lines) in {{DOC_LANG}}.
- Phases: `/sg-init` (sources and site / template setup) → `/sg-plan` (stage chosen from the state: drift when code or documents changed → module designs → feature catalog) → `/sg-run` (makes the per-feature plan first when it is missing, then builds; `/sg-run --plan` plans only, `/sg-run F-xxx` for one feature; enters the resolve mode when nothing is buildable, explicitly `/sg-run --resolve`) → `/sg-publish` → next cycle `/sg-plan`. `/sg-help` shows where we are; when the user asks where we are or what is next, run `npx spec-gen status` and answer from it.
- Many approved features: the user may run `npx spec-gen loop` in a terminal (outside Claude Code) to repeat `/sg-run` headless in fresh sessions. Never start loop from inside Claude Code.
- **All state is in files** (`{{WS}}/`), never in conversation memory. Every skill starts from `npx spec-gen status`.
- One session = one phase step (or one batch). At the end write a handoff with `npx spec-gen log "..."` and tell the user to `/clear` and run the next command.
- Subagents (`sg-*`) read documents and source code, and are launched only as the `/sg-*` procedures say (never for ad-hoc requests). The main session orchestrates and talks to the human; it does not load source text or code in bulk.
- Shared files (registry, deferred, decisions, item status, state, code / document baselines) change **only through `npx spec-gen` commands** (locked for parallel agents).
- Evidence and confidence: `.spec-gen/rules/evidence.md` (code = fact, documents = hypotheses; 【確定】【推定】【不明】 with `ev:` refs).
- Writing: `.spec-gen/rules/writing.md` / context: `.spec-gen/rules/context.md` / human gates: `.spec-gen/rules/hil.md`.
- Shell: read and write with the file tools; no loops, variables, file redirects or scripts (`.spec-gen/rules/shell.md`).
- The target source code is **read-only**. Never change it to write specs.
