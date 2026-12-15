# Context discipline (how spec-gen keeps every session inside the context window)

1. **State lives in files, never in the conversation.** Each /sg-* skill starts by reading
   `npx spec-gen status` and the files it names. A fresh session must be able to continue the work.
2. **One session = one stage or mode (steps inside it may continue; one wave batch at a time; a small drift that the CLI marks `inline` is followed up in its own session).** At the end of a skill: update state with the CLI,
   write a handoff line with `npx spec-gen log "..."`, and tell the user to run `/clear` and the next command.
3. **The main session orchestrates; subagents read.** Raw documents and source code are read by subagents.
   They write their full results to files and return only a short summary (≤ 15 lines) + file paths.
4. **Packets, not exploration.** Writers get a bounded reading list (the plan's 「読むべきコード」).
   If a writer needs much more than that, it stops and reports — the feature is too big and should be split.
5. **Shared files are written through the CLI.** registry, deferred, decisions, feature status and state are
   updated only with `npx spec-gen ...` commands (they lock files, so parallel agents never collide).
   An agent writes directly only inside its own output folder (e.g. `features/F-012-*/`).
6. **Fail small.** If a step fails, only that feature/step is redone. Never restart a whole phase.
