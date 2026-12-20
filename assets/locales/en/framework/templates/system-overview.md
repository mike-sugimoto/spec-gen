---
title: "System overview"
template: system-overview@1
---

# System overview

<!--
spec-gen system overview template (default). Written by sg-overview-writer AFTER every area overview is
current, from the packet (`spec-gen outline packet root`): the area overviews and the product brief, never the code.
- Readers: anyone opening the specification for the first time. Plain words, pictures first.
- Replace every `(TODO: ...)` with content.
- Keep every `<!-- sg:section ... -->` marker. `required` sections must not be empty. `diagram` sections need a Mermaid diagram.
- Mention every area (A-xx) by its ID; `spec-gen outline check root` lists the missing ones.
- Replace this template: put your own system-overview.md in {{WS}}/outputs/templates/ (same markers).
-->

<!-- sg:section id="purpose" required -->
## 1. Purpose of this system

(TODO: what the system is for and who uses it, in 3–5 sentences, consistent with the product overview)

<!-- sg:section id="map" required diagram -->
## 2. Overall structure (map of the areas)

(TODO: the structure diagram of the packet, with 1–2 sentences on why the areas are ordered this way)

<!-- sg:section id="flow" required diagram -->
## 3. Users and main business flows

(TODO: per main user, which areas they use in which order, as a flowchart or sequenceDiagram with A-xx in the nodes)

<!-- sg:section id="areas" required -->
## 4. Areas

(TODO: per area `### A-xx name` and 2–3 sentences; details are in the overview of each area)

<!-- sg:section id="context" diagram -->
## 5. Relations to external systems

(TODO: the external systems it works with and which areas use them, as a flowchart. "N/A (reason)" if none)

<!-- sg:section id="open-items" required -->
## 6. Open items of the whole system

(TODO: DWs that span several areas, candidates for a skeleton review. "None" if there are none)
