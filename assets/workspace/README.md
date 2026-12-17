# {{WS}}/ — spec-gen workspace (the project's memory)

Everything spec-gen knows lives here as files, so any session can be cleared and resumed.

```
{{WS}}/
├── state.yaml                  phase / step progress                 (spec-gen state ...)
├── inbox/                      drop documents here during /sg-init
│   ├── public-docs/  design-docs/  supplements/
├── sources/                    原本 — the material specs are generated from (/sg-init)
│   ├── registry.yaml           every input with an ID (SRC-001 …)     (spec-gen source ...)
│   ├── locations.local.yaml    where each source is on THIS machine   (spec-gen source locate, git-ignored)
│   ├── product-brief.md        製品概要
│   ├── public-docs/            digests of web / manuals / user docs
│   ├── design-docs/            digests of existing design docs
│   ├── supplements/            digests of other material
│   ├── converted/              website snapshots and Office → Markdown conversions
│   ├── code/
│   │   ├── SRC-xxx-scan.{json,md}  language-agnostic structure scan   (spec-gen code scan)
│   │   ├── inventory.{json,md}     code units U-xxxxxxxx              (spec-gen code inventory)
│   │   └── scope.yaml              out-of-scope paths/units + reason
│   └── code-map.md             system structure overview
├── outputs/                    生成物の設定 (/sg-init の templates ステップ)
│   ├── how-to-read.md          site page 「この仕様書の読み方」
│   └── templates/              project templates (override defaults)
├── outline/                    骨子 (/sg-plan の outline 段階) と概要書 (/sg-run --overview)
│   ├── outline.yaml            大項目 A-xx → 中項目 A-xx-yy — SSOT for the structure of the spec
│   ├── approved.yaml           the outline as last approved (spec-gen outline approve; diff base)
│   ├── outline-notes.md · changes.md   why it was cut this way / why it changed since
│   ├── A-01-slug/              overview.md (大項目の概要書) · packet.md · review.md
│   └── overview.md             システム全体の概要
├── design/                     詳細設計 (/sg-plan の design 段階)
│   ├── modules.yaml            modules M-xxx — SSOT for modules
│   ├── partition-notes.md      partitioner's out-of-scope proposals
│   ├── index.json              all designs as data: unit → module, table → modules, dependencies (spec-gen design export)
│   └── M-001-slug/             packet.md (state) · design.md · design.json · check.json · reviews/
├── survey/                     機能一覧 (/sg-plan の survey 段階)
│   ├── extracts/<lens>.md      per-lens feature extraction
│   ├── merge-notes.md          why entries were merged / split
│   ├── catalog-parts/          sharded merge only: <shard>.input.md / .yaml / -notes.md (`catalog plan`)
│   ├── merge-candidates.md     sharded merge only: what the final integrator pass settles (`catalog merge`)
│   ├── coverage/               coverage reviews + code-units.{md,json} (spec-gen coverage)
│   ├── features.yaml           機能一覧 — SSOT for features
│   └── deferred.yaml           deferred work / open questions (DW-001 …)  (spec-gen defer ...)
├── features/F-001-slug/        one folder per feature (plans and specs: /sg-run)
│   ├── plan.md                 plan + status (frontmatter)
│   ├── plan-review.md          plan review
│   ├── spec.md                 the functional spec
│   ├── check.json              deterministic check result (plan-check.json for --plan)
│   ├── evidence-bundle.md      claims with excerpts of what they cite (`check --bundle`; generated, git-ignored)
│   └── reviews/                multi-agent review reports
├── glossary.md                 用語集
├── decisions.md                human decisions (DEC-001 …)            (spec-gen decision add)
└── sessions/log.md             handoff notes between sessions         (spec-gen log)
```
