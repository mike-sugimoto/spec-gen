# Architecture

[English](../en/architecture.md) | **日本語**

spec-gen は「BMAD-METHOD の運び方（セッションを区切り、成果物ファイルで文脈を渡す）」を、
**逆向き（コード＋資料 → 仕様書）** に適用したフレームワークです。

## 1. 設計原則

| # | 原則 | 具体化 |
|---|---|---|
| 1 | コード＝事実、資料＝仮説 | 確度ラベル【確定】【推定】【不明】、`ev:` 参照、「資料とコードの差分」章 |
| 2 | 状態はファイル、会話は使い捨て | `sg-workspace/` に全状態。各スキルは最初に `npx spec-gen status` / `next --json` を読む。1 セッション = 1 段階（1 モード） |
| 3 | 外側は決定的、中だけ LLM | 状態遷移・採番・次にやることの判定・根拠チェック・網羅性の集計・コードの差分の判定・サイト生成は CLI。LLM は読解と文章化 |
| 4 | メインは指揮、読むのはサブエージェント | 原文・コードはサブエージェントが読み、ファイルに書き、短い要約だけ返す |
| 5 | 書いた本人に採点させない | 書き手とは別コンテキストの 3 レビュアー＋機械チェック |
| 6 | HIL は設計された点だけ | G0〜G5（G1a コード変更の反映・G1b モジュール分割の承認・G1c 骨子の承認・G1d 骨子の見直し・G2b ページの承認を含む）のゲートと、条件付きエスカレーション（`rules/hil.md`） |
| 7 | 入力に依存しない | 言語非依存のコードスキャン、資料は変換してダイジェスト化、テンプレートは差し替え可能 |
| 8 | 人が覚えるコマンドは少なく | `/sg-init` → `/sg-plan` → `/sg-run` → `/sg-publish` のサイクル。1 つのコマンドが複数の段階・モードを持ち、どこから始めるかは CLI が決める |
| 9 | 変わった所だけやり直す | 解析時のコードと読んだときの資料をファイル単位のハッシュで記録し、次のサイクルでは影響するモジュール・機能・資料・ステップだけを戻す |
| 10 | 外側から仮説、内側から事実、最後に突き合わせ | 資料から機能の仮説を立てて骨子（大項目・中項目）にし（outline 段階）、コードの構造と入口ユニットで事実を固め（modules / 設計書）、機能一覧で機能を中項目に配置して `both` / `docs-only` / `code-only` に分け、食い違いを DW に、合わない骨子は直す。仮説は【推定】止まり（原則 1） |
| 11 | 上から下へ書き、下から上へ確かめる | 骨子 → 機能（中項目の範囲で書く）→ 大項目の概要書 → システム全体の概要。上位は子が言うことだけをまとめ（コードを読まない）、子との食い違いは DW（structure）で骨子の見直しに戻す。骨子の配置は `outline check`、上位の鮮度は `outline status` のハッシュで CLI が判定 |
| 12 | 文書ごとに読み手を決める | 機能仕様書・概要書は業務を知るがコードを知らない人向け（図が先。`diagram` 章は `check` が図の有無を検査）、詳細設計書は人と AI 向け（列を固定した表を `design export` が JSON にする） |

## 2. 構成要素

```mermaid
flowchart LR
    subgraph PKG["パッケージ spec-gen"]
        CLI["CLI<br/>bin/spec-gen.js"]
        ASSETS["assets/<br/>skills · agents<br/>templates · rules"]
    end
    INS["npx spec-gen install<br/>CLAUDE.md・権限・.gitignore も"]
    SI["site init<br/>/sg-init の site ステップ"]
    subgraph PROJ["仕様書リポジトリ"]
        SK[".claude/skills/sg-*<br/>スラッシュコマンド"]
        AG[".claude/agents/sg-*<br/>サブエージェント"]
        FW[".spec-gen/<br/>config · templates · rules"]
        WS[("sg-workspace/")]
        SITE["docs-site/<br/>.github/workflows/"]
    end
    ASSETS --> INS --> SK & AG & FW & WS
    ASSETS --> SI --> SITE
```

インストール後、セッションの中では次のように動きます。

```mermaid
flowchart TB
    SK["スキル /sg-*<br/>メインセッション＝指揮"] -->|起動| AG["サブエージェント sg-*<br/>読む・書く"]
    SK -->|"status / next --json<br/>状態の更新"| CLI["spec-gen CLI<br/>決定的な処理"]
    AG -->|"check / defer add …"| CLI
    AG -->|読む| SRC[("対象コード（読み取り専用）<br/>既存資料")]
    AG -->|"書く（自分の担当フォルダだけ）"| WS[("sg-workspace/<br/>状態・原本・設計・仕様<br/>レビュー・ベースライン")]
    CLI <-->|ロックして読み書き| WS
    CLI -->|drift の判定| SRC
    CLI -->|site sync| SITE["docs-site/"] -->|GitHub Actions| PAGES[(GitHub Pages)]
```

### 2.1 スキル（スラッシュコマンド）

人が打つのは次の 5 つです。`/sg-plan` と `/sg-run` は複数の段階・モードを持ち、引数なしなら `next --json` の `stage` で始める場所が決まります。
`/sg-plan` の段階ごとの手順は補助ファイル（`.claude/skills/sg-plan/stages/{drift,outline,design,survey}.md`）、`/sg-run` のモードごとの手順は `.claude/skills/sg-run/modes/{batch,single,plan,review,overview,resolve}.md` にあり、判定した段階・モードのファイルだけを読みます。
ウェーブの進め方と書き手 → チェック → レビュー → 修正の手順は `.spec-gen/pipeline.md` にまとめ、機能（`/sg-run`）とモジュール（`/sg-plan` の design 段階）で共有します。
指示文（スキル・エージェント・pipeline・rules）は英語で、生成物は `document_language`、会話は `communication_language` で書かれます。
指示文が引用する章名とラベルは、install 時に仕様書の言語に合わせて展開されます（[言語](customization.md#言語) を参照）。

| スキル | フェーズ | メインセッションの役割 | 起動するサブエージェント |
|---|---|---|---|
| `/sg-init` | 原本・セットアップ（product → documents → code → site → templates） | 対話・理解の確認・設定の記録（サイト・テンプレート） | sg-source-reader（並列。テンプレート変換にも使う）, sg-code-mapper |
| `/sg-plan` | 計画（drift → outline → design → survey） | 段階の手順ファイルだけを読んで指揮・承認の取り付け。コードが変わっていれば drift 段階で影響範囲だけを戻す | drift: —（CLI が判定） ／ outline: sg-feature-extractor（資料の観点ごとに並列）, sg-outline-architect ／ design: sg-code-mapper（partition）, sg-design-writer（モジュールごとに並列）, sg-reviewer-evidence / consistency ／ survey: sg-feature-extractor（観点ごとに並列）, sg-catalog-integrator, sg-coverage-reviewer（並列。structure を含む）, sg-page-mapper, sg-page-writer（ページごとに並列）, sg-page-reviewer |
| `/sg-run` | プラン・生成・概要書・判断（一括 / `F-xxx` / `--plan` / `--review` / `--overview` / `--resolve`。`--headless` は `spec-gen loop` 用） | ウェーブ単位のオーケストレーション。プランが無い機能は先にプラン作成・承認（既定の `plan.approval: auto` と無人ではクリーンなプランを自動承認し、残りだけ人が承認）（`F-xxx` で 1 機能ずつ、`--review` で再レビュー）。生成対象がないとき／`--resolve` で判断材料の提示・記録。端末の `spec-gen loop` が無人で繰り返し起動できる | sg-planner / sg-plan-reviewer（並列）, sg-spec-writer（N 並列）, sg-reviewer-*（N×3 並列） |
| `/sg-publish` | 公開（終わったら次のサイクルは `/sg-plan`） | 同期・ビルド確認 | — |
| `/sg-help` | — | 現在地の説明 | — |

### 2.2 サブエージェント

| エージェント | 入力 | 出力（書いてよい場所） | 返答 |
|---|---|---|---|
| sg-source-reader | 1 ソース | `sources/<type>/SRC-xxx.md`（索引付きダイジェスト） | ≤15 行 |
| sg-code-mapper | map: code scan ／ partition: インベントリ＋code-map＋骨子 | map: `sources/code-map.md` ／ partition: `design/modules.yaml`, `design/partition-notes.md` | ≤15 行 ／ ≤10 行 |
| sg-outline-architect | 資料の仮説＋製品概要（修正時は人の指示・structure の指摘・DW） | `outline/outline.yaml`, `outline-notes.md`, `changes.md` | ≤8 行 |
| sg-design-writer | 1 モジュール（修正時はレビュー指摘か `drift.md`） | `design/M-xxx/design.md` | ≤5 行 |
| sg-feature-extractor | 1 観点 | `survey/extracts/<lens>.md` | ≤10 行 |
| sg-catalog-integrator | 全 extracts / 指摘（大きいときは shard ごとに並列 → `catalog merge` → 残りの候補だけ） | `survey/features.yaml`, `merge-notes.md`, `glossary.md`（shard: `catalog-parts/<shard>.yaml`） | ≤10 行 |
| sg-coverage-reviewer | 1 観点 | `survey/coverage/<reviewer>.md` | ≤8 行 |
| sg-page-mapper | 機能一覧＋インベントリ＋資料 | `survey/pages.yaml`, `pages-notes.md` | ≤10 行 |
| sg-page-writer | 1 ページ | `pages/P-xxx/page.md` | ≤5 行 |
| sg-page-reviewer | 1 ページ（資料の画像と実画面） | `pages/P-xxx/compare.md` | ≤5 行 |
| sg-planner | 1 機能 | `features/F-xxx/plan.md`（本文） | ≤5 行 |
| sg-plan-reviewer | 1 機能 | `features/F-xxx/plan-review.md` | ≤5 行 |
| sg-spec-writer | 1 機能（修正時はレビュー指摘か `drift.md`） | `features/F-xxx/spec.md` | ≤5 行 |
| sg-overview-writer | 1 大項目または root（`outline packet` のパケット） | `outline/A-xx-*/overview.md`, `outline/overview.md` | ≤5 行 |
| sg-reviewer-evidence | 1 機能 | `reviews/evidence-itN.md` | ≤5 行 |
| sg-reviewer-completeness | 1 機能 | `reviews/completeness-itN.md` | ≤5 行 |
| sg-reviewer-consistency | 1 機能（overview モードでは 1 概要書） | `reviews/consistency-itN.md`（概要書は `review.md`） | ≤5 行 |

共有ファイル（registry / deferred / decisions / 機能・モジュールの status / state / インベントリ / ベースライン / 承認済みの骨子・概要書の stamp）は **どのエージェントも直接書かず CLI 経由**。
骨子（`outline.yaml`）と機能一覧（`features.yaml`）は、統合者と骨子の設計者が段階の中で順番に書きます（並列には書かない）。
CLI は `mkdir` ベースのロックで直列化するので、並列実行しても衝突しません（`test/cli.test.js` の並列テスト参照）。

## 3. 機能のライフサイクル

```mermaid
stateDiagram-v2
    [*] --> identified: feature scaffold
    identified --> planned: sg-planner（check --plan → sg-plan-reviewer）
    planned --> approved: クリーンなら自動（auto）／人（G3）
    approved --> drafting: feature claim（ロック内で選定）
    drafting --> reviewing: check OK（iteration+1）
    reviewing --> done: 全レビュアー pass かつ spec.md 不変
    reviewing --> revising: 指摘あり
    revising --> reviewing: 修正 → check OK
    reviewing --> blocked: iteration = max
    drafting --> needs_info: 範囲不足・情報不足
    needs_info --> planned: /sg-run --resolve
    blocked --> approved: /sg-run --resolve
    done --> revising: 決定の変更・再レビュー・コードの変更（drift）
    approved --> planned: コードの変更（drift。再承認）
```

モジュール（M-xxx）の詳細設計書も同じライフサイクルを使います（人が分割を承認した後の `design scaffold` で `approved` から始まります）。
done / blocked / needs-info から戻る遷移は新しいサイクルとして iteration を 0 から数え直し、前のサイクルのレビューは `reviews/cycle-<k>/` に退避します（上限の回で done になった機能も再レビューでき、判断の後の再生成にも修正の余地が残ります）。
遷移は CLI（`src/lib/features.js` の `TRANSITIONS`）が検証します。「プランを承認せずに書き始める」「上限を超えてループする」
「レビューが approved でないのに done にする」「レビュー中に書き換わった spec.md を done にする」は CLI が拒否します。

## 4. 品質保証の 3 層

```mermaid
flowchart TB
    W["sg-spec-writer<br/>書き手"] --> C1{"① 機械チェック<br/>spec-gen check"}
    C1 -->|NG| W
    subgraph R["② 独立レビュー（並列）"]
        E["evidence<br/>根拠を開いて照合<br/>＝ハルシネーション検出"]
        CP["completeness<br/>分岐・例外・資料の<br/>観点漏れ"]
        CS["consistency<br/>用語・決定・他機能<br/>との整合"]
    end
    C1 -->|OK| E & CP & CS
    E & CP & CS --> S{"review summary"}
    S -->|approved| DONE([done])
    S -->|指摘| W
    S -->|判断が必要| H["③ 人が判断<br/>/sg-run --resolve<br/>DW → DEC"]
    H --> W
```

0. **プランの検査**（承認前）: `check --plan`（参照の実在・読む量）と sg-plan-reviewer（入口・呼び出し・資料の漏れ、重複）。書き手が読む範囲の誤りを、書く前に止める
1. **機械チェック**（決定的）: 必須章・確度ラベル・【確定】のコード根拠・ファイルと行範囲の実在・ID の実在
2. **独立レビュー**（LLM）: 観点を分けた 3 レビュアー（P2・P3 は 2 人、drift で戻ったものは evidence だけ、2 回目以降は前回 pass したものを引き継ぐ）。書き手の要約は渡さない
3. **人の判断**: 業務判断が必要なものだけ。決定は `decisions.md` に残り、以降のエージェントは確定事項として扱う

## 4.1 コード単位の網羅性（機械チェック）

LLM の読解とは独立に、「何も書き漏らしていない」ことを CLI が数えます。

```mermaid
flowchart TB
    CODE[(対象コード)] -->|"code inventory<br/>パターン表＝データ"| INV[("inventory.json<br/>ユニット U-xxxxxxxx")]
    INV --> COV{{spec-gen coverage}}
    SCOPE[("scope.yaml<br/>対象外＋理由")] --> COV
    MODS[("modules.yaml")] -->|① 所属| COV
    DES[("design.md")] -->|② 記載| COV
    FEAT[("features.yaml<br/>plan / spec")] -->|"③ 対応<br/>入口のみ"| COV
    COV --> R1["--gate design<br/>全ファイル・ユニットが<br/>ちょうど 1 モジュール"]
    COV --> R2["check M-xxx<br/>モジュールの<br/>全ユニットを記載"]
    COV --> R3["--gate catalog<br/>全入口が<br/>いずれかの機能"]
```

- ユニットの ID は `種別|ルート|ファイル|名前` のハッシュなので、再スキャンしても変わりません（名前や場所が変わると別のユニットになります）。
- 言語・フレームワークの知識はパターン表（`src/lib/inventory-patterns.js`、データテーブル）だけにあり、プロジェクトは `inventory.patterns` で追加できます。
- パターンは広めに取ります。誤検出は「未対応」として表に出るので、人が理由付きで対象外にできます。見逃しのほうが害が大きいためです。

## 4.2 コード・資料の変更への追従（drift）

最初の `code inventory` が、解析したコードのファイル単位のハッシュをベースライン（`sources/code/snapshot.json`）として記録します。
以後の `/sg-plan` では CLI がいまのコードと比べ、変わったファイルに関係するものだけを見直しに戻します。全体のやり直しは、ベースラインが無いときに人が選んだ場合（`drift apply --all`）だけです。

```mermaid
flowchart LR
    BASE[("snapshot.json<br/>ベースライン")] --> DIFF{{"spec-gen drift<br/>追加・削除・変更"}}
    CODE[(いまのコード)] --> DIFF
    DIFF --> M["モジュール<br/>done → revising"]
    DIFF --> S1["どのモジュールにも属さない<br/>→ design.modules を pending"]
    DIFF --> S2["入口の増減<br/>→ coverage_review を pending"]
    DIFF --> F["根拠が変わった機能<br/>done → revising<br/>approved → planned"]
    DIFF --> RN["位置だけずれた根拠<br/>→ 行番号の付け替え"]
    M & S1 & S2 & F & RN --> APPLY["drift apply [--only]<br/>全部か、人が選んだ<br/>ものだけ戻し、<br/>ベースラインを前へ"]
```

コードルートが git の作業ツリーにあれば、ベースラインは HEAD も記録し、判定は **行単位** になります。根拠 `ev:code:f#La-Lb` の行が変わった機能だけを戻し、
上で行が増減して位置だけずれた根拠は CLI が行番号を付け替えます（ずれたまま残すと、根拠が別の行を指してしまうため）。git が無いときはファイル単位です。

判定は CLI（`src/commands/drift.js`、行範囲の計算は `src/lib/git.js`）が決定的に行い、`/sg-plan` の drift 段階は結果を人に示して了承を得るだけです。
資料も同じ仕組みで追従します。sg-source-reader が資料を読み終えた時点（`digested`）の内容を `sources/docs-snapshot.json` に記録し、
内容が変わった資料は読み直しに戻して（`registered`、`init.documents` を pending → `/sg-init` で読み直して人が確認）、
その資料を `ev:src:` で根拠にしている機能と骨子の項目（`outline.yaml` の `evidence`）、機能一覧（docs-to-catalog・structure の再レビュー）だけを見直しに戻します。Web サイトは `source fetch` で取り直したスナップショットで判定します。

```mermaid
flowchart LR
    DB[("docs-snapshot.json<br/>読んだときの資料")] --> DD{{"spec-gen drift"}}
    DOC[(いまの資料)] --> DD
    DD --> R["資料 → registered<br/>init.documents を pending"]
    DD -->|ev:src 参照| F2["機能 done → revising<br/>approved → planned"]
    DD -->|骨子の evidence| O2["outline.hypothesis・<br/>skeleton_approved を pending<br/>outline/drift.md"]
    DD -->|機能一覧がある| S3["survey.coverage_review を pending<br/>survey/drift.md"]
```

戻った項目には `drift.md`（変わったファイル・資料の一覧）が置かれ、書き手はそれを渡されて該当箇所だけを更新します。
戻ったあとは通常の段階の判定に従って、資料の読み直し（`/sg-init`）→ 骨子の見直しと承認（骨子が根拠にする資料が変わったとき）→ 詳細設計 → 機能一覧 → プランの再承認 → `/sg-run` での仕様書の更新、の順に進みます。

## 4.3 骨子と上位の整合（機械チェック）

機能仕様書は骨子（`outline/outline.yaml`）の 3 階層目として書かれます。階層の整合は CLI が数えて確かめ、LLM のレビュアーは中身（境界・重さ・名前）に集中します。

```mermaid
flowchart TB
    OL[("outline.yaml<br/>大項目 A-xx → 中項目 A-xx-yy")] --> OC{{"outline check"}}
    FY[("features.yaml<br/>outline: A-xx-yy")] --> OC
    OC --> E1["全機能がちょうど 1 つの<br/>有効な中項目"]
    OC --> E2["機能の無い中項目なし<br/>中項目の無い大項目なし"]
    AP[("approved.yaml<br/>承認済みの骨子")] --> DF{{"outline diff / summary"}}
    OL --> DF
    DF --> D1["追加・対象外・改名・移動<br/>承認時に人へ"]
    SP[("spec.md（子）")] --> ST{{"outline status"}}
    OV[("overview.md<br/>stamp")] --> ST
    ST --> S1["waiting / ready /<br/>stale / current"]
    DW[("deferred.yaml<br/>structure DW")] --> HL{{"骨子の健全性<br/>status --plan / next"}}
    OC --> HL
    DF --> HL
    HL --> R1["outline review<br/>検査エラーなら /sg-run を待たせる"]
```

| 検査 | いつ | 何を保証するか |
|---|---|---|
| `outline check` | 骨子の作成時、機能一覧の統合・網羅性レビュー・承認時 | 骨子の形（ID・2 階層・空の大項目なし）と、機能の配置（全機能が 1 つの中項目、空の中項目なし）。偏りは警告 |
| `outline diff` / `summary` | 機能一覧の承認（G2） | 資料から立てた骨子を、コードがどう変えたか（人が差分を承認） |
| `outline check A-xx` | 概要書を書いた後 | 必須の章と図、全中項目・全機能への言及、根拠参照の実在 |
| `outline status` | `next` の判定 | 大項目の機能がすべて done なら概要書を書く。書いた後に子の spec.md や骨子が変わったら stale（ハッシュで判定） |
| 骨子の健全性（`status --json` の `outline_health`） | 機能一覧の承認後、`status --plan` / `next` のたび | 未解決の structure DW・承認後の骨子の変更（`outline diff`）・`outline check` のエラーを数える。どれかがあれば `/sg-plan outline review` を示す（エラーは `/sg-run` より先、それ以外は `also` で並行、生成が尽きたら概要書より先） |
| `outline approve --skeleton` | 骨子の承認（G1c） | 構造だけを検査して承認する（機能一覧はこの後に埋める・更新する）。G2・見直し・`--resolve` では配置まで検査する |
| `check`（`diagram` 属性） | 仕様書・設計書・概要書 | 図が必要な章に Mermaid の図がある |

## 5. コンテキスト管理（BMAD との対応）

| BMAD | spec-gen |
|---|---|
| チケット（initiative/epic/story.md）が唯一の正 | `features.yaml`（機能の正）＋ `plan.md`（作業パケット）＋ `spec.md` |
| Sofia が出典付きで決定をチケットに移す | sg-catalog-integrator / sg-planner が `ev:` 付きで移す。人の決定は DEC |
| `tickets.py`（決定的な状態管理） | `spec-gen` CLI |
| plan ファイルの status | plan.md frontmatter の status / iteration / history |
| `hitl` / checkpoint | `rules/hil.md` の G0〜G5 |
| Build は毎回新しいチャット | 書き手・レビュアーはサブエージェント（毎回新しいコンテキスト）。メインは段階・モードごとに `/clear` |
| customize.toml の 3 層上書き | テンプレート: workspace > custom > default、設定: config.yaml < custom/config.yaml |
