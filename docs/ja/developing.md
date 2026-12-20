# Developing spec-gen

[English](../en/developing.md) | **日本語**

## リポジトリ構成

```
spec-gen/
├── bin/spec-gen.js            CLI エントリ
├── src/
│   ├── cli.js                 コマンドのディスパッチとヘルプ
│   ├── lib/                   args / fsutil（原子的書き込み・ロック）/ frontmatter / glob / html（Web 取得の HTML→MD）
│   │                          project（パス・設定・フェーズ定義・テンプレート解決）/ features（状態遷移・claim）
│   │                          settings（Claude Code 権限）/ env（Node・ローカルインストール判定）
│   │                          inventory・inventory-patterns（コード単位の抽出とパターン表）/ snapshot（ファイル単位のハッシュと差分）
│   │                          git（drift の行範囲: HEAD の記録・diff の解析・行番号の付け替え計算）/ docbase（資料のベースラインと変化の判定）
│   └── commands/              install status（status / next / paths）state source fetch code coverage drift loop
│                              feature（design も兼ねる）defer check review template site doctor（self-check も兼ねる）
├── assets/                    インストールされるもの
│   ├── claude/skills/sg-*/    スラッシュコマンド 5 個（SKILL.md + 補助ファイル。例: sg-plan/stages/*.md、sg-run/modes/*.md）
│   ├── claude/agents/sg-*.md  サブエージェント 17 個
│   ├── framework/             → .spec-gen/（pipeline.md, templates, rules, README）
│   ├── workspace/             → sg-workspace/ の初期構成（既存ファイルは上書きしない）
│   ├── site/                  → docs-site/（spec-gen site init）
│   ├── locales/en/            上の日本語ファイルの英語版（同じパス）と terms.yaml、skills.yaml
│   ├── github/                → .github/workflows/deploy-docs.yml
│   └── claude-md-block.md     → CLAUDE.md のマーカー間
├── apm.yml                    APM（Agent Package Manager）のマニフェスト
├── .apm/skills/sg-setup/      APM で配る入口のスキル（CLI を入れて install を実行する）
├── test/                      node:test（e2e・並列ロック・段階の判定・drift）
└── docs/                      en/（メイン）と ja/
```

`assets/` 内のテキストは install 時に `{{WS}} {{SITE}} {{DOC_LANG}} {{COMM_LANG}} {{PROJECT}} {{VERSION}}` が置換されます（補助ファイルも同じ）。
`{{feature.id}}` などはテンプレート用で、install では置換されません。

### 言語

`assets/` の各ファイルは日本語版です。`document_language` が日本語以外のとき、`install` と `site init` は `assets/locales/en/` を使います（`src/lib/locale.js`）。

- **ファイル単位の翻訳**（テンプレート、ワークスペースとサイトのファイル）: `locales/en/` の同じパスのファイルが日本語版の代わりになる。片方を変えたらもう片方も変える
- **指示文**（スキル・エージェント・pipeline・rules・CLAUDE.md のブロック）: 英語の本文 1 つだけ。引用している日本語の用語を `terms.yaml` で長いものから順に置き換える。新しい章名や用語を引用したら、ここに足す
- **スキルの説明**（`/` メニュー）: `skills.yaml`（`communication_language` に従う）
- **CLI が生成する文言**: ファイルや表は `tr(日本語, 英語)`（`document_language`）、人への案内は `say(日本語, 英語)`（`communication_language`）

`npm run lint:assets` は、英語版に日本語が残っているとき、マーカー・プレースホルダ・見出し番号・表の列数・YAML のキーが両言語で違うとき、`terms.yaml` の番号付きの章名がテンプレートに無いときに失敗します。

## 人が使うコマンドと内部の構成

人が打つのは `/sg-init` → `/sg-plan` → `/sg-run` → `/sg-publish` → `/sg-plan` → … のサイクルと `/sg-help` だけです。
1 つのコマンドが複数の段階・モードを受け持ち、**どこから始めるかは CLI が決めます**。

```mermaid
flowchart LR
    NEXT{{"spec-gen next --json<br/>recommend() が command と stage を返す"}}
    NEXT -->|init| I["/sg-init<br/>product → documents → code → site → templates"]
    NEXT -->|drift / outline / design / survey| P["/sg-plan<br/>stages/&lt;stage&gt;.md だけを読む"]
    NEXT -->|build| R["/sg-run<br/>modes/&lt;mode&gt;.md だけを読む<br/>batch・single・plan・review・overview・resolve"]
    NEXT -->|publish| PB["/sg-publish"]
```

- 段階の判定は `src/commands/status.js` の `recommend()` にあります。スキルはその `stage` を見て手順ファイルを選ぶだけです
- `/sg-plan` の段階の手順は `assets/claude/skills/sg-plan/stages/{drift,outline,design,survey}.md` にあります。SKILL.md は振り分けだけです
- `/sg-run` のモードの手順は `assets/claude/skills/sg-run/modes/{batch,single,plan,review,overview,resolve}.md` にあります。ウェーブの進め方（resume・claim・active の確認・ステージ A〜D）は `/sg-plan` の design 段階と共有するため `assets/framework/pipeline.md` に置いています
- `/sg-run` の概要書モード（`--overview`）と判断モード（`--resolve`）は、引数なしで生成対象が 0 件のときにも、この順で入ります（`next --json` の `mode: overview`）。数値指定（`spec-gen loop` は `/sg-run N --headless` で呼ぶ）では入りません

## 開発コマンド

```bash
npm install
npm test                       # e2e を含むテスト
npm run lint:assets            # スキル/エージェントの frontmatter・参照の整合（self-check）
node bin/spec-gen.js install --dir /tmp/try --yes   # 試しにインストール
```

## ブランチとリリース

| ブランチ | 役割 |
|---|---|
| `main` | **リリース版**（GitHub の既定ブランチ）。訪問者が見る README と、タグなしの `npm install -D github:mike-sugimoto/spec-gen` はここを指す。直接コミットしない |
| `develop` | 開発用。日々の変更はここ（大きな変更は `develop` から作業ブランチを切り、終わったら `develop` に取り込む） |

```mermaid
flowchart LR
    F["作業ブランチ"] -->|取り込み| D["develop<br/>開発"] -->|"リリース時に<br/>fast-forward"| M["main<br/>リリース版"] --> T(["タグ v0.x.y"])
```

リリースの手順:

1. `develop` で package.json・apm.yml の `version` と `.apm/skills/sg-setup/SKILL.md` 内の版を上げ（不一致は `lint:assets` が検出）、`npm test` と `npm run lint:assets` が通ることを確認してコミットする
2. `git checkout main && git merge --ff-only develop`
3. `git tag -a v0.x.y -m "spec-gen v0.x.y"`、`git push origin main develop v0.x.y`

`doctor` が出すインストールの案内（`npx spec-gen doctor`）は package.json の `version` から `#v<version>` を作るので、手で直す必要はない。
README やドキュメントだけの修正は、版を上げずに `develop` → `main` へ取り込んでよい（タグは付けない）。

## APM での配布

`apm install mike-sugimoto/spec-gen --target claude` は、`.apm/` の中身だけを利用者の `.claude/` にそのままコピーします。
`{{WS}}` などの置換や `.spec-gen/`・権限・CLAUDE.md の設定はできないので、`assets/claude/` は APM では配りません。
代わりに `/sg-setup` だけを配り、展開は `npx spec-gen install` に任せます（展開の経路を 1 つに保つ）。

- `.apm/` にスキルやエージェントを足さない。追加は `assets/claude/` に行う
- `/sg-setup` は同じ版のタグ（`#v<version>`）の CLI を入れる。タグを push するまで、その版の `/sg-setup` は動かない
- 手元での確認: 空のフォルダーで `apm install <このリポジトリのパス> --target claude`

## 変更の指針

- **決定的にできることは CLI に寄せる**（状態遷移、採番、検証、集計、段階の判定、差分の判定、生成）。スキルは「いつ・誰に・何を」を書く
- スキルは 500 行未満。長い手順は補助ファイルに分け、SKILL.md から `.claude/skills/<skill>/<file>.md` のパスで参照する。複数のスキルで共有する手順は `assets/framework/`（例: `pipeline.md` → `.spec-gen/pipeline.md`）に置く
- 補助ファイルでは `` !`command` `` の自動実行と `$ARGUMENTS` の置換が効かない。「最初に `npx spec-gen ...` を実行する」と明示的に書く
- サブエージェントの返答は短く、成果物はファイルへ。メインセッションの文脈を守る。1 セッションで扱うのは 1 段階（1 モード）
- 共有ファイルを更新する新しい操作を作るときは `withLock` を使い、並列テストを追加する
- 仕様書の形式を変えたら `assets/framework/templates/feature-spec.md`、その英語版（`assets/locales/en/`）、`src/commands/check.js`、`assets/framework/rules/evidence.md`、`docs/{en,ja}/file-formats.md` とテストを同時に更新する
- ドキュメントは英語（`README.md`、`docs/en/`。メイン）と日本語（`README.ja.md`、`docs/ja/`）の両方を保守する。同じ変更で両方を更新する
- フレームワーク固有の知識（入口・データ定義の書き方）は `src/lib/inventory-patterns.js` のパターン表にだけ足す。各パターンにはテスト（`test/cli.test.js` の inventory テスト）に 1 例を追加する
- コードの走査対象（既定で除外するディレクトリなど）を変えるときは、`code scan`・`code inventory`・スナップショット（`src/lib/snapshot.js`）が同じ規則を使っていることを保つ。ずれると drift が誤検知する
- 機能・モジュールの状態を自動で戻す処理を足すときは `src/lib/features.js` の `TRANSITIONS` に従う。done / blocked / needs-info から出る遷移は自動で新しいサイクル（iteration 0、前のレビューは `reviews/cycle-<k>/` へ退避）になる。それ以外の状態から新しいサイクルとして戻すなら `setFeatureStatus(..., { newCycle: true })`
- **スキル・エージェント・pipeline・rules の指示文は英語** で書く（コンテキストの節約と、`communication_language` / `document_language` の設定に依存しないため）。ただし生成物の一部になる文字列（テンプレートの見出し、「」で参照する章名、確度ラベル）は原文のまま残して `assets/locales/en/terms.yaml` に対訳を足し、出力言語は `{{DOC_LANG}}` / `{{COMM_LANG}}` で指定する。スキルの description は人が `/` メニューで見るので日本語で書き、英語版を `assets/locales/en/skills.yaml` に置く。エージェントの description は毎セッションのコンテキストに入るので英語で短く書く

## コマンド・段階を足す、統合するとき

スキルの追加・統合（例: sg-resolve → `/sg-run --resolve`、sg-outputs → `/sg-init`、sg-design / sg-survey → `/sg-plan`）では、次をまとめて更新します。

| 対象 | 場所 |
|---|---|
| スキル本体・補助ファイル | `assets/claude/skills/` |
| 段階の判定とテスト | `src/commands/status.js` の `recommend()`、`test/cli.test.js` |
| フェーズのステップ名を変える場合 | `src/lib/project.js` の `PHASES`、`src/commands/status.js` の `STEP_HINT` |
| 案内文 | `sg-help` の地図、`assets/claude-md-block.md`、各スキルの「次は `/clear` → …」、エージェントの description |
| ルール | `assets/framework/rules/hil.md`（人の関与点）、`assets/framework/pipeline.md` |
| ドキュメント | `README.md`、`docs/en/workflow.md`、`docs/en/architecture.md`（スキルの表）、`docs/en/roadmap.md` と、それぞれの日本語版 |

削除したスキルは、利用者が `npx spec-gen install` を再実行するとマニフェストに基づいて自動で消えます（利用者が編集していれば残して報告します）。
最後に `npm run lint:assets` で、参照しているエージェント・フレームワークのファイル・補助ファイルが実在することを確認します。

スキルとエージェントの説明は、利用者のリポジトリでメインのセッションに載り、Claude がどれを使うか選ぶ材料になります。
不要な説明が載っていると選択を誤るので、次を守ります（`lint:assets` が検査します）。

- スキルはすべて `disable-model-invocation: true`（人が `/sg-*` と打ったときだけ読み込まれ、説明はコンテキストに載らない）。
- エージェントの description は 160 文字以内の 1 行で、`Launched only by /sg-…; not for ad-hoc requests.` で終える。手順は本文に書く。
- 使う回数の少ないエージェントは、同じ種類の仕事をする既存のエージェントのタスクとして足せないか先に検討する
  （例: sg-code-mapper の map / partition）。書き手とレビュアーは分けたままにする。

## Claude Code での開発の進め方（このリポジトリ自体）

このリポジトリの `CLAUDE.md` に開発ルールがあります。設計の全体像は [architecture.md](architecture.md) を、セッションの流れは [workflow.md](workflow.md) を参照してください。
