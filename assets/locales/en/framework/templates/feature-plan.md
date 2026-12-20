---
# frontmatter is written by `spec-gen feature scaffold` and updated by `spec-gen feature status`
---

# Plan: {{feature.id}} {{feature.title}}

> Position (area > group of the skeleton): {{feature.outline}}
> Summary (from the feature catalog): {{feature.summary}}

<!-- Copy the position as is to "1. Overview" of spec.md. This feature does not describe anything outside the borders of its group
     (includes / excludes in outline.yaml). If the group turns out to be wrong, record it with `spec-gen defer add --type structure` -->

<!-- The sg-planner subagent fills the sections below. The plan is approved
     (`spec-gen feature status {{feature.id}} approved`) before any spec is written: by a human, or automatically
     when the plan is clean (check ok, plan review pass or not needed, within the reading budget) and `plan.approval` is auto (default). -->

## 1. Scope

- Includes:
- Excludes (other features, later):

## 2. Entry points

| Kind (screen / API / batch / event) | Location | Evidence |
|---|---|---|

## 3. Code to read (work packet)

<!-- Limit here what the writer reads; no exploring of the whole code base. Guide: up to 20 files and about 40k estimated tokens (shown by `check --plan`). Beyond that, narrow it down or propose a split -->

- `ev:code:...`

## 4. Documents to consult

- `ev:src:SRC-xxx#...`

## 5. Related features and module designs

- Features: 
- Module designs: (TODO: related modules M-xxx and the sections of design.md to consult)

## 6. Expected issues and risks

- (TODO: where documents and code seem to disagree, where business rules are complex, ...)

## 7. Instructions for the writer

- 

## 8. Questions for the human (answered at approval)

- 
