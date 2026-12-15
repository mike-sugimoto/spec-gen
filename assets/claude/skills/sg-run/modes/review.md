# Mode C — re-review (`F-xxx --review [reviewer...]`)

For a spec a person edited by hand, or a done spec to look at again.

1. `npx spec-gen check <ID> --bundle` (the bundle is for the evidence reviewer). On errors, list them and ask: "Have the writer fix them first (mode B) or review as is?"
2. Move to reviewing:
   - done → `npx spec-gen feature status <ID> revising --note "re-review requested"` → `... reviewing`
     (leaving done starts a new review cycle: iteration restarts and earlier reviews are archived)
   - revising → `... reviewing`
   - reviewing → as is
3. Run pipeline Step 3 (only the named reviewers if given, else all).
4. Show `npx spec-gen review summary <ID>` as a table. approved → `feature status <ID> done`.
   changes-requested → ask "Enter the revision loop (mode B)?"
5. `npx spec-gen log "sg-run <ID> --review: <outcome>" --session sg-run`
