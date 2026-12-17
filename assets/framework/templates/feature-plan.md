---
# frontmatter is written by `spec-gen feature scaffold` and updated by `spec-gen feature status`
---

# Plan: {{feature.id}} {{feature.title}}

> 位置づけ（骨子の大項目 > 中項目）: {{feature.outline}}
> 概要（機能一覧より）: {{feature.summary}}

<!-- 位置づけは spec.md の「1. 概要」にそのまま写す。中項目の範囲（outline.yaml の includes / excludes）を外れる内容は
     この機能では書かない。中項目が合わないと分かったら `spec-gen defer add --type structure` で記録する -->

<!-- The sg-planner subagent fills the sections below. The plan is approved
     (`spec-gen feature status {{feature.id}} approved`) before any spec is written: by a human, or automatically
     when the plan is clean (check ok, plan review pass or not needed, within the reading budget) and `plan.approval` is auto (default). -->

## 1. スコープ

- 含む:
- 含まない（別機能・後回し）:

## 2. 入口（エントリーポイント）

| 種別（画面/API/バッチ/イベント） | 場所 | 根拠 |
|---|---|---|

## 3. 読むべきコード（作業パケット）

<!-- 書き手が読む範囲をここで絞る。全体探索はさせない。目安: 20 ファイル以内、推定 4 万トークン以内（`check --plan` が表示する）。超えるなら絞るか分割を提案する -->

- `ev:code:...`

## 4. 参照する資料

- `ev:src:SRC-xxx#...`

## 5. 関連・依存する機能・詳細設計

- 機能: 
- 詳細設計: （関係するモジュール M-xxx と、参照すべき design.md の章）

## 6. 想定される論点・リスク

- （資料とコードの食い違いが疑われる点、業務ルールが複雑な点など）

## 7. 書き手への指示

- 

## 8. 人への確認事項（承認時に回答）

- 
