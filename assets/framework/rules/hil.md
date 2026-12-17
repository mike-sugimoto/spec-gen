# Human-in-the-loop (HIL) points

spec-gen asks the human only at designed points, and batches questions.

| Gate | When | What the human decides | Recorded as |
|---|---|---|---|
| G0 原本の確認 | each /sg-init step | "Is this understanding of the product / docs / code correct?" | state step `done`, product-brief, digests |
| G1 出力の確定 | /sg-init (steps site, templates) | site, templates, root structure | `.spec-gen/custom/config.yaml`, `outputs/templates/`, state steps `init.site`, `init.templates` |
| G1a コード・資料の変更の反映 | /sg-plan (drift stage) | reopen the work the changed code / documents affect (documents the skeleton cites → G1c again before G2), or adopt them as they are | `drift apply` / `drift accept`, baselines `sources/code/snapshot.json`, `sources/docs-snapshot.json` |
| G1c 骨子の承認 | /sg-plan (outline stage, skeleton_approved) | the skeleton of the functional spec: 大項目 → 中項目 (names, borders, order), drafted from the documents before any code is read | `outline.skeleton_approved`, `outline/outline.yaml`, `outline/approved.yaml` (`spec-gen outline approve`) |
| G1d 骨子の見直し | /sg-plan (`outline review`; after G2, beside /sg-run — blocking it only on `outline check` errors) | the approved skeleton against what the build found: structure DWs, outline changes made since the last approval, features placed outside the skeleton | `outline/approved.yaml` (`spec-gen outline approve`), DW resolved + DEC, `outline/changes.md` |
| G1b モジュール分割の承認 | /sg-plan (design stage, modules_approved) | how the code is split into modules (names, granularity, out-of-scope) | `design.modules_approved`, `design/modules.yaml` |
| G2 機能一覧の承認 | /sg-plan (survey stage, catalog_approved) | features.yaml is complete enough to start, and the skeleton as the code reshaped it (added / dropped / moved 中項目 since G1c) | `survey.catalog_approved`, `outline/approved.yaml` |
| G2b ページの承認 | /sg-plan (survey stage, pages_approved; runs beside /sg-run, never blocks it) | pages (screens / external interfaces), their features and screenshots; for api / command pages the external spec, in full | `survey.pages_approved`, `survey/pages.yaml` |
| G3 プラン承認 | /sg-run (plan step; `--plan`) | scope & reading list per feature (batch approval OK). By default (`plan.approval: auto`, always headless) clean plans (check ok, within budget, plan review pass or not needed) are approved automatically and only the rest reach a human; `manual` shows every plan | feature status `approved` |
| G4 エスカレーション | any time | conflicts, gaps, blocked features, structure findings (the outline looks wrong from below) | DW items, DEC decisions (`/sg-run --resolve`) |
| G5 公開 | /sg-publish | publish drafts or only done specs | site sync options |

Escalate (do not guess) when:
- documents and code disagree and the correct behavior is a business decision (`--type conflict`)
- a 【不明】 remains in a P0/P1 feature
- reviewers failed the same feature `max_iterations` times (status `blocked`)

When asking, give the human a **decision package**: the question, the options, the evidence (`ev:` refs),
and your recommendation. One question per item. Record answers with `npx spec-gen decision add` and
`npx spec-gen defer resolve`.
