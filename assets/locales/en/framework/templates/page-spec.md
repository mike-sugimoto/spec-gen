---
page: "{{page.id}}"
title: "{{page.title}}"
template: page-spec@1
---

# {{page.id}} {{page.title}}

<!--
spec-gen page spec template (default). A page is one screen — or, for a product without UI, one external interface
(an API group or a command group). It is the entry point of the spec: features hang off pages.
- Replace every `(TODO: ...)` with content.
- Keep every `<!-- sg:section ... -->` marker. `claims` sections are machine-checked like feature specs
  (confidence label + evidence). A UI element seen in a capture can cite it: `ev:run:shot:<file>` (a file in this page's shots/).
- Screen pages need: overview, screenshots, elements, flows, features. Interface pages (api / command) need: overview, interface, features.
  (`spec-gen check P-xxx` enforces this by the page's `surface` in survey/pages.yaml.)
- Images: `![caption](shots/<file>.png)` — captures made by `spec-gen page capture` are in shots/.
-->

<!-- sg:section id="overview" required -->
## 1. Overview

(TODO: what users do on this page / interface, in 2–4 sentences: who uses it and when)

<!-- sg:section id="screenshots" -->
## 2. Screen images

(TODO: screen pages only. One `![description of the state](shots/<file>.png)` per state: initial view, input error, completed, ...)

<!-- sg:section id="elements" claims -->
## 3. Screen elements

| Element (label / button / input / list) | Role, display condition, input constraints | Confidence, evidence |
|---|---|---|

<!-- sg:section id="flows" claims -->
## 4. Operations and transitions

- (TODO: operation → result: next page P-xxx / feature F-xxx it calls / message shown)

<!-- sg:section id="interface" claims -->
## 5. External interface specification

(TODO: API / command pages only. Based on the external spec document if there is one, otherwise on what the code shows)

| Call (method + path / command) | Input (parameters, body) | Output, exit codes, errors | Confidence, evidence |
|---|---|---|---|

<!-- sg:section id="features" required -->
## 6. Features used from this page

| Feature | Role on this page |
|---|---|
| F-xxx name | (TODO: which operation or call uses it) |

<!-- sg:section id="doc_diff" claims -->
## 7. Differences from the documents

(TODO: where the screen images and external specs in the documents disagree with the code or the live screen. Otherwise "N/A (same as the documents)". Anything that needs a decision is a DW)

- N/A
