# Mode D — resolve human decisions (HIL gate G4)

Read `.spec-gen/rules/hil.md` first. Ask one item at a time, each with a decision package.
DW items from any phase (init / outline / design / survey / plan / run) are in scope.

1. Collect: `npx spec-gen defer list --status open`, `npx spec-gen feature list --status needs-info`,
   `npx spec-gen feature list --status blocked`.
2. Target: the DW-xxx / F-xxx in the arguments, else up to 10 items in this order:
   conflicts touching P0/P1 features → blocked features → needs-info features → structure → other question / gap / todo.
   Ask whether items for the same person (business owner, previous team, developer) may be grouped.
3. Decision package per item (open only the evidence needed; never paste long source text):
   - the problem (1–2 sentences)
   - evidence: the document side `ev:src:...` and the code side `ev:code:...`, in brief
   - 2–3 options, and how the spec would read under each
   - your recommendation and why
4. Record the answer:
   - decision: `npx spec-gen decision add --title "..." --decision "..." --rationale "..." --by human --refs "DW-xxx,F-xxx"`
   - resolved: `npx spec-gen defer resolve DW-xxx --resolution "..." --decision DEC-xxx`
   - cannot decide now: keep it open; record the user's note (a related `defer add` is fine)
4a. A `structure` decision (the outline changes: move a feature, split / merge / add a 中項目 or 大項目; usually settled by
   `/sg-plan outline review`, which `next` offers first — decide them here only when the user picks them): launch the
   `sg-outline-architect` subagent (mode: revise) with the decision; it moves the affected features and runs
   `npx spec-gen outline check`. Then `npx spec-gen outline approve`. Overviews of the touched 大項目 become stale by
   themselves (`outline status`); a moved feature whose spec must change (its 位置づけ / scope) is reopened in step 5.
5. Reopen affected features (reason in `--note`; leaving done / blocked / needs-info starts a new review cycle):
   - needs-info → `planned` (plan must change) or `approved` (can be written as is)
   - blocked → `approved` (regenerate with the decision)
   - done whose content the decision changes → `revising` (the next `/sg-run` fixes it)
6. Show the results as a table; `npx spec-gen log "sg-run --resolve: resolved=N, reopened=F-..." --session sg-run`.
   Show `npx spec-gen next` as the next step (reopened features are built by `/clear` → `/sg-run`).
