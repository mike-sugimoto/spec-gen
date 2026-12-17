# Evidence & confidence rules (all agents MUST follow)

The single most important rule of spec-gen: **code is the fact, documents are hypotheses.**
Every statement in a spec is a *claim* that carries a confidence label and evidence.

## Confidence labels

| Label | Meaning | Required evidence |
|---|---|---|
| 【確定】 | Verified by reading the code (or runtime output) | at least one `ev:code:` or `ev:run:` on the same line |
| 【推定】 | Inferred from names, documents or context; may be wrong | at least one `ev:` ref (any kind) |
| 【不明】 | Cannot be determined from available material | a deferred item `DW-xxx` (create with `npx spec-gen defer add`) |

Labels are configurable in `.spec-gen/config.yaml` (`labels:`). Use the configured strings exactly.

## Evidence reference syntax (inline code, machine-checked)

```
`ev:code:<path>#L<start>-L<end>`     path is relative to a registered code root
`ev:code:SRC-004/<path>#L10`         explicit code root when several are registered
`ev:src:SRC-003#<anchor>`            a registered document; anchor from its digest
`ev:decision:DEC-002`                a human decision in decisions.md
`ev:run:<trace-or-log-id>`           runtime observation (log, trace, test run)
`ev:run:shot:<file>`                  in a page spec: a capture in that page's shots/ folder (what is visible on screen)
```

Code roots: `npx spec-gen paths --json` → `code_roots` gives each code source's path **on this machine**
(the registry location, or a local override set with `npx spec-gen source locate`). Open `ev:code:` files relative to it.
Never write machine-specific absolute paths into specs or plans — always cite relative to the code root.

Module design documents (`design/M-xxx-*/design.md`) follow exactly the same claim and evidence rules.
They are maps for later work, not evidence by themselves: a feature spec may *use* a design to find code,
but a 【確定】 claim in a feature spec must still cite the code (`ev:code:`), opened and read by the writer.

`npx spec-gen check <F-ID>` verifies that files exist, line ranges are inside the file,
source/decision/deferred IDs exist, every claim line is labeled, and 【確定】 has code evidence.

## Diagrams and overviews

- A Mermaid diagram is not a claim and carries no label. Every step, state or relation it shows must also be a labeled
  claim elsewhere in the same document; reviewers fail a diagram that says more than the claims.
- 大項目 / system overviews (`outline/**/overview.md`) summarize reviewed feature specs. They cite **features** (F-xxx) and
  大項目 (A-xx) by ID instead of code; an `ev:` ref in them must still resolve. They add no behavior of their own.

## How to cite

- Cite the **narrowest** line range that proves the claim (a function, a condition, a query) — not a whole file.
- Open the file and look at the lines before citing. Never cite from memory or from a file name.
- When documents and code disagree, write what the **code** does as 【確定】, write the document's statement
  in the 「資料とコードの差分」 section, and do not "fix" either one. If the right behavior is a business
  decision, record `npx spec-gen defer add --type conflict ...`.
- Do not upgrade 【推定】 to 【確定】 because "it is probably right". Only evidence upgrades a label.
- Quote at most a short identifier/condition from code or documents. Do not copy long passages.
