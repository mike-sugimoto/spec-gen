# spec-gen

> **English:** This README and the documents under `docs/` are currently in Japanese. An English version is planned.
> 現在、README と `docs/` は日本語のみです。英語版は今後用意する予定です。
> なお、生成する仕様書と会話の言語は、インストール時に選べます（既定は日本語）。

**Spec generator from code and existing documents** — ソースコードと既存資料（Web サイト・マニュアル・設計書）から、
根拠付きの機能仕様書を作るための、Claude Code 用フレームワークです。BMAD-METHOD と同じように **対話で区切られたセッション** で進み、
いつ `/clear` しても続きから再開できます。

- **入力の言語・形式に依存しない**: どの言語のコードでも、PDF / Word / Web / Markdown の資料でも使える
- **コード＝事実、資料＝仮説**: すべての記述に【確定】【推定】【不明】と根拠（`ev:code:path#L10-L20`）を付け、CLI が機械的に検査する
- **マルチエージェント**: 観点別の機能抽出、機能単位の並列生成、3 種類のレビュアー（根拠・網羅・整合）による相互チェック
- **コード単位の網羅性を機械で保証**: 画面・API・ジョブ・テーブルなどの単位を抽出し、モジュール所属・詳細設計への記載・機能への対応を CLI が集計する
- **詳細設計書（システム構造）→ 機能仕様書の 2 段構え**: 先にモジュール別の詳細設計書でコードを読み切り、機能の抽出とプランはそれを出発点にする
- **コード・資料の変更に追従**: 解析したときのコードと読んだときの資料をハッシュで記録し、次のサイクルでは変わったものに関係するモジュール・機能・資料だけを見直しに戻す（git があれば根拠の行単位）
- **人が覚えるコマンドは 4 つ**: `/sg-init` → `/sg-plan` → `/sg-run` → `/sg-publish` のサイクル。どこから始めるかは状態から CLI が決める
- **HIL（人の関与）は設計された点だけ**: 原本の確認、モジュール分割の承認、機能一覧の承認、プランの承認、矛盾の判断、公開
- **無人での連続実行**: 承認済みの機能が多いときは `npx spec-gen loop` で、新しいセッションを繰り返し起動して生成を進める
- **出力は Astro + Starlight のサイト**: GitHub Pages にそのまま公開。テーマは後から選べる

## 大規模なソフトウェアでも、コンテキストに収めて書き続けられる

LLM が一度に扱えるコンテキストには限りがあります。数千〜数万ファイルのコードと大量の資料を 1 つの会話で読ませると、
途中で溢れて古い内容を忘れたり、読んでいない部分を推測で埋めたりします。仕様書の品質は、規模が大きくなるほど下がります。

spec-gen は、**仕事を「1 回のコンテキストに収まる大きさ」に構造的に分け、状態をファイルに置く** ことで、この問題を避けます。

```mermaid
flowchart TB
    M["メインセッション（指揮）<br/>読むのは状態と<br/>短い要約だけ"]
    subgraph SUB["サブエージェント（並列）"]
        direction LR
        A1["F-001<br/>新しいコンテキストで<br/>プランのコードだけ読む"] ~~~ A2["F-002<br/>新しいコンテキストで<br/>プランのコードだけ読む"] ~~~ A3["…<br/>F-00N"]
    end
    WS[("sg-workspace/<br/>状態・成果物（ファイル）")]
    M <-->|"作業パケット<br/>≤ 15 行の要約"| SUB
    SUB -->|成果物を書く| WS
    M <-.->|"状態を読む<br/>/clear の後もここから再開"| WS
```

| 仕組み | 効果 |
|---|---|
| **大きさの上限がある作業単位** — コードをモジュール（10〜80 ファイル）に分け、機能ごとのプランで「読むべきコード」を 20 ファイル程度に絞る | 書き手 1 体が読む量は、製品全体の規模に関係なく一定。規模が大きくなると、増えるのは作業単位の数 |
| **読むのはサブエージェント、メインは指揮だけ** — 書き手・レビュアーは毎回新しいコンテキストで起動され、成果物はファイルに書き、メインには短い要約だけを返す | 何十機能を処理しても、メインのコンテキストは膨らまない |
| **前の段階の成果物を地図にする** — 詳細設計書 → 機能一覧 → プラン → 仕様書の順に、各段階は前の段階の成果物から読む範囲を決める | コードを何度も最初から読み直さない |
| **状態はすべてファイル** — 進捗・判断・未解決事項は `sg-workspace/` にあり、1 セッション = 1 ステップで `/clear` する | 会話の記憶に頼らないので、いつ中断しても、別の日・別の人・無人ループでも続きから再開できる |
| **分けても漏れないことを機械で保証** — 画面・API・ジョブなどのコード単位を CLI が数え、モジュール・詳細設計・機能のどれにも漏れがないかを検査する | 分割しても、読み落としが黙って残らない |
| **変わった所だけやり直す** — コードと資料のハッシュをベースラインとして記録し、次のサイクルでは影響するものだけを戻す | 製品の更新に合わせて、仕様書を継続的に保守できる |

## 分析のアプローチ: 外側から仮説、内側から事実、最後に突き合わせ

コードだけを読むと「どう作られているか」は分かっても「利用者が何をするか」が見えず、機能がコードの構造に引きずられて細切れになります。
資料だけから機能一覧を作ると、古い・書かれていない・実装されていないものが混ざります。
spec-gen は両方を使い、役割を分けます。

```mermaid
flowchart LR
    DOC[("資料<br/>機能仕様・マニュアル<br/>画面・外部 API")] -->|"① outline<br/>外側から仮説（【推定】止まり）"| HYP["機能の仮説<br/>業務の語彙"]
    CODE[("コード")] -->|"② modules・詳細設計<br/>内側から事実（入口ユニットを全件）"| FACT["モジュール別の詳細設計書<br/>『資料での記載』列つき"]
    HYP -.->|語彙・探すもの| FACT
    HYP --> MG{"③ 突き合わせ<br/>survey の merge"}
    FACT --> MG
    MG --> B["both<br/>資料にもコードにもある"]
    MG --> D["docs-only<br/>資料のみ＝未実装・廃止の疑い"]
    MG --> C["code-only<br/>コードのみ＝隠れ機能・資料の書き漏れ"]
    D & C --> DW[("DW に記録<br/>人が判断")]
```

| 順 | 向き | やること | ポイント |
|---|---|---|---|
| ① | 外側 → 内側 | 資料から機能の仮説を立てる（`design.outline`。コードは読まない。資料が無ければ飛ばす） | 業務の語彙と粒度を得る。**仮説は【推定】止まり** |
| ② | 内側（事実） | コードの構造でモジュールに分け、詳細設計書を書く | **コードが事実。** 分割はコード構造で決め、資料に合わせて記述を曲げない。網羅は `coverage` で機械的に証明 |
| ③ | 突き合わせ | 機能一覧で `both` / `docs-only` / `code-only` に分類し、片側だけのものを DW にする | 資料とコードの食い違いが、黙って残らず判断材料になる |

詳細は [docs/workflow.md](docs/workflow.md)（2.1 design 段階）と [docs/architecture.md](docs/architecture.md)（設計原則 10）を参照してください。

## クイックスタート

仕様書用のリポジトリ（対象コードとは別のリポジトリを推奨）で:

```bash
npm install -D github:mike-sugimoto/spec-gen   # 必須: スキルは `npx spec-gen` を呼ぶので、ローカル依存として入れる
npx spec-gen install                           # スキル・エージェント・テンプレートを展開（対話で設定）し、最後に環境を診断
claude                                         # Claude Code を起動して /sg-init
```

spec-gen は npm には公開しておらず、**GitHub から入れます**。

- `github:mike-sugimoto/spec-gen` は最新のリリース（`main` ブランチ）を入れます。版を固定するときはタグを付けます: `github:mike-sugimoto/spec-gen#v0.2.0`。
  どちらの場合も、入ったコミットは package-lock.json に記録されるので、同じ lock を使う人には同じ版が入ります。
- **必ずローカル依存として入れてください。** `npx spec-gen` だけで済ませると、スキルが呼ぶたびに npx がパッケージを探しに行きます。
  npm 上に同名の別パッケージが公開された場合、それが実行されるおそれがあります。`npx spec-gen doctor` はローカル依存でないと ✖ を出します。

### 更新

```bash
npm install -D github:mike-sugimoto/spec-gen#v<新しい版>   # リリースは https://github.com/mike-sugimoto/spec-gen/tags
npx spec-gen install           # スキル・エージェント・テンプレートを新しい版に更新（変更したファイルは *.sg-new で保護）
```

## 使い方

Claude Code の中で、上から順に使います。各コマンドが終わったら `/clear` してから次のコマンドを打ちます。
どこまで進んだかはファイルにあるので、迷ったらいつでも `/clear` → `/sg-help` で現在地と次の一手が分かります。

| 順 | コマンド | すること | 人の関与（HIL） |
|---|---|---|---|
| 1 | `/sg-init` | 製品概要 → 既存資料（外部公開資料・既存設計書・補足資料）→ ソースコードを、理解を確認しながら「原本」にする。続けて公開サイト（GitHub Pages + Astro/Starlight）とテンプレートをセットアップ | 理解の確認、サイト・テンプレートの確定 |
| 2 | `/sg-plan` | 状態から段階を判定して進める。段階ごとに `/clear` → `/sg-plan`。<br/>**drift**: 2 回目以降、コード・資料が変わっていれば影響するものだけを戻す<br/>**design**: コード単位のインベントリ → モジュール分割 → モジュール別の詳細設計書（並列生成・レビュー）<br/>**survey**: 機能一覧の洗い出し（観点別の並列抽出）と網羅性レビュー<br/>**plan**: 機能ごとのプランを並列作成・レビュー → まとめて承認 | 変更の反映の了承、モジュール分割・機能一覧・プランの承認 |
| 3 | `/sg-run` | 承認済みの機能仕様書を並列生成（書き手 → 機械チェック → 3 レビュアー → 修正）。ウェーブごとに `/clear` → `/sg-run` | — |
| 4 | `/sg-run --resolve` | 判断待ち（未解決事項・資料とコードの矛盾・ブロック）を 1 件ずつ解消。生成できる機能がなくなると `/sg-run` が自動でこのモードに入る | 判断する |
| 5 | `/sg-publish` | 仕様書をサイトへ同期し、ビルドを確認して GitHub Pages へ公開 | 公開範囲 |
| ↺ | `/sg-plan` | 次のサイクル。コード・資料の変更があれば drift から、なければ追加・未計画の機能から再開 | — |

必要なときだけ使うもの:

| コマンド | すること |
|---|---|
| `/sg-help` | 現在地と次にやることを示す（いつでも） |
| `/sg-run F-xxx` | 1 機能だけを、各ステップを報告しながら生成する |
| `/sg-run F-xxx --review` | 手で直した仕様書や done の仕様書を再レビューする |
| `npx spec-gen loop` | `/sg-run` を無人で繰り返す（端末で実行。下の「無人で回す」） |

### サイクルと `/clear`・HIL の位置

```mermaid
flowchart TB
    subgraph C1["① /sg-init"]
        direction LR
        INIT["原本づくり・セットアップ<br/>製品概要 → 資料 → コード<br/>→ サイト → テンプレート"] -.- H0{{"HIL<br/>理解の確認<br/>設定の確定"}}
    end
    subgraph C2["② /sg-plan"]
        direction LR
        PLAN["計画（段階は自動で判定）<br/>drift → design<br/>→ survey → plan<br/>段階ごとに /clear"] -.- H1{{"HIL<br/>変更の反映の了承<br/>モジュール分割の承認<br/>機能一覧の承認<br/>プランの承認"}}
    end
    subgraph C3["③ /sg-run"]
        direction LR
        RUN["仕様書の生成<br/>ウェーブごとに /clear"] -->|"生成できる<br/>機能がなくなったら"| RES["判断モード<br/>--resolve"] -.- H2{{"HIL<br/>矛盾・不明点<br/>の判断"}}
    end
    subgraph C4["④ /sg-publish"]
        direction LR
        PUB["サイトへ同期・公開<br/>次のサイクルは<br/>/clear → /sg-plan"] -.- H3{{"HIL<br/>公開範囲"}}
    end
    C1 -->|/clear| C2 -->|/clear| C3 -->|/clear| C4
```

各コマンドの中では、次の順に進みます。

```mermaid
flowchart TB
    subgraph S1["① /sg-init"]
        direction LR
        P[製品概要] --> D["既存資料"] --> C[ソースコード] --> SITE["公開サイト"] --> TPL["テンプレート"]
    end
    subgraph SD["② /sg-plan design"]
        direction LR
        INV["インベントリ"] --> MOD[モジュール分割] --> MA{{人が承認}} --> DES["詳細設計書<br/>並列生成・レビュー"]
    end
    subgraph SV["② /sg-plan survey"]
        direction LR
        EX["観点別抽出<br/>並列"] --> MG[機能一覧へ統合] --> CR["網羅性レビュー<br/>並列＋機械チェック"] --> AP{{人が承認}}
    end
    subgraph SP["② /sg-plan plan"]
        direction LR
        PL["機能ごとのプラン<br/>並列"] --> PR["プランレビュー<br/>並列"] --> PA{{人が承認}}
    end
    subgraph SR["③ /sg-run"]
        direction LR
        W["書き手<br/>並列"] --> CK[機械チェック] --> RV["3 レビュアー<br/>並列"] --> DONE([done])
        RV -->|指摘| W
        RV -.->|判断が必要| RES{{"人が判断<br/>--resolve"}}
    end
    S1 --> SD --> SV --> SP --> SR
```

### 無人で回す（`npx spec-gen loop`）

承認済みの機能が多いときは、Claude Code の外の **端末** で `npx spec-gen loop` を実行すると、`/sg-run` を新しいセッションで繰り返し起動して、
夜間などに無人で生成を進められます。1 回ごとにセッションが新しくなるので、何十機能あってもコンテキストは溢れません。

```bash
npx spec-gen loop --dry-run                     # 起動内容と止まる条件を確認するだけ
npx spec-gen loop --parallel 3 --max-cost 20    # 1 ウェーブ 3 機能ずつ、費用 20 USD で止める
```

1. 先に対話の `/sg-run` で 1 ウェーブ回し、権限の確認で止まらないことを確かめます（無人のセッションは確認に答えられないため）。
   必要な許可は `npx spec-gen install` と `source add` が `.claude/settings.json` に追加します。
2. `npx spec-gen loop` を実行します。生成できる機能（承認済み・途中）があるあいだ続け、次のときに止まります:
   - 生成できる機能がなくなった
   - 先にやるべきこと（init・drift・design・survey）が残っている（古いコード・機能一覧のまま書き進めないため）
   - 上限（`--max-runs` 回数・`--max-minutes` 時間・`--max-cost` 費用）に達した、1 回が `--run-timeout` を超えた、1 回で何も進まなかった
3. 止まったら Claude Code で `/sg-help` を打つと、次の一手（判断待ちの解消など）が分かります。各回の結果は `sg-workspace/sessions/loop.jsonl` にあります。

承認待ちのプランや判断待ちがあっても、生成できる機能があるあいだは止まりません。loop が動いている間に、Claude Code で `/sg-plan --approve` や
`/sg-run --resolve` を並行して進められます（同じ機能を取り合わないよう CLI がロックします）。オプションの詳細は [docs/workflow.md](docs/workflow.md#無人で回すspec-gen-loop) を参照してください。

## 何がインストールされるか

```
<your-spec-repo>/
├── CLAUDE.md                     spec-gen のルール（マーカー間だけを管理）
├── .gitignore                    ロック・マシン固有の設定・サイトのビルド成果物などを追記
├── .claude/
│   ├── settings.json             サブエージェントが確認で止まらないための許可（spec-gen・workspace への書き込み・変換ツール・Web サイトのドメイン）
│   ├── settings.local.json       リポジトリ外のコード・資料の Read 許可（マシン固有。git 管理外）
│   ├── skills/sg-*/SKILL.md      /sg-init など 5 個のスラッシュコマンド（/sg-plan は段階ごとの手順ファイルを持つ）
│   └── agents/sg-*.md            13 個のサブエージェント
├── .spec-gen/                    フレームワーク（更新で上書き。変更したファイルは *.sg-new で保護）
│   ├── config.yaml / custom/     設定と、あなたの上書き
│   ├── manifest.json             インストールしたファイルのハッシュ（更新時の変更保護・不要になったファイルの削除に使う）
│   ├── pipeline.md               生成パイプライン（/sg-run と /sg-plan の design 段階が共有）
│   ├── templates/                既定テンプレート
│   └── rules/                    根拠・文書・コンテキスト・HIL のルール
├── sg-workspace/                 プロジェクトの記憶（状態・原本・詳細設計・機能一覧・仕様書・レビュー・決定事項・コードのベースライン）
├── docs-site/                    Astro + Starlight（/sg-init の site ステップで作成）
└── .github/workflows/deploy-docs.yml   GitHub Pages へのデプロイ（同上）
```

`npx spec-gen install` を再実行すると、フレームワークを最新版に更新します。あなたが変更したファイルは上書きせず `*.sg-new` を置き、
新しい版で無くなったスキル（統合されたものなど）は、変更していなければ削除します。`sg-workspace/` のデータには触れません。

## ドキュメント

現在は日本語のみです（英語版は準備中）。

- [docs/architecture.md](docs/architecture.md) — 設計の考え方と構成要素
- [docs/workflow.md](docs/workflow.md) — セッションごとの流れと、コンテキストの区切り方
- [docs/cli.md](docs/cli.md) — CLI（スキルが内部で使う決定的な処理）のリファレンス
- [docs/file-formats.md](docs/file-formats.md) — 状態ファイル・根拠記法・テンプレートのマーカー
- [docs/customization.md](docs/customization.md) — テンプレート・設定・テーマ・レビュアーの変更
- [docs/roadmap.md](docs/roadmap.md) — 今後の拡張
- [docs/developing.md](docs/developing.md) — このフレームワーク自体の開発方法

## 動作環境

- Node.js 22 以上（CLI）。**サイトのビルドは Astro の要件で Node.js 22.23.4 以上**（推奨: 24）
- Git、Claude Code
- 任意: `markitdown`（Word/PowerPoint/Excel → Markdown）または `pandoc`
- `npx spec-gen install` の最後に自動で確認されます。Node を上げた後や別のマシンでは `npx spec-gen doctor` で再確認できます

## 注意

- 対象のソースコードや資料を Claude に読ませてよいかは、契約・社内規程を事前に確認してください。
- GitHub Pages で公開する場合、仕様書にはコード断片や内部名称が含まれます。公開範囲（アクセス制御付きの Pages や社内サーバーでの公開など）を確認してください。

## License

MIT
