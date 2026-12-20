---
module: "{{module.id}}"
title: "{{module.title}}"
template: module-design@2
---

# {{module.id}} {{module.title}}

<!--
spec-gen module (system-structure) detailed design template (default).
Two readers: a developer (reads the prose and the diagrams) and an AI agent (reads the tables as data —
`spec-gen design export` turns them into design.json / design/index.json). So:
- Keep the table columns exactly as given, one item per row; never merge cells, never move an ID into prose.
- IDs in their own column: units `U-xxxxxxxx`, modules `M-xxx`, features `F-xxx`, groups `A-xx-yy`. Names in backticks.
Same machine-checked rules as the feature spec:
- Replace every `(TODO: ...)` with content; `spec-gen check` treats what is left as missing.
- Keep every `<!-- sg:section ... -->` marker. `required` sections must not be empty ("N/A (reason)" if nothing applies).
  `diagram` sections need a Mermaid diagram.
- `claims` sections: each top-level bullet / table row carries [Confirmed]+`ev:code:` / [Inferred]+`ev:` / [Unknown]+DW-xxx.
- Every unit listed in packet.md (screens, routes, jobs, tables, ...) must appear in this document:
  cite it with `ev:code:` on its line, or write its unit id (U-xxxxxxxx), or its name in backticks.
  `npx spec-gen check {{module.id}}` lists the units that are still missing.
- Replace this template: put your own module-design.md in {{WS}}/outputs/templates/ (same markers).
-->

<!-- sg:section id="overview" required -->
## 1. Overview and responsibilities

> Related groups: {{module.outline}}

(TODO: what this module is responsible for, in 2–4 sentences: which users and business it supports, its place in the system)

<!-- sg:section id="structure" required claims -->
## 2. Structure

| Component (directory / package / main class or function) | Kind | Role | Confidence, evidence |
|---|---|---|---|

<!-- sg:section id="entries" required claims -->
## 3. Entry points (screens, APIs, jobs, message consumers, CLI)

<!-- List every entry unit of packet.md (one unit per row). Feature extraction (survey stage of /sg-plan) starts from this table -->

| Unit | Kind | Entry point | What it does | Group | Confidence, evidence |
|---|---|---|---|---|---|

<!-- sg:section id="interfaces" required claims -->
## 4. Public interfaces (called from other modules)

| Interface | Kind (function / API / event / shared table) | Callers | Input → output | Confidence, evidence |
|---|---|---|---|---|

<!-- sg:section id="data" required claims -->
## 5. Data (tables, entities, files)

| Data | Kind (table / entity / file) | Operation (C/R/U/D) | Main fields, constraints | Confidence, evidence |
|---|---|---|---|---|

<!-- sg:section id="flows" required diagram -->
## 6. Main processing flows

(TODO: 2–5 representative flows as Mermaid sequence diagrams or flowcharts, without colors or styles. Below each, one line with the entry points (unit IDs) involved)

<!-- sg:section id="dependencies" required claims -->
## 7. Dependencies

| Depends on (M-xxx / external system / main library) | Kind | Purpose | Confidence, evidence |
|---|---|---|---|

<!-- sg:section id="crosscutting" claims -->
## 8. Cross-cutting mechanisms (authentication, authorization, transactions, error handling, logs, settings)

- (TODO: only those at work in this module. "N/A (reason)" if none)

<!-- sg:section id="feature-hints" claims -->
## 9. Feature hints

<!-- Candidates for functions that complete one purpose for the user. Feature extraction in the survey stage of /sg-plan uses them -->

| Candidate feature | Group | Entry points involved | In the documents (ev:src / None) | Confidence, evidence |
|---|---|---|---|---|

<!-- sg:section id="open-items" required -->
## 10. Open items

- (TODO: list of DW-xxx, or "None")

<!-- sg:section id="evidence" required -->
## 11. Evidence list

- Code: (TODO: the main `ev:code:`)
- Documents: (TODO: the `ev:src:` used, or "None")
