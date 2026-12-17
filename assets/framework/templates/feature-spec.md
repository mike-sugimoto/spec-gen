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
- Keep every `<!-- sg:section ... -->` marker. `required` sections must not be empty
  (write 「該当なし（理由）」 if nothing applies). `diagram` sections need a Mermaid diagram (```mermaid … ```):
  always when also `required`, otherwise unless the section says 「該当なし（理由）」.
- `claims` sections are machine-checked: each top-level bullet / table row needs a confidence label:
    【確定】 + `ev:code:path#L10-L20` (or `ev:run:...`)   — confirmed from code / runtime
    【推定】 + any `ev:` ref                              — inferred; may be wrong
    【不明】 + DW-xxx                                      — unknown; recorded in deferred.yaml
  Diagrams are not claims: every step / state in a diagram must also appear as a labeled claim in the sections below it.
- Evidence refs: `ev:code:<path>#L<a>-L<b>`  `ev:src:SRC-003#anchor`  `ev:decision:DEC-001`  `ev:run:<trace-id>`
- Replace this template: put your own feature-spec.md in {{WS}}/outputs/templates/ (same markers).
-->

<!-- sg:section id="overview" required -->
## 1. 概要

> 位置づけ: {{feature.outline}}

（この機能が何をするかを 2〜4 文で。誰の・どんな困りごとを解決するか（利用者から見た価値）を先に書く）

<!-- sg:section id="actors" required claims -->
## 2. 利用者と利用場面

| 利用者／ロール | どんな場面で使うか・できること | 確度・根拠 |
|---|---|---|

<!-- sg:section id="flow" required diagram -->
## 3. 処理の流れ（図解）

（利用者・システム・外部システムのやり取りを、sequenceDiagram か flowchart で 1〜2 枚。1 図 12 ノード程度まで。
図の下に 3〜6 行で読み方を添える。図の各ステップは「6. 処理・業務ルール」の番号と対応させる）

<!-- sg:section id="preconditions" required claims -->
## 4. 前提条件・起動契機

- （画面操作／API 呼び出し／バッチ起動／イベント受信 など、この機能が動き出す条件）

<!-- sg:section id="inputs" required claims -->
## 5. 入力

| 項目 | 型・形式 | 必須 | 制約・バリデーション | 確度・根拠 |
|---|---|---|---|---|

<!-- sg:section id="rules" required claims -->
## 6. 処理・業務ルール

1. （処理の順序と業務ルール。条件分岐が 3 つ以上ならデシジョンテーブル（条件 × 結果の表）にする）

<!-- sg:section id="outputs" required claims -->
## 7. 出力・結果

| 出力（画面／応答／帳票／データ更新） | 内容 | 確度・根拠 |
|---|---|---|

<!-- sg:section id="states" diagram claims -->
## 8. 状態の変化

（この機能が注文・申請などの状態を変えるなら stateDiagram-v2 と、遷移ごとの条件を 1 行ずつ。変えないなら「該当なし（理由）」）

<!-- sg:section id="errors" required claims -->
## 9. エラー・例外

| 発生条件 | 振る舞い（メッセージ／コード／リトライ） | 確度・根拠 |
|---|---|---|

<!-- sg:section id="ui" diagram -->
## 10. 画面・操作の流れ

（画面があれば、画面遷移を flowchart で。画面が無ければ「該当なし（理由）」）

<!-- sg:section id="data" claims -->
## 11. 参照・更新データ

| データ（テーブル／ファイル／外部ストア） | 操作 (C/R/U/D) | 主な項目 | 確度・根拠 |
|---|---|---|---|

<!-- sg:section id="integrations" claims -->
## 12. 外部連携

- （外部 API・メッセージング・ファイル連携。なければ「該当なし」）

<!-- sg:section id="nonfunctional" claims -->
## 13. 非機能（性能・セキュリティ・監査ログなど）

- （コードや資料から読み取れるものだけ。なければ「該当なし」）

<!-- sg:section id="doc-code-diff" required claims -->
## 14. 資料とコードの差分

| 観点 | 資料の記述 | コードの実際 | 判断 | 確度・根拠 |
|---|---|---|---|---|

<!-- sg:section id="open-items" required -->
## 15. 未解決事項

- （DW-xxx の一覧。なければ「なし」）

<!-- sg:section id="evidence" required -->
## 16. 根拠一覧

- コード: （主要な入口・処理・データアクセスの `ev:code:` を列挙）
- 資料: （参照した `ev:src:` を列挙）
