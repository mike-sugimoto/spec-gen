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
- IDs in their own column: units `U-xxxxxxxx`, modules `M-xxx`, features `F-xxx`, 中項目 `A-xx-yy`. Names in backticks.
Same machine-checked rules as the feature spec:
- Keep every `<!-- sg:section ... -->` marker. `required` sections must not be empty (「該当なし（理由）」 if nothing applies).
  `diagram` sections need a Mermaid diagram.
- `claims` sections: each top-level bullet / table row carries 【確定】+`ev:code:` / 【推定】+`ev:` / 【不明】+DW-xxx.
- Every unit listed in packet.md (screens, routes, jobs, tables, ...) must appear in this document:
  cite it with `ev:code:` on its line, or write its unit id (U-xxxxxxxx), or its name in backticks.
  `npx spec-gen check {{module.id}}` lists the units that are still missing.
- Replace this template: put your own module-design.md in {{WS}}/outputs/templates/ (same markers).
-->

<!-- sg:section id="overview" required -->
## 1. 概要・責務

> 関係する中項目: {{module.outline}}

（このモジュールが担う責務を 2〜4 文で。どの利用者・業務を支えるか、システム内での位置づけ）

<!-- sg:section id="structure" required claims -->
## 2. 構成

| 構成要素（ディレクトリ／パッケージ／主要クラス・関数） | 種別 | 役割 | 確度・根拠 |
|---|---|---|---|

<!-- sg:section id="entries" required claims -->
## 3. 入口（画面・API・ジョブ・メッセージ受信・CLI）

<!-- packet.md の入口ユニットをすべて載せる（1 ユニット 1 行）。後続の機能抽出（/sg-plan の survey 段階）はこの表を出発点にする -->

| ユニット | 種別 | 入口 | 処理の概要 | 中項目 | 確度・根拠 |
|---|---|---|---|---|---|

<!-- sg:section id="interfaces" required claims -->
## 4. 公開インターフェース（他モジュールから呼ばれるもの）

| インターフェース | 種別（関数／API／イベント／共有テーブル） | 呼び出し元 | 入力 → 出力 | 確度・根拠 |
|---|---|---|---|---|

<!-- sg:section id="data" required claims -->
## 5. データ（テーブル・エンティティ・ファイル）

| データ | 種別（テーブル／エンティティ／ファイル） | 操作 (C/R/U/D) | 主な項目・制約 | 確度・根拠 |
|---|---|---|---|---|

<!-- sg:section id="flows" required diagram -->
## 6. 主要な処理フロー

（代表的な処理 2〜5 件を Mermaid のシーケンス図・フローチャートで。色やスタイル指定は書かない。
各図の下に、関係する入口（ユニット ID）を 1 行で）

<!-- sg:section id="dependencies" required claims -->
## 7. 依存関係

| 依存先（M-xxx／外部システム／主要ライブラリ） | 種別 | 用途 | 確度・根拠 |
|---|---|---|---|

<!-- sg:section id="crosscutting" claims -->
## 8. 横断的な仕組み（認証・権限・トランザクション・エラー処理・ログ・設定）

- （このモジュールで効いているものだけ。なければ「該当なし」）

<!-- sg:section id="feature-hints" claims -->
## 9. 機能の手がかり

<!-- 利用者から見て 1 つの目的が完結する処理の候補。/sg-plan の survey 段階の機能抽出が使う -->

| 機能の候補 | 中項目 | 関係する入口 | 資料での記載（ev:src / なし） | 確度・根拠 |
|---|---|---|---|---|

<!-- sg:section id="open-items" required -->
## 10. 未解決事項

- （DW-xxx の一覧。なければ「なし」）

<!-- sg:section id="evidence" required -->
## 11. 根拠一覧

- コード: （主要な `ev:code:` を列挙）
- 資料: （参照した `ev:src:` を列挙。なければ「なし」）
