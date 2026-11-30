---
feature: "{{feature.id}}"
title: "{{feature.title}}"
template: feature-spec@1
---

# {{feature.id}} {{feature.title}}

<!--
spec-gen feature spec template (default).
- Keep every `<!-- sg:section ... -->` marker. `required` sections must not be empty
  (write 「該当なし（理由）」 if nothing applies). `claims` sections are machine-checked:
  each top-level bullet / table row needs a confidence label:
    【確定】 + `ev:code:path#L10-L20` (or `ev:run:...`)   — confirmed from code / runtime
    【推定】 + any `ev:` ref                              — inferred; may be wrong
    【不明】 + DW-xxx                                      — unknown; recorded in deferred.yaml
- Evidence refs: `ev:code:<path>#L<a>-L<b>`  `ev:src:SRC-003#anchor`  `ev:decision:DEC-001`  `ev:run:<trace-id>`
- Replace this template: put your own feature-spec.md in {{WS}}/outputs/templates/ (same markers).
-->

<!-- sg:section id="overview" required -->
## 1. 概要

（この機能が何をするかを 2〜4 文で。利用者から見た価値を先に書く）

<!-- sg:section id="actors" required claims -->
## 2. 利用者・権限

| 利用者／ロール | できること | 確度・根拠 |
|---|---|---|

<!-- sg:section id="preconditions" required claims -->
## 3. 前提条件・起動契機

- （画面操作／API 呼び出し／バッチ起動／イベント受信 など、この機能が動き出す条件）

<!-- sg:section id="inputs" required claims -->
## 4. 入力

| 項目 | 型・形式 | 必須 | 制約・バリデーション | 確度・根拠 |
|---|---|---|---|---|

<!-- sg:section id="rules" required claims -->
## 5. 処理・業務ルール

1. （処理の順序と業務ルール。条件分岐はデシジョンテーブルにしてもよい）

<!-- sg:section id="outputs" required claims -->
## 6. 出力・結果

| 出力（画面／応答／帳票／データ更新） | 内容 | 確度・根拠 |
|---|---|---|

<!-- sg:section id="data" claims -->
## 7. 参照・更新データ

| データ（テーブル／ファイル／外部ストア） | 操作 (C/R/U/D) | 主な項目 | 確度・根拠 |
|---|---|---|---|

<!-- sg:section id="errors" required claims -->
## 8. エラー・例外

| 発生条件 | 振る舞い（メッセージ／コード／リトライ） | 確度・根拠 |
|---|---|---|

<!-- sg:section id="integrations" claims -->
## 9. 外部連携

- （外部 API・メッセージング・ファイル連携。なければ「該当なし」）

<!-- sg:section id="ui" -->
## 10. 画面・操作の流れ

（必要なら Mermaid のシーケンス図や画面遷移図を入れる）

<!-- sg:section id="nonfunctional" claims -->
## 11. 非機能（性能・セキュリティ・監査ログなど）

- （コードや資料から読み取れるものだけ。なければ「該当なし」）

<!-- sg:section id="doc-code-diff" required claims -->
## 12. 資料とコードの差分

| 観点 | 資料の記述 | コードの実際 | 判断 | 確度・根拠 |
|---|---|---|---|---|

<!-- sg:section id="open-items" required -->
## 13. 未解決事項

- （DW-xxx の一覧。なければ「なし」）

<!-- sg:section id="evidence" required -->
## 14. 根拠一覧

- コード: （主要な入口・処理・データアクセスの `ev:code:` を列挙）
- 資料: （参照した `ev:src:` を列挙）
