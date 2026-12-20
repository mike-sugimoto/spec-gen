---
feature: "{{feature.id}}"
title: "{{feature.title}}"
template: feature-spec@2
---

# {{feature.id}} {{feature.title}}

<!--
spec-gen feature spec template (default).
- Readers: people who know the business but not the code (PM, QA, support, new members) first, developers second.
  Plain words; a diagram before a long text; behavior (what happens, when, with what result), not code structure.
- Replace every `(TODO: ...)` with content; `spec-gen check` treats what is left as missing.
- Keep every `<!-- sg:section ... -->` marker. `required` sections must not be empty
  (write "N/A (reason)" if nothing applies). `diagram` sections need a Mermaid diagram (```mermaid … ```):
  always when also `required`, otherwise unless the section says "N/A (reason)".
- `claims` sections are machine-checked: each top-level bullet / table row needs a confidence label:
    [Confirmed] + `ev:code:path#L10-L20` (or `ev:run:...`)   — confirmed from code / runtime
    [Inferred] + any `ev:` ref                               — inferred; may be wrong
    [Unknown] + DW-xxx                                       — unknown; recorded in deferred.yaml
  Diagrams are not claims: every step / state in a diagram must also appear as a labeled claim in the sections below it.
- Evidence refs: `ev:code:<path>#L<a>-L<b>`  `ev:src:SRC-003#anchor`  `ev:decision:DEC-001`  `ev:run:<trace-id>`
- Replace this template: put your own feature-spec.md in {{WS}}/outputs/templates/ (same markers).
-->

<!-- sg:section id="overview" required -->
## 1. Overview

> Position: {{feature.outline}}

(TODO: what this feature does, in 2–4 sentences. Start with whose problem it solves and the value to that user)

<!-- sg:section id="actors" required claims -->
## 2. Users and usage

| User / role | When they use it, what they can do | Confidence, evidence |
|---|---|---|

<!-- sg:section id="flow" required diagram -->
## 3. Processing flow

(TODO: the exchange between users, the system and external systems, as 1–2 sequenceDiagram or flowchart of up to about 12 nodes each. Below each diagram, explain in 3–6 lines how to read it. Each step matches a number in "6. Processing and business rules")

<!-- sg:section id="preconditions" required claims -->
## 4. Preconditions and triggers

- (TODO: what starts this feature: screen operation, API call, batch start, event received, ...)

<!-- sg:section id="inputs" required claims -->
## 5. Inputs

| Item | Type, format | Required | Constraints, validation | Confidence, evidence |
|---|---|---|---|---|

<!-- sg:section id="rules" required claims -->
## 6. Processing and business rules

1. (TODO: processing order and business rules. With three or more branches, use a decision table: conditions × results)

<!-- sg:section id="outputs" required claims -->
## 7. Outputs and results

| Output (screen / response / report / data update) | Content | Confidence, evidence |
|---|---|---|

<!-- sg:section id="states" diagram claims -->
## 8. State changes

(TODO: if this feature changes the state of an order, a request etc., a stateDiagram-v2 and one line per transition with its condition. Otherwise "N/A (reason)")

<!-- sg:section id="errors" required claims -->
## 9. Errors and exceptions

| Condition | Behavior (message / code / retry) | Confidence, evidence |
|---|---|---|

<!-- sg:section id="ui" diagram -->
## 10. Screens and operation flow

(TODO: if there are screens, their transitions as a flowchart. Otherwise "N/A (reason)")

<!-- sg:section id="data" claims -->
## 11. Data read and updated

| Data (table / file / external store) | Operation (C/R/U/D) | Main fields | Confidence, evidence |
|---|---|---|---|

<!-- sg:section id="integrations" claims -->
## 12. External integrations

- (TODO: external APIs, messaging, file exchange. "N/A (reason)" if there are none)

<!-- sg:section id="nonfunctional" claims -->
## 13. Non-functional aspects (performance, security, audit logs, ...)

- (TODO: only what the code or the documents show. "N/A (reason)" if nothing)

<!-- sg:section id="doc-code-diff" required claims -->
## 14. Differences between documents and code

| Aspect | What the document says | What the code does | Judgement | Confidence, evidence |
|---|---|---|---|---|

<!-- sg:section id="open-items" required -->
## 15. Open items

- (TODO: list of DW-xxx, or "None")

<!-- sg:section id="evidence" required -->
## 16. Evidence list

- Code: (TODO: `ev:code:` of the main entry points, processing and data access)
- Documents: (TODO: the `ev:src:` used)
