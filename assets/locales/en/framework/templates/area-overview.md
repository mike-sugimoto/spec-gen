---
area: "{{area.id}}"
title: "{{area.title}}"
template: area-overview@1
---

# {{area.id}} {{area.title}}

<!--
spec-gen area overview template (default). Written by sg-overview-writer AFTER every feature of the area is
done, from the packet (`spec-gen outline packet {{area.id}}`), never from the code.
- Readers: people who know the business but not this system (PM, QA, support, new members). Plain words, pictures first.
- Replace every `(TODO: ...)` with content.
- Keep every `<!-- sg:section ... -->` marker. `required` sections must not be empty. `diagram` sections need a Mermaid diagram.
- Mention every group (A-xx-yy) and every feature (F-xxx) of the area by its ID; `spec-gen outline check {{area.id}}` lists the missing ones.
- State only what the feature specs say; cite them by ID (F-xxx). Never add behavior that no spec states.
- Replace this template: put your own area-overview.md in {{WS}}/outputs/templates/ (same markers).
-->

<!-- sg:section id="purpose" required -->
## 1. Purpose and scope of this area

(TODO: which business it covers and for whom, in 2–4 sentences, plus one sentence on what it does not include (other areas))

<!-- sg:section id="map" required diagram -->
## 2. Feature structure

(TODO: the structure diagram of the packet (area → groups → features), with 1–2 sentences on how to read it)

<!-- sg:section id="flow" required diagram -->
## 3. Business flow

(TODO: in which order the groups and features are used in typical business scenarios, as a flowchart or sequenceDiagram with F-xxx in the nodes. One diagram per scenario, up to about 12 nodes each)

<!-- sg:section id="groups" required -->
## 4. Groups

(TODO: per group a heading `### A-xx-yy name`, 2–3 sentences, and one line per feature: "F-xxx name — what it lets users do")

<!-- sg:section id="data" diagram -->
## 5. Shared data and states

(TODO: data and states the features of this area share, as erDiagram / stateDiagram-v2. "N/A (reason)" if none)

<!-- sg:section id="relations" -->
## 6. Relations to other areas

(TODO: areas it depends on or that depend on it, and why. "N/A (reason)" if none)

<!-- sg:section id="open-items" required -->
## 7. Open items and differences from the documents

(TODO: the DWs of this area's features and the main differences between documents and code, including docs-only / code-only features. "None" if there are none)
