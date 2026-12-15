# Workflow — セッションの流れ

人が打つコマンドは 4 つ（と `/sg-help`）で、次のサイクルを回します。各コマンドは **1 つ以上のセッション** で行い、
1 セッションで扱うのは 1 段階（1 モード）です。セッションの終わりには必ず状態がファイルに残り、`/clear` してから同じコマンドを打てば続きから再開します。
どこから始めるかは CLI（`npx spec-gen next --json` の `stage`）が状態から決めます。

```mermaid
flowchart LR
    INIT["/sg-init<br/>原本・セットアップ"] --> PLAN["/sg-plan<br/>drift → design<br/>→ survey"]
    PLAN --> RUN["/sg-run<br/>プラン・生成・判断"]
    RUN --> PUB["/sg-publish<br/>公開"]
    PUB -->|次のサイクル| PLAN
```

段階・ウェーブ・判断の区切りごとに `/clear` し、同じコマンドを打てば続きから再開します。

1 回のセッションの中では、次のように進みます（メイン＝メインセッション、workspace＝`sg-workspace/`）。
`status` / `next --json` はスキルの起動時に自動で読み込まれます。サブエージェントは担当・入力・出力先を指示されて並列に動き、
結果はファイルに書いて、メインには 15 行以内の要約だけを返します。

```mermaid
sequenceDiagram
    actor H as 人
    participant M as メイン
    participant A as サブエージェント
    participant CLI as CLI
    participant WS as workspace

    H->>M: /sg-xxx
    M->>CLI: status / next --json
    CLI-->>M: 現在地・次の一手
    loop ステップごと
        M->>H: 質問・確認
        H-->>M: 回答・資料の場所
        M->>CLI: state set in-progress
        M->>A: 並列起動
        A->>WS: 結果を書く
        A->>CLI: defer add など
        A-->>M: 短い要約
        M->>H: 理解の確認（HIL）
        M->>CLI: state set done
    end
    M->>CLI: log "引き継ぎ"
    M->>H: /clear → 次のコマンド
```

## 0. インストール

```bash
npm install -D github:mike-sugimoto/spec-gen#v0.4.0 && npx spec-gen install
# spec-gen を開発中なら: npm install -D /path/to/spec-gen && npx spec-gen install
```

`install` は最後に `doctor` と同じ環境診断（ローカル依存・Node・変換ツール・ソースの所在）を実行し、問題があれば ✖ で示します。診断だけをやり直すときは `npx spec-gen doctor`（何も変更しない）。

`install` は Claude Code の権限も設定します。並列のサブエージェントが権限の確認で止まらないようにするためです。

| 許可 | 書き込み先 | 追加するタイミング |
|---|---|---|
| `Bash(npx spec-gen *)`、`Edit(/sg-workspace/**)`、`Bash(markitdown *)`、`Bash(pandoc *)` | `.claude/settings.json` | `install` |
| `WebFetch(domain:<host>)` | `.claude/settings.json` | `source add --type website` |
| `Read(//<リポジトリ外の絶対パス>/**)`（フォルダは `additionalDirectories` と `Edit` の deny も） | `.claude/settings.local.json`（git 管理外） | `source add`（リポジトリ外のコード・資料） |
| PreToolUse フック `spec-gen hook bash`（許可ではなく差し戻し） | `.claude/settings.json` | `install` |

フックは `sg-*` のサブエージェントが、確認で止まるシェルの書き方（ループ・変数・`sed`・ファイルへのリダイレクトなど）をしたときに、実行せず代わりの方法を伝えます。詳しくは [customization.md の権限の節](customization.md)。

別のマシンでは `npx spec-gen install` を再実行すると、registry に登録済みのソースの許可が作り直されます。
対象コードの置き場所がマシンごとに違う場合は、`npx spec-gen doctor` が見つからないソースを示すので、`npx spec-gen source locate SRC-xxx <path>` で場所を登録します（`sources/locations.local.yaml`、git 管理外）。

対話で聞かれること: 製品名、会話の言語、仕様書の言語、workspace / site のフォルダ名、並列数。`--yes` で既定値。

## 1. `/sg-init` — 原本づくりとセットアップ

| ステップ | 人がすること | spec-gen がすること | 成果物 |
|---|---|---|---|
| product | 製品について答える | 製品概要を作成し確認を取る | `sources/product-brief.md` |
| documents | 外部公開資料 → 既存設計書 → 補足資料の順に、URL・ファイルを渡す（`inbox/<区分>/`。無い／古いも申告） | 登録 →（Web は `source fetch` で原文を保存）→ sg-source-reader を並列起動 → 区分ごとに要約を確認 | `sources/{public-docs,design-docs,supplements}/SRC-xxx.md`, `sources/converted/SRC-xxx/` |
| code | ソースの場所を教える・対象外を指定 | `code scan`（言語非依存）→ sg-code-mapper | `sources/code/SRC-xxx-scan.md`, `sources/code-map.md` |
| site | 公開先の URL・base、コードへのリンク、公開範囲を決める。`npm install` を実行 | GitHub Pages + Astro/Starlight の確認 → `site init` | `.spec-gen/custom/config.yaml`, `docs-site/`, `.github/workflows/deploy-docs.yml` |
| templates | 社内テンプレートがあれば渡す。必須章を決める。章立ての変更希望を伝える | 機能仕様書テンプレート（Office 文書は変換して章に `sg:section` マーカーを付ける）とサイトの章立て。既定のままなら何も置かない | （変更したときだけ）`outputs/templates/feature-spec.md`, `outputs/templates/root-structure.yaml` |

product〜code で「原本」（registry に登録され、人が確認したソース一式）ができ、site・templates で公開サイトと仕様書の形を決めます。資料が多いときは documents の途中で区切れます（どこまで読んだかはソースごとの status で registry に残るので、`/sg-init` で続きから再開します）。

## 2. `/sg-plan` — 計画（コード・資料の変更の反映 → 詳細設計 → 機能一覧）

`/sg-plan` は計画の段階（コード・資料の変更の反映・詳細設計・機能一覧）を 1 つのコマンドで受け持ちます。機能ごとのプランは `/sg-run` が作ります（3.0）。どこから始めるかは CLI（`npx spec-gen next --json` の `stage`）が状態から決めるので、
人は段階ごとに `/clear` → `/sg-plan` と打つだけです。段階は手順ファイル（`.claude/skills/sg-plan/stages/{drift,design,survey}.md`）に分かれており、
メインセッションは判定した段階のファイルだけを読みます。1 セッションで扱うのは 1 段階です。

始める前に、`/sg-plan` は残りの対応と次に取り組む場所（◀）を表（`npx spec-gen status --plan`）で示します。
新しい段階・ステップに入るときは了承を得てから作業に入ります。`/sg-plan design run` のように引数で行き先を指定したときと、
前のセッションで始めたステップの続き（`next --json` の `resume: true`。ステップが in-progress、または詳細設計のウェーブが始まっている）のときは、表を示してそのまま続けます。

| 段階 | 残りの対応 | 次に取り組む |
|---|---|---|
| 詳細設計 | 分割の承認 → 設計書の作成 | ◀ 分割の承認 |
| 機能一覧 | 機能の抽出 → 統合 → 網羅性レビュー → 機能一覧の承認 → ページ整理 → ページの承認 | |

機能一覧の承認後に残っているのがページ層（ページ整理・ページの承認）だけなら、`/sg-run` と並行して進める作業として ◀ が付きます。

```mermaid
flowchart LR
    S["/sg-plan"] --> N{"next --json<br/>stage"}
    N -->|drift| DR["2.0 drift<br/>コード・資料の変更の反映"]
    DR -.戻った段階から.-> N
    N -->|design| D["2.1 design<br/>詳細設計"]
    N -->|survey| V["2.2 survey<br/>機能一覧"]
    N -->|build / publish| X["/sg-run・/sg-publish を案内"]
```

段階を明示することもできます: `/sg-plan drift`、`/sg-plan design [step | run N]`、`/sg-plan survey [step]`、（`F-xxx` や `--approve` は `/sg-run` に移りました）。

### 2.0 drift 段階 — コード・資料の変更の反映（2 回目以降のサイクル）

初回の design 段階の `code inventory` が、解析したコードのファイル単位のハッシュ（ベースライン）を記録します。資料は、sg-source-reader が読み終えた時点（`digested`）の内容を記録します。
以後、`/sg-plan`（`next`）はいまのコードと資料をベースラインと比べ、変わっていればまずこの段階に入ります。Web サイトの変化は `source fetch` で取り直したときに分かります。

| ステップ | 人がすること | spec-gen がすること |
|---|---|---|
| 確認 | 影響範囲を見て、全部戻すか（apply）、一部だけ戻すか（apply --only）、見直し不要か（accept）を決める | `drift`: 追加・削除・変更、判定の単位（git があれば行単位）、影響するモジュール・機能、位置だけずれた根拠、新しい入口・消えた入口、内容が変わった資料とそれを根拠にする機能、機能一覧の更新要否 |
| 反映 | — | `drift apply [--only <ID・modules・catalog>]`: 影響するもの（または選んだもの）だけを戻し（モジュール・機能は revising、承認済みプランは planned、変わった資料は registered と init.documents を pending、design / survey のステップは pending）、位置だけずれた根拠の行番号を付け替え、`drift.md` を置き、ベースラインを前へ |

**小さな drift はそのセッションで続けます。** `drift apply` は戻した作業の量から、続きをこのセッションで済ませられるか（`followup.inline`）を決めます。
読み直す資料が `drift.inline_max_documents`（既定 5）件以内、更新するモジュールが 1 ウェーブ（`build.parallel`）以内で、モジュール分割の見直しが無ければ、
人の了承のあと同じセッションで、資料の読み直し → モジュールの詳細設計の更新 → 機能一覧の軽い更新（`next` の順）まで進め、`/clear` → `/sg-run` に引き渡します（手順は `sg-plan/stages/drift-followup.md`）。
これを超えるとき（または `drift.inline: false`）は、次のように段階ごとに区切ります。

戻ったあとは `/clear` → `/sg-plan` で、戻った段階から通常どおり進みます（資料を読み直す場合は先に `/sg-init` が案内され、変わった資料だけを読み直して前回からの変化を確認します。モジュール分割の見直しは未割り当てファイルだけ、機能一覧は新しい入口と変わった資料だけ、プランは再承認）。
revising に戻った仕様書は `/sg-run` が `drift.md` を書き手に渡して更新します。ベースラインの無い古いワークスペースでは、`drift accept`（いまのコードを基準にする）か `drift apply --all`（全体を再調査）を選びます。

### 2.1 design 段階 — 詳細設計（システム構造）

機能仕様を抽出する前に、コードを **構造の単位（モジュール）** で読み切ります。後の機能抽出とプラン作成はこの詳細設計書を出発点にするので、
コードを最初から読み直す必要がなくなります。あわせて、コード単位のインベントリで「書き漏らしがない」ことを機械的に確かめます。

```mermaid
flowchart TB
    subgraph P0["仮説（外側から）"]
        direction LR
        OUT["outline<br/>資料の観点だけ抽出<br/>sg-feature-extractor"]
    end
    subgraph P1["分割"]
        direction LR
        INV["inventory<br/>コード単位"] --> MOD["modules<br/>sg-module-partitioner"] --> G1{"gate design<br/>全ファイルが<br/>ちょうど 1 モジュール"}
        G1 -->|NG| MOD
    end
    subgraph P2["承認"]
        direction LR
        AP{{"modules_approved<br/>人が承認"}} --> SC["design scaffold<br/>packet.md"]
    end
    subgraph P3["生成（並列）"]
        direction LR
        W["sg-design-writer"] --> CK{"check M-xxx<br/>全ユニットを記載?"}
        CK -->|NG| W
        CK -->|OK| RV["evidence /<br/>consistency"] --> DONE([done])
        RV -->|指摘| W
    end
    P0 -.->|"機能の仮説（語彙・資料での記載）"| P1
    P0 -.-> P3
    P1 -->|OK| P2 --> P3
```

| ステップ | 内容 | 成果物 |
|---|---|---|
| inventory | `code inventory` でコード単位を抽出（初回はコードのベースラインも記録）。件数が不自然なら、パターンの追加（`inventory.patterns`）や対象外（`scope.yaml`、理由必須）を人と決める | `sources/code/inventory.{json,md}`, `sources/code/scope.yaml`, `sources/code/snapshot.json` |
| outline | **資料から機能の仮説を立てる**（functional-spec / user-manual / ui / external-api の観点だけ。コードは読まない）。資料が無ければ `skipped`。drift では変わった資料の観点だけ再実行 | `survey/extracts/<lens>.md` |
| modules | sg-module-partitioner がモジュールに分割。`coverage --gate design` が通るまで（未所属・重複 0）。drift で戻ったときは未割り当てのファイルだけを足す | `design/modules.yaml` |
| modules_approved | 人が分け方を承認（G1b）→ `design scaffold`（drift 後は `--refresh` で既存 packet のユニット一覧も更新） | `design/M-xxx-slug/packet.md` |
| 生成 | `/sg-run` と同じパイプライン（claim → 書き手並列 → check → レビュアー並列 → 修正）をモジュールに適用 | `design/M-xxx-slug/design.md` |

**なぜ outline を設計の前に置くか（分析の流れ）**: コードだけからは「どう作られているか」は分かっても「利用者が何をするか」は分かりません。逆に資料だけの機能一覧は、古い・書かれていない・実装されていないものが混ざります。
そこで **外側から仮説 → 内側から事実 → 突き合わせ** の順にします。

| 順 | 向き | 何をするか | 役割 |
|---|---|---|---|
| 1 | 外側 → 内側 | outline: 資料（機能仕様・マニュアル・画面・外部 API）から機能の仮説を立てる | 業務の語彙を与え、分割と設計の「探すもの」を決める。**仮説は【推定】止まり** |
| 2 | 内側（事実） | modules / 設計: コードの構造で分割し、入口ユニットを全件書く。「9. 機能の手がかり」に資料での記載を対応づける | コードが事実。網羅は `coverage` で機械的に証明 |
| 3 | 突き合わせ | survey の merge: 機能を `both` / `docs-only` / `code-only` に分類し、片側だけのものを DW にする | 資料にしかない＝未実装・廃止の疑い、コードにしかない＝隠れ機能・未記載 |

モジュール分割そのものは **コードの構造で決め**、仮説は語彙とチェックの材料に使うだけです（資料に合わせてコードの記述を曲げない）。

小さなコードでは、ユーザーの了承を得て詳細設計書づくり（outline・modules・modules_approved）を `skipped` にできます。
ただし **inventory は飛ばせません**（コードのベースラインを記録して drift を検知し、入口ユニットで網羅性を検査するため。コードのソースが登録されていれば CLI が skipped を拒否します）。

### 2.2 survey 段階 — 機能一覧

```mermaid
flowchart TB
    subgraph EX["extract（並列）"]
        direction LR
        L1[functional-spec] ~~~ L2[user-manual] ~~~ L3[ui] ~~~ L4[external-api] ~~~ L5["code / design-…"]
    end
    subgraph CR["coverage_review（並列）"]
        direction LR
        R1[docs-to-catalog] ~~~ R3[cross-check] ~~~ G{{"coverage --gate catalog<br/>全入口がいずれかの機能"}}
    end
    EX --> MG["merge<br/>sg-catalog-integrator → features.yaml<br/>fail の指摘もここで直す（最大 2 往復）"]
    MG --> CR
    CR --> AP{{"catalog_approved<br/>人が承認"}} --> SC[feature scaffold]
    CR -.->|決まらないもの| DW[("deferred.yaml<br/>DW-xxx")]
```

drift で coverage_review から戻ったときは、レビュアーを起動せず `coverage --gate catalog` から始め、新しい入口・消えた入口だけを反映します（既存の機能 ID は変えません）。

大きなコードは code 観点を領域ごとに分割して並列化します。決まらないものは **必ず DW として記録** し、後で `/sg-run --resolve` でたどれます。

**統合（merge）も大きければ分けます。** `npx spec-gen catalog plan` が抽出結果の推定トークンを測り、`survey.merge_max_tokens`（既定 6 万）以内なら従来どおり 1 体の sg-catalog-integrator で統合します。
超えるときは、コード側の抽出（code / code-* / design-*）をモジュール群ごとの shard に分けます。資料側の行は、その shard の抽出や詳細設計書が同じ `ev:src:SRC-xxx#anchor` を引用していればその shard へ、
どこにも引用されていなければ docs 用の shard（資料のみの候補）へ機械的に振り分けます。

```mermaid
flowchart LR
    PL["catalog plan<br/>大きさを測り<br/>shard に分ける"] --> S1["integrator<br/>part-01"] & S2["integrator<br/>part-02"] & SD["integrator<br/>docs-01"]
    S1 & S2 & SD --> MG["catalog merge<br/>ID を振る<br/>重複の候補・<br/>引用されない資料の行"]
    MG --> FN["integrator（最後）<br/>候補だけを解消<br/>DW を記録"]
```

shard ごとの統合は並列で、ID の無い部分カタログ（`survey/catalog-parts/<shard>.yaml`）を書きます。`catalog merge` が結合して ID を振り、
shard をまたぐ重複の候補（同じ入口ユニット・同じ資料のアンカー・同じ名前）と、どの機能にも引用されていない資料の行を `survey/merge-candidates.md` に出します。
最後の統合エージェントはこの候補だけを解消します。分割での統合は新しい機能一覧を作るときだけで、機能が scaffold された後は、従来どおり既存の features.yaml を少しずつ直します。

資料の観点（functional-spec / user-manual / ui / external-api）の抽出は design 段階の outline で済んでいるため、ここで起動するのは code / design 観点だけです（outline を飛ばした場合は従来どおりここで起動）。
機能抽出の code 観点は、詳細設計書の「3. 入口」「9. 機能の手がかり」を出発点にします。コードの入口の網羅は LLM のレビュアーに任せず、
sg-catalog-integrator が `coverage` の「どの機能にも対応していない入口ユニット」を全件割り当て、`coverage --gate catalog` で機械的に確認します。
レビュアーは資料側の漏れ（docs-to-catalog）と、粒度・重複・インベントリの拾い漏れ（cross-check）に集中します。

#### pages（survey の続き。`/sg-run` と並行）— ページ単位のまとめと画面キャプチャ

機能一覧が承認されると、**ページ（画面）単位**でまとめます。仕様書のサイトはページ一覧が入口になり、各ページに画面イメージと、そこから使う機能へのリンクが並びます。

ページ層は承認済みの機能一覧だけを入力にし、機能仕様の完成を待ちません。そのため **`/sg-run` を止めません**。機能一覧の承認が終われば、`/sg-run`（と `spec-gen loop`）でプラン作成・生成を始められ、ページ層は別のセッションで並行して進められます。

- `next` は生成できる機能がある間は `/sg-run` を示し、残っているページ層を `also`（`status` では `also` の行）として併記します。`/sg-plan` は `also` を見てページ層から始めます
- 生成できる機能がなくなると、`next` は判断待ち（`--resolve`）や公開より先に、残っているページ層（`/sg-plan survey pages`）を示します
- テスト環境が用意できるまで撮影を待つ場合も、機能仕様の生成は先に進めておけます。pages ステップの最初に、ページ層を使うか・テスト環境があるかを確認します

```mermaid
flowchart TB
    M["map<br/>sg-page-mapper → pages.yaml<br/>page check → page scaffold"] --> C["capture<br/>page capture（Playwright）<br/>テスト環境の画面を撮影"]
    C --> D["compare<br/>page compare → sg-page-reviewer<br/>入力資料の画像と実画面の差分"]
    D --> W["write<br/>sg-page-writer（ページごとに並列）<br/>check P-xxx"]
    W --> AP{{"pages_approved<br/>人が承認"}}
```

- 画面の無い製品は **api / command ページ** が入口です。外部仕様の資料があればそれを基にし、無ければコードから導いた外部仕様案を、承認のときに人へ全文で示します
- 撮影にはテスト環境の URL が必要です（`capture.base_url`、ログインが要るなら `capture.storage_state`）。アプリを動かせないときは、画像を `pages/P-xxx-*/shots/` に置けば同じに扱えます
- 入力資料に画面イメージがあれば（`doc_images`）、実画面と自動で対応づけ（粗い類似度の目安）、sg-page-reviewer が画像を見比べて `compare.md` に差分を書きます。判断が要る差分は DW になります
- ページ層を使わない場合は `npx spec-gen state set survey.pages skipped`（と `pages_approved`）で飛ばせます
- ページは機能の ID で機能仕様とつながります。サイトでは機能仕様の末尾にも「この機能を使うページ」が付きます

## 3. `/sg-run` — 機能ごとのプランと仕様書の生成

### 3.0 プラン（`/sg-run` の最初の段）

プランが無い機能（`identified`）や承認待ちのプラン（`planned`）があれば、`/sg-run` は自動でプランから始めます（手順は `.claude/skills/sg-run/modes/plan.md`）。ウェーブごとに「そのウェーブで書く分だけ」を直前に作る（先回りしすぎない）ので、プランを作る → 承認 → 生成が 1 コマンドで続きます。

1. 作成: `identified` の機能に sg-planner を並列起動 → `check --plan`（参照の実在・読む量）→ `planned`
2. 同じセッションで sg-plan-reviewer を機能ごとに並列起動（入口・呼び出し・資料の漏れ、他機能との重複）。concerns なら planner が 1 回直す。
   小さくクリーンなプラン（機械チェック 0 エラー・関係するモジュールが 1 つ以下・読む量が目安の半分以下・drift で戻ったものでない）はレビューを省きます（`plan.review: auto`。`true` なら全件、`false` なら無し）
3. 承認（G3）は `plan.approval`（`.spec-gen/custom/config.yaml`）で決まります。
   - `auto`（既定）: `review plans --approve-clean` が、機械チェックが 0 エラー・読む量が目安以内（ファイル数・推定トークン）で、プランレビューが `pass`（または不要）のものを自動承認します。
     残ったもの（concerns・`OVERSIZE`・機械チェックのエラー）だけを、対話の `/sg-run` が下の表で人に見せます。無人では `planned` のまま人を待ちます
   - `manual`: すべてのプランを人が承認します。`review plans --sheet` の表（CLI がプランから抜き出したスコープ・入口と読む量・論点・確認事項・重大な指摘。1 機能 1 行）で一括承認 → `approved`（読むコードが多すぎる機能は分割を提案。目安は 20 ファイルまたは推定 4 万トークン、`check --plan` と承認表に出ます）。1 セッションで扱うのは最大 10 機能で、残りは次の `/sg-run` で続きます
   - 無人（`--headless`、`spec-gen loop`）は常に `auto` と同じです
4. drift で approved から planned に戻った機能は、表に「コード変更」と出ます。`check --plan` がエラー（消えたファイル・行範囲外）なら planner が `drift.md` を見て直してから承認します

```mermaid
flowchart LR
    P[sg-planner<br/>並列] --> C1[check --plan] --> R[sg-plan-reviewer<br/>並列]
    R -->|concerns 1 往復| P
    R --> H{{"承認 G3<br/>auto（既定）: クリーンなものは自動<br/>残りと manual: 人"}}
    H --> W["書き手 → check → レビュー（3.1）"]
```

`/sg-run --plan [N]` はプランの作成と承認だけを行い、生成はしません（たくさんのプランをまとめて承認したいとき）。

### 3.1 生成

| 打ち方 | モード |
|---|---|
| `/sg-run` | 一括。プランが無い・承認待ちの機能は先にプラン作成・承認（3.0）。生成できる機能（再開待ち・approved）がなく、人の判断待ちがあれば判断モード（4 章） |
| `/sg-run --plan [N]` | プランの作成・レビュー・承認だけ（生成しない） |
| `/sg-run N` / `--waves K` | 一括のみ（判断モードに入らない） |
| `/sg-run N --headless` | 一括を無人で（質問しない。`spec-gen loop` が使う。下の「無人で回す」） |
| `/sg-run F-xxx` | 1 機能ずつ、各ステップで報告（プランが無ければ先に作る） |
| `/sg-run F-xxx --review [reviewer...]` | 手で直した仕様書・done の仕様書の再レビュー |
| `/sg-run --resolve [DW-xxx \| F-xxx]` | 判断モード（4 章） |

一括モードでは、承認済みの機能を N 件ずつウェーブで処理します。

```mermaid
flowchart TB
    subgraph WAVE["1 ウェーブ（N=3 の例）"]
        direction TB
        A1[書き手 F-001] & A2[書き手 F-002] & A3[書き手 F-003] --> B[check × 3]
        B --> C["レビュアー（2〜3 人）× 3 並列"]
        C --> D{summary}
        D -->|approved| DONE([done])
        D -->|changes| A1
    end
    WAVE --> REPORT[結果表 + log] --> Q{続ける?}
    Q -->|はい| WAVE
    Q -->|区切る| CLR["/clear → /sg-run"]
```

新規の機能は `feature claim` で **選定と drafting への変更を 1 回のロックで** 行うので、2 つのセッション（または無人ループと対話セッション）が同時に `/sg-run` しても同じ機能を取り合いません。
再開候補のうち直近に更新された機能は `active` と表示され、別セッションが作業中でないか確認してから再開します。
レビュー中に spec.md が書き換えられた場合は `review summary` が `stale` を返し、そのレビューでは `done` にできません。

レビュアーは `review summary` が決め、足りない分（missing）だけを起動します。

- 優先度: P0 / P1 は 3 人、P2 / P3 は evidence と completeness の 2 人（`build.reviewers_by_priority`。plan.md の `reviewers` を直せば機能ごとに変えられます）
- 2 回目以降: 前の回で pass したレビュアーは引き継ぎ（`carried_from`）、落ちたものと evidence だけを再実行します（修正で根拠の行が動くため evidence は毎回）
- drift で戻った done の機能: evidence だけ（`build.drift_reviewers` / `design.drift_reviewers`）

手順はモードごとのファイル（`.claude/skills/sg-run/modes/*.md`）にあり、`/sg-run` は判定したモードのファイルだけを読みます。ウェーブの進め方は `.spec-gen/pipeline.md` にあり、/sg-plan の design 段階と共有しています。

1 機能ずつ様子を見ながら進めたいときは `/sg-run F-xxx`（各ステップで報告し、修正方針に口を挟める）。
手で直した仕様書や done の仕様書を見直すときは `/sg-run F-xxx --review [reviewer...]`。

drift で `revising` に戻った仕様書も、再開対象として同じウェーブで処理されます。書き手にはレビュー指摘の代わりに `drift.md`（変わったファイルの一覧）を渡し、
該当する記述と根拠だけをいまのコードに合わせます（iteration は 0 から数え直し）。done になると `drift.md` は CLI が消します。

### 無人で回す（`spec-gen loop`）

承認済みの機能が多いときは、端末（Claude Code の外）で `npx spec-gen loop` を実行すると、夜間などに無人で生成を進められます。

```mermaid
flowchart TB
    START["npx spec-gen loop --parallel N"] --> FIRST{"next が init・drift・<br/>design・survey?"}
    FIRST -->|はい: 先にやるべきことがある| STOP["停止（人の出番）"]
    FIRST -->|いいえ| WORK{"生成できる機能がある?<br/>承認済み（依存を満たす）・未計画・<br/>途中（別セッションが作業中でない）"}
    WORK -->|ない| STOP
    WORK -->|ある| LIM{"上限<br/>回数・時間・コスト"}
    LIM -->|超えた| STOP
    LIM -->|まだ| RUN["claude -p &quot;/sg-run N --headless&quot;<br/>新しいセッションで 1 ウェーブ"]
    RUN --> CHK{"失敗・時間切れ・<br/>何も変わらない?"}
    CHK -->|はい| STOP
    CHK -->|いいえ| FIRST
```

未計画の機能は無人のセッションがプランも作って自動承認し（クリーンなものだけ）、そのまま生成します。自動承認できないプランや人の判断待ちがあっても、生成できる機能があるあいだは止まりません（それらは並行して人が進められます）。
一方、drift・詳細設計・機能一覧が残っているときは、古いコード・資料・機能一覧のまま書き進めないよう、生成できる機能があっても止まります（ページ層は並行の作業なので、残っていても止まりません）。

| オプション | 既定（`loop.*` で変更可） | 意味 |
|---|---|---|
| `--parallel N` | `build.parallel` | 1 ウェーブで扱う機能数 |
| `--max-runs K` | 20 | セッションの最大起動回数 |
| `--max-minutes M` | 480 | 全体の最大時間 |
| `--max-cost USD` | 0（上限なし） | `claude -p` が報告する費用（`total_cost_usd`）の合計の上限 |
| `--run-timeout M` | 120 | 1 回のセッションの最大時間（超えたら止めて停止） |
| `--claude <bin>` / `--claude-args "<args>"` | `claude` / なし | 起動する Claude Code と、追加の引数（例: `--model sonnet`） |
| `--dry-run` | — | 起動内容と止まる条件を表示するだけ |

- 各回の結果（終了コード・時間・費用・状態の変化・session_id）は `sessions/loop.jsonl` に、終わったときの要約は `sessions/log.md` に残ります
- 1 回のセッションで機能の状態が何も変わらなかったら止まります。`claude -p` は権限の確認ができず、許可されていない操作で止まるためです。
  先に対話の `/sg-run` で 1 ウェーブ回して確認が出ないことを確かめてから無人にしてください（必要な許可は install と `source add` が追加します）
- 同じワークスペースで loop は 1 つだけ動かせます（二重起動は拒否）。対話の `/sg-run` と同時に動いても、`feature claim` のロックで同じ機能は取り合いません
- 止まった後は、`next` が示すコマンド（`/sg-run`、`/sg-run --resolve`、`/sg-plan` など）を人が実行します

## 4. `/sg-run --resolve` — 判断

`/sg-run` を引数なしで起動して生成できる機能がないとき、または `/sg-run --resolve [DW-xxx | F-xxx]` で明示したときの判断モードです。
DW（question / gap / conflict / todo。どのフェーズで登録されたものも対象）、`needs-info`、`blocked` を、判断材料（根拠・選択肢・推奨）付きで 1 件ずつ解消します。
生成と判断は同じセッションで続けず、`/clear` → `/sg-run` で区切ります。数値付きの `/sg-run N`（無人ループの形）は判断モードに入りません。
決定は `decisions.md`（DEC-xxx）に残り、影響する機能は状態を戻して再生成されます。

## 5. `/sg-publish` — 公開

`check --all` → `site sync` → `npm run build` → push で GitHub Pages。既定では `done` の機能だけ公開し、ドラフトは `--include-drafts`。
公開が終わったら `/clear` → `/sg-plan` で次のサイクルに入ります。コードが前回の解析から変わっていれば drift 段階から始まります。変わっていなければ（`next` が `/sg-run` を示します）未計画の機能・追加した機能は `/sg-run` がプラン作成から再開します。

## コンテキストを溢れさせないための目安

| 状況 | 対処 |
|---|---|
| 資料が 10 件以上 | /sg-init の documents を区分ごとに区切る（`/clear` → `/sg-init` で未読のソースから再開） |
| コードが数千ファイル以上 | /sg-plan の design 段階でモジュールに分け、survey 段階の code 観点はモジュールのまとまりごとに分割 |
| 1 モジュールが 80 ファイル・入口 30 件を大きく超える | /sg-plan の design 段階（modules ステップ）で分割する |
| 機能抽出の結果が 1 つのコンテキストに収まらない | `catalog plan` が統合を shard に分ける（`survey.merge_max_tokens`） |
| 1 機能で読むコードが 20 ファイル超 | /sg-run のプラン承認時に機能を分割 |
| コードの変更が大きく、多くのモジュール・機能が戻る | drift の確認で範囲を見る。戻した後はいつもどおり段階・ウェーブごとに `/clear` して進める（`/sg-run N` の N で一度に扱う数を調整） |
| /sg-plan・/sg-run のやり取りが長くなった | ステップ・ウェーブの区切りで `/clear` → 同じコマンド |
| どこまで進んだか分からない | `/clear` → `/sg-help` |
