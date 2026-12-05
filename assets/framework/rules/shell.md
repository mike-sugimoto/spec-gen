# Shell use (avoid permission prompts)

Parallel and headless runs stall on every permission prompt. Prefer the file tools; use the shell only for
`npx spec-gen ...`, the document converters and simple read-only commands.

| Need | Do |
|---|---|
| read a file or a line range | `Read` (offset / limit). Several files = several `Read` calls in one message |
| search | `Grep` / `Glob`; if unavailable, one `grep -rn` / `find` / `ls` command with absolute paths and quoted patterns |
| create a file | `Write` — never `>`, `>>`, `tee` or a here-document |
| change a file | `Edit` — never `sed`, `awk`, `python` |
| several items | one simple command each — no `for` / `while`, `xargs`, shell variables or `$(...)` |
| behaviour of the target code | read it. **Never execute it** (`node`, `python`, test runners) |

Do not `cd` first and do not chain commands. Text containing `$` or backticks goes in single quotes.
In `sg-*` subagents a PreToolUse hook (`spec-gen hook bash`) sends commands that break these rules back
with the alternative: follow it, do not try to get around it.
