---
page: "{{page.id}}"
title: "{{page.title}}"
template: page-spec@1
---

# {{page.id}} {{page.title}}

<!--
spec-gen page spec template (default). A page is one screen — or, for a product without UI, one external interface
(an API group or a command group). It is the entry point of the spec: features hang off pages.
- Keep every `<!-- sg:section ... -->` marker. `claims` sections are machine-checked like feature specs
  (confidence label + evidence). A UI element seen in a capture can cite it: `ev:run:shot:<file>` (a file in this page's shots/).
- Screen pages need: overview, screenshots, elements, flows, features. Interface pages (api / command) need: overview, interface, features.
  (`spec-gen check P-xxx` enforces this by the page's `surface` in survey/pages.yaml.)
- Images: `![caption](shots/<file>.png)` — captures made by `spec-gen page capture` are in shots/.
-->

<!-- sg:section id="overview" required -->
## 1. 概要

（このページ／インターフェースで利用者が何をするかを 2〜4 文で。誰が・どんなときに使うか）

<!-- sg:section id="screenshots" -->
## 2. 画面イメージ

（画面ページのみ。`![状態の説明](shots/<file>.png)` を状態ごとに。初期表示・入力エラー・完了後など）

<!-- sg:section id="elements" claims -->
## 3. 画面の構成要素

| 要素（ラベル／ボタン／入力欄／一覧） | 役割・表示条件・入力制約 | 確度・根拠 |
|---|---|---|

<!-- sg:section id="flows" claims -->
## 4. 操作と画面遷移

- （操作 → 結果（遷移先ページ P-xxx／呼び出す機能 F-xxx／表示されるメッセージ））

<!-- sg:section id="interface" claims -->
## 5. 外部インターフェース仕様

（API / コマンドのページのみ。外部仕様の資料があればそれを基にし、無ければコードから確認した内容を書く）

| 呼び出し（メソッド＋パス／コマンド） | 入力（パラメータ・本文） | 出力・終了コード・エラー | 確度・根拠 |
|---|---|---|---|

<!-- sg:section id="features" required -->
## 6. このページから使う機能

| 機能 | このページでの役割 |
|---|---|
| F-xxx 機能名 | （どの操作・呼び出しから使われるか） |

<!-- sg:section id="doc_diff" claims -->
## 7. 資料との差分

（入力資料の画面イメージ・外部仕様とコード・実画面が食い違う点。無ければ「該当なし（資料と一致）」。判断が要るものは DW）

- 該当なし
