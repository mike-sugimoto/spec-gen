# Workflow — セッションの流れ

人が打つコマンドは 4 つ（と `/sg-help`）で、次のサイクルを回します。各コマンドは **1 つ以上のセッション** で行い、
1 セッションで扱うのは 1 段階（1 モード）です。セッションの終わりには必ず状態がファイルに残り、`/clear` してから同じコマンドを打てば続きから再開します。
どこから始めるかは CLI（`npx spec-gen next --json` の `stage`）が状態から決めます。

```mermaid
flowchart LR
    INIT["/sg-init<br/>原本・セットアップ"] --> PLAN["/sg-plan<br/>drift → outline<br/>→ design → survey"]
    PLAN --> RUN["/sg-run<br/>プラン・生成・<br/>概要書・判断"]
    RUN --> PUB["/sg-publish<br/>公開"]
    PUB -->|次のサイクル| PLAN
```

仕様書は **上から下へ書き、下から上へ確かめます**。資料から骨子（大項目・中項目）を先に作り、コードで機能を埋めながら骨子を直し、
機能仕様が揃った所から大項目の概要書・システム全体の概要へ積み上げます。

```mermaid
flowchart TB
    subgraph TD["上から下へ（/sg-plan）"]
        direction TB
        SK["① 骨子<br/>資料・製品概要から<br/>大項目 → 中項目（承認）"] --> MD["② 詳細設計<br/>コードをモジュールで読み切る<br/>モジュール ↔ 中項目"]
        MD --> CT["③ 機能一覧<br/>機能を中項目に配置<br/>骨子を増減（承認・差分）"]
    end
    subgraph BU["下から上へ（/sg-run）"]
        direction TB
        FS["④ 機能仕様書<br/>図解つき・中項目の範囲で"] --> AO["⑤ 大項目の概要書<br/>子の仕様書だけから"]
        AO --> SO["⑥ システム全体の概要"]
    end
    CT --> FS
    FS -.->|"骨子が合わない<br/>DW（structure）"| CT
    AO -.->|"子と食い違う<br/>DW（structure）"| CT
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
npm install -D github:mike-sugimoto/spec-gen#v0.5.0 && npx spec-gen install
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

## 2. `/sg-plan` — 計画（コード・資料の変更の反映 → 骨子 → 詳細設計 → 機能一覧）

`/sg-plan` は計画の段階（コード・資料の変更の反映・骨子・詳細設計・機能一覧）を 1 つのコマンドで受け持ちます。機能ごとのプランは `/sg-run` が作ります（3.0）。どこから始めるかは CLI（`npx spec-gen next --json` の `stage`）が状態から決めるので、
人は段階ごとに `/clear` → `/sg-plan` と打つだけです。段階は手順ファイル（`.claude/skills/sg-plan/stages/{drift,outline,design,survey}.md`）に分かれており、
メインセッションは判定した段階のファイルだけを読みます。1 セッションで扱うのは 1 段階です。

始める前に、`/sg-plan` は残りの対応と次に取り組む場所（◀）を表（`npx spec-gen status --plan`）で示します。
新しい段階・ステップに入るときは了承を得てから作業に入ります。`/sg-plan design run` のように引数で行き先を指定したときと、
前のセッションで始めたステップの続き（`next --json` の `resume: true`。ステップが in-progress、または詳細設計のウェーブが始まっている）のときは、表を示してそのまま続けます。

| 段階 | 残りの対応 | 次に取り組む |
|---|---|---|
| 骨子 | 骨子の承認 | ◀ 骨子の承認 |
| 詳細設計 | インベントリ → モジュール分割 → 分割の承認 → 設計書の作成 | |
| 機能一覧 | 機能の抽出 → 統合 → 網羅性レビュー → 機能一覧の承認 → ページ整理 → ページの承認 | |

機能一覧の承認後に残っているのがページ層（ページ整理・ページの承認）だけなら、`/sg-run` と並行して進める作業として ◀ が付きます。
機能一覧の承認後に骨子が揺らいだとき（structure DW・承認後の骨子の変更・`outline check` のエラー）は「骨子」の行に「骨子の見直し」が出て、ページ層より先に ◀ が付きます（2.1）。

```mermaid
flowchart LR
    S["/sg-plan"] --> N{"next --json<br/>stage"}
    N -->|drift| DR["2.0 drift<br/>コード・資料の変更の反映"]
    DR -.戻った段階から.-> N
    N -->|outline| O["2.1 outline<br/>骨子"]
    N -->|design| D["2.2 design<br/>詳細設計"]
    N -->|survey| V["2.3 survey<br/>機能一覧"]
    N -->|build / publish| X["/sg-run・/sg-publish を案内"]
```

段階を明示することもできます: `/sg-plan drift`、`/sg-plan outline [step]`、`/sg-plan design [step | run N]`、`/sg-plan survey [step]`、（`F-xxx` や `--approve` は `/sg-run` に移りました）。

### 2.0 drift 段階 — コード・資料の変更の反映（2 回目以降のサイクル）

初回の design 段階の `code inventory` が、解析したコードのファイル単位のハッシュ（ベースライン）を記録します。資料は、sg-source-reader が読み終えた時点（`digested`）の内容を記録します。
以後、`/sg-plan`（`next`）はいまのコードと資料をベースラインと比べ、変わっていればまずこの段階に入ります。Web サイトの変化は `source fetch` で取り直したときに分かります。

| ステップ | 人がすること | spec-gen がすること |
|---|---|---|
| 確認 | 影響範囲を見て、全部戻すか（apply）、一部だけ戻すか（apply --only）、見直し不要か（accept）を決める | `drift`: 追加・削除・変更、判定の単位（git があれば行単位）、影響するモジュール・機能、位置だけずれた根拠、新しい入口・消えた入口、内容が変わった資料とそれを根拠にする機能、機能一覧の更新要否 |
| 反映 | — | `drift apply [--only <ID・modules・outline・catalog>]`: 影響するもの（または選んだもの）だけを戻し（モジュール・機能は revising、承認済みプランは planned、変わった資料は registered と init.documents を pending、骨子が根拠にする資料が変わったら outline の hypothesis・skeleton_approved を pending、design / survey のステップは pending）、位置だけずれた根拠の行番号を付け替え、`drift.md` を置き、ベースラインを前へ |

**小さな drift はそのセッションで続けます。** `drift apply` は戻した作業の量から、続きをこのセッションで済ませられるか（`followup.inline`）を決めます。
読み直す資料が `drift.inline_max_documents`（既定 5）件以内、更新するモジュールが 1 ウェーブ（`build.parallel`）以内で、骨子とモジュール分割の見直しが無ければ、
人の了承のあと同じセッションで、資料の読み直し → モジュールの詳細設計の更新 → 機能一覧の軽い更新（`next` の順）まで進め、`/clear` → `/sg-run` に引き渡します（手順は `sg-plan/stages/drift-followup.md`）。
これを超えるとき（または `drift.inline: false`）は、次のように段階ごとに区切ります。

戻ったあとは `/clear` → `/sg-plan` で、戻った段階から通常どおり進みます（資料を読み直す場合は先に `/sg-init` が案内され、変わった資料だけを読み直して前回からの変化を確認します。骨子は変わった資料の観点だけ仮説を作り直して人が承認し直し、モジュール分割の見直しは未割り当てファイルだけ、機能一覧は新しい入口と変わった資料だけ、プランは再承認）。

**骨子も資料の変更に追従します。** 骨子の大項目・中項目は根拠にした資料を `evidence`（`ev:src:SRC-xxx`）に持っています。その資料の内容が変わると、
`drift` は該当する項目を示し（`outline`）、`drift apply` は `outline.hypothesis` と `outline.skeleton_approved` を pending に戻して `outline/drift.md`（変わった資料と項目）を置きます。
資料の読み直し → 変わった資料の観点だけ仮説を作り直す → sg-outline-architect が骨子を直す → 人が差分を承認（G1c）→ 機能一覧の更新、の順に進み、骨子を確かめないまま機能一覧を直すことはありません。
骨子の見直しは人の判断が要るので、小さな drift でもこのセッションでは続けません（`followup.inline: false`）。

```mermaid
flowchart LR
    DC["資料が変わる<br/>SRC-xxx"] --> RD["/sg-init<br/>読み直し"]
    RD --> HY["outline hypothesis<br/>変わった資料の観点だけ"]
    HY --> AP{{"skeleton_approved<br/>差分を人が承認（G1c）<br/>outline approve --skeleton"}}
    AP --> CR["survey coverage_review<br/>docs-to-catalog・structure"]
    CR --> CA{{"catalog_approved（G2）"}}
```
revising に戻った仕様書は `/sg-run` が `drift.md` を書き手に渡して更新します。ベースラインの無い古いワークスペースでは、`drift accept`（いまのコードを基準にする）か `drift apply --all`（全体を再調査）を選びます。

### 2.1 outline 段階 — 骨子（大項目・中項目）

コードを読む前に、**機能仕様書の目次** を資料と製品概要から作ります。大項目（A-01）は公開サイトの章、中項目（A-01-01）は
2〜12 件ほどの機能をまとめる節です。業務の見え方で切り、コードの構造（それはモジュールの役目）では切りません。

```mermaid
flowchart LR
    DOC[("資料のダイジェスト<br/>製品概要")] --> H["hypothesis<br/>観点別に機能の仮説<br/>sg-feature-extractor（並列）"]
    H --> S["skeleton<br/>大項目 → 中項目<br/>sg-outline-architect"]
    CM[("code-map<br/>（上位の構成だけ）")] -.照合.-> S
    S --> C{"outline check"}
    C -->|NG| S
    C -->|OK| AP{{"skeleton_approved<br/>人が承認（G1c）<br/>outline approve"}}
```

| ステップ | 内容 | 成果物 |
|---|---|---|
| hypothesis | **資料から機能の仮説を立てる**（functional-spec / user-manual / ui / external-api の観点だけ。コードは読まない）。資料が無ければ `skipped`。drift では変わった資料の観点だけ再実行 | `survey/extracts/<lens>.md` |
| skeleton | sg-outline-architect が仮説と製品概要から大項目・中項目を作る（各項目に概要・含む／含まない・由来・根拠）。`outline check` が通るまで | `outline/outline.yaml`, `outline/outline-notes.md` |
| skeleton_approved | 人が名前・境界・順序・過不足を確認（G1c）。`outline summary` の全体図と表で示す。承認で `outline approve --skeleton` が `outline/approved.yaml` を記録（構造だけを検査。新しい中項目の機能は機能一覧で埋める）。drift で戻ったときは、先に sg-outline-architect が変わった資料の分だけ骨子を直し、承認済みの骨子からの差分を示す | `outline/approved.yaml` |
| （review） | 機能一覧の承認後、骨子が揺らいだときの見直し（G1d、下記）。状態のステップではなく `next` の行き先 | `outline/approved.yaml`, `outline/changes.md` |

骨子は **仮説** です。機能一覧（2.3）でコードから分かったことを反映して項目が増減し、その差分を人が機能一覧の承認で確認します。
資料が無い製品では、製品概要と code-map の上位構成から骨子を作ります（由来 `brief` / `code`）。

**途中で骨子を確かめ直す（outline review）。** 機能一覧の承認（G2）の後も、生成や概要書の作成で骨子の誤りが見つかることがあります。
`status --plan` と `next` は承認後の骨子の状態を見て、次のどれかがあれば「骨子の見直し」（`/sg-plan outline review`）を示します。

| 見るもの | 例 | `/sg-run` |
|---|---|---|
| `outline check` のエラー | 機能の `outline:` が存在しない中項目を指す、中項目が空になった | **止める**（仕様書が位置づけを書けないため） |
| 未解決の structure DW | 書き手・レビュアーの「この機能は別の中項目」「この中項目は 2 つに分かれる」 | 止めない（`also` で併記） |
| 承認後の骨子の変更 | `outline.yaml` を承認なしに直した（`outline diff` が空でない） | 止めない（`also` で併記） |

生成できる機能が残っている間は `/sg-run` と並行し、無くなれば概要書（3.2）や判断（4）より先に見直します（上位の概要書は骨子が確定してから書くため）。
見直しでは、差分・エラー・指摘を 1 つの表で示し、項目ごとに判断材料（選択肢と推奨）を添えて人が決め（G1d）、sg-outline-architect がまとめて反映し、
`outline approve`（配置の検査つき）で新しい比較元にします。位置づけが変わった完了済みの機能は revising に戻します。

```mermaid
flowchart LR
    H["骨子の状態<br/>status --plan / next"] -->|検査エラー| B["/sg-plan outline review<br/>/sg-run は待つ"]
    H -->|structure DW・承認後の変更| A["also: /sg-plan outline review<br/>/sg-run と並行"]
    B --> R["人が決める（G1d）<br/>sg-outline-architect が反映"]
    A --> R
    R --> AP["outline approve<br/>DW を解決"]
```

**なぜ骨子を最初に置くか（分析の流れ）**: コードだけからは「どう作られているか」は分かっても「利用者が何をするか」は分かりません。逆に資料だけの機能一覧は、古い・書かれていない・実装されていないものが混ざります。
そこで **外側から仮説（骨子）→ 内側から事実 → 突き合わせて骨子を直す → 下から積み上げて確かめる** の順にします。

| 順 | 向き | 何をするか | 役割 |
|---|---|---|---|
| 1 | 外側 → 内側 | outline: 資料から機能の仮説を立て、大項目・中項目の骨子にする | 読み手が探す業務の言葉で目次を決める。**仮説は【推定】止まり** |
| 2 | 内側（事実） | design: コードの構造で分割し、入口ユニットを全件書く。各モジュール・入口に、支える中項目を対応づける | コードが事実。網羅は `coverage` で機械的に証明 |
| 3 | 突き合わせ | survey: 機能を中項目に配置し、`both` / `docs-only` / `code-only` に分類。合わない所は骨子を直す（中項目の追加・分割・対象外） | 骨子の過不足を `outline check` と structure レビュアーで検査し、承認時に差分を示す |
| 4 | 内側 → 外側 | run: 機能仕様書を中項目の範囲で書き、揃った大項目から概要書、最後にシステム全体の概要 | 子だけを根拠に上位をまとめ、食い違いは DW（structure）として骨子の見直しに戻す |

### 2.2 design 段階 — 詳細設計（システム構造）

機能仕様を抽出する前に、コードを **構造の単位（モジュール）** で読み切ります。後の機能抽出とプラン作成はこの詳細設計書を出発点にするので、
コードを最初から読み直す必要がなくなります。あわせて、コード単位のインベントリで「書き漏らしがない」ことを機械的に確かめます。
各モジュールは主に支える中項目（`modules.yaml` の `outline`）を、各入口は属する中項目（設計書の「中項目」列）を持ち、機能一覧が骨子を埋める手がかりになります。

```mermaid
flowchart TB
    subgraph P1["分割"]
        direction LR
        INV["inventory<br/>コード単位"] --> MOD["modules<br/>sg-module-partitioner<br/>（骨子の語彙・中項目）"] --> G1{"gate design<br/>全ファイルが<br/>ちょうど 1 モジュール"}
        G1 -->|NG| MOD
    end
    subgraph P2["承認"]
        direction LR
        AP{{"modules_approved<br/>人が承認"}} --> SC["design scaffold<br/>packet.md"]
    end
    subgraph P3["生成（並列）"]
        direction LR
        W["sg-design-writer"] --> CK{"check M-xxx<br/>全ユニット・図"}
        CK -->|NG| W
        CK -->|OK| RV["evidence /<br/>consistency"] --> DONE([done])
        RV -->|指摘| W
    end
    P1 -->|OK| P2 --> P3
    P3 --> EX["design export<br/>design.json・index.json"]
```

| ステップ | 内容 | 成果物 |
|---|---|---|
| inventory | `code inventory` でコード単位を抽出（初回はコードのベースラインも記録）。件数が不自然なら、パターンの追加（`inventory.patterns`）や対象外（`scope.yaml`、理由必須）を人と決める | `sources/code/inventory.{json,md}`, `sources/code/scope.yaml`, `sources/code/snapshot.json` |
| modules | sg-module-partitioner がモジュールに分割し、各モジュールの中項目（`outline`）を付ける。`coverage --gate design` が通るまで（未所属・重複 0）。drift で戻ったときは未割り当てのファイルだけを足す | `design/modules.yaml` |
| modules_approved | 人が分け方を承認（G1b）→ `design scaffold`（drift 後は `--refresh` で既存 packet のユニット一覧も更新） | `design/M-xxx-slug/packet.md` |
| 生成 | `/sg-run` と同じパイプライン（claim → 書き手並列 → check → レビュアー並列 → 修正）をモジュールに適用。終わったら `design export` | `design/M-xxx-slug/design.md`, `design.json`, `design/index.json` |

詳細設計書は **人と AI の両方が読む** 文書です。人には概要・図（「6. 主要な処理フロー」は図が必須）を、AI には列を固定した表を用意し、
`design export` が表を `design.json`（モジュールごと）と `design/index.json`（ユニット → モジュール、データ → モジュール、依存関係の索引）に書き出します。

モジュール分割そのものは **コードの構造で決め**、骨子は語彙と対応づけに使うだけです（資料や骨子に合わせてコードの記述を曲げない）。

小さなコードでは、ユーザーの了承を得て詳細設計書づくり（modules・modules_approved）を `skipped` にできます。
ただし **inventory は飛ばせません**（コードのベースラインを記録して drift を検知し、入口ユニットで網羅性を検査するため。コードのソースが登録されていれば CLI が skipped を拒否します）。

### 2.3 survey 段階 — 機能一覧（骨子をコードで埋める）

```mermaid
flowchart TB
    subgraph EX["extract（並列）"]
        direction LR
        L1[functional-spec] ~~~ L2[user-manual] ~~~ L3[ui] ~~~ L4[external-api] ~~~ L5["code / design-…"]
    end
    subgraph CR["coverage_review（並列）"]
        direction LR
        R1[docs-to-catalog] ~~~ R3[cross-check] ~~~ R4["structure<br/>骨子の整合"]
        G{{"coverage --gate catalog<br/>全入口がいずれかの機能"}} ~~~ G2{{"outline check<br/>全機能が 1 つの中項目<br/>空の中項目なし"}}
    end
    EX --> MG["merge<br/>sg-catalog-integrator → features.yaml<br/>機能を中項目に配置・骨子を増減<br/>fail の指摘もここで直す（最大 2 往復）"]
    MG --> CR
    CR --> AP{{"catalog_approved<br/>人が承認（骨子の差分も）<br/>outline approve"}} --> SC[feature scaffold]
    CR -.->|決まらないもの| DW[("deferred.yaml<br/>DW-xxx")]
```

**骨子を埋める**: sg-catalog-integrator は各機能に `outline:`（中項目）を付けます。コードが骨子と食い違えば骨子のほうを直します。

| コードから分かったこと | 骨子の変更 | 記録 |
|---|---|---|
| どの中項目にも入らない機能がある | 適切な大項目に中項目を追加（`origin: code`）。大項目の追加は、まとまった機能群がどこにも入らないときだけ | `outline/changes.md` |
| 資料にはあるがコードに無い中項目 | docs-only の機能として残す（DW）か、誤った仮説なら `out_of_scope: true` と理由 | 同上・DW |
| 中項目に機能が多すぎる（目安 12 超） | 中項目を分ける（ID は振り直さず、新しい ID を足して機能を移す） | 同上 |
| 大項目どうしを合わせる・分ける | 統合者は行わず、`merge-notes.md` に提案。承認で人が決める | — |

網羅性レビューには **structure**（骨子の整合）の観点が加わります。大項目が業務の単位で重ならないか、機能の概要が中項目の範囲に合うか、
中項目の重さの偏り、資料だけ・コードだけの機能しか無い中項目（片側だけで切った疑い）、承認後の変更に理由があるかを見ます。
機械的な配置（全機能がちょうど 1 つの中項目、空の中項目なし）は `outline check` が検査します。
承認（catalog_approved）では `outline summary` で **承認済みの骨子からの差分**（追加・対象外・改名・移動）を示し、承認時に `outline approve` で新しい比較元にします。

drift で coverage_review から戻ったときは軽い手順にします。新しい入口・消えた入口は `coverage --gate catalog` から始めてそれだけを反映し、変わった資料は docs-to-catalog レビュアー 1 つでその資料だけを見ます（既存の機能 ID は変えません）。
骨子があれば、どちらの場合も **structure レビュアーも起動** します（新しい入口や資料の変更で、機能が合わない中項目に置かれたままになるのを防ぐため）。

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

資料の観点（functional-spec / user-manual / ui / external-api）の抽出は outline 段階の hypothesis で済んでいるため、ここで起動するのは code / design 観点だけです（hypothesis を飛ばした場合は従来どおりここで起動）。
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
| `/sg-run` | 一括。プランが無い・承認待ちの機能は先にプラン作成・承認（3.0）。生成できる機能（再開待ち・approved）がなければ、書ける概要書があれば概要書モード（3.2）、人の判断待ちがあれば判断モード（4 章） |
| `/sg-run --plan [N]` | プランの作成・レビュー・承認だけ（生成しない） |
| `/sg-run N` / `--waves K` | 一括のみ（判断モードに入らない） |
| `/sg-run N --headless` | 一括を無人で（質問しない。`spec-gen loop` が使う。下の「無人で回す」） |
| `/sg-run F-xxx` | 1 機能ずつ、各ステップで報告（プランが無ければ先に作る） |
| `/sg-run F-xxx --review [reviewer...]` | 手で直した仕様書・done の仕様書の再レビュー |
| `/sg-run --overview [A-xx \| root]` | 概要書モード（3.2）。機能が揃った大項目の概要書 → システム全体の概要 |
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
    START["npx spec-gen loop --parallel N"] --> FIRST{"next が init・drift・<br/>outline・design・survey?"}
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

### 3.2 概要書（`/sg-run --overview`）— 下から上へ積み上げて確かめる

大項目の機能がすべて done になると、その大項目の概要書を書きます。全大項目の概要書が揃うと、最後にシステム全体の概要を書きます。
生成できる機能がなくなると `/sg-run`（引数なし）は自動でこのモードに入ります（`next` が `/sg-run --overview` を示します）。

```mermaid
flowchart TB
    ST["outline status<br/>waiting / ready / stale / current"] --> PK["outline packet A-xx<br/>中項目・機能の一覧<br/>各仕様書の概要と処理の流れ<br/>構成図"]
    PK --> W["sg-overview-writer<br/>子の仕様書が言うことだけ<br/>図が先、F-xxx で引用"]
    W --> CK{"outline check A-xx<br/>必須の章・図<br/>全中項目・全機能に言及"}
    CK -->|NG| W
    CK -->|OK| RV["sg-reviewer-consistency<br/>（overview モード）<br/>子との食い違い・裏付けのない記述"]
    RV -->|fail| W
    RV -->|pass| SP["outline stamp A-xx<br/>current"]
    SP -.->|"子の spec.md・骨子が変わる"| STALE["stale<br/>書き直し"]
```

- 概要書は子（機能仕様書、システム全体では大項目の概要書）が言うことだけをまとめ、コードは読みません。子どうしの食い違いや骨子の不整合は滑らかにせず、
  「未解決事項」と DW（`structure`）にします。`next` が `/sg-plan outline review`（2.1）に案内し、人が決めます。決まった骨子の変更は sg-outline-architect が反映し、影響する概要書は自動で stale になります
- 機能仕様書（`feature-spec@2`）も、読み手を業務側の人に置き直しました。「1. 概要」に骨子での位置づけ、「3. 処理の流れ（図解）」に必須の図、
  状態を変える機能は「8. 状態の変化」に状態遷移図。図の各手順は「6. 処理・業務ルール」の確度ラベル付きの主張と対応させます（`check` が図の有無を、レビュアーが中身を見ます）
- サイトの「機能仕様」は大項目 → 中項目 → 機能の順に並び、大項目のページは概要書（未作成のあいだは構成図と機能の一覧）、機能のページの冒頭には位置づけ（大項目へのリンク）が付きます

## 4. `/sg-run --resolve` — 判断

`/sg-run` を引数なしで起動して生成できる機能がないとき、または `/sg-run --resolve [DW-xxx | F-xxx]` で明示したときの判断モードです。
DW（question / gap / conflict / todo / structure。どのフェーズで登録されたものも対象）、`needs-info`、`blocked` を、判断材料（根拠・選択肢・推奨）付きで 1 件ずつ解消します。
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
