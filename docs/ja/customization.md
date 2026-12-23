# Customization

[English](../en/customization.md) | **日本語**

`npx spec-gen install`（再実行での更新を含む）が触るのは次だけです。

| 対象 | 扱い |
|---|---|
| `.spec-gen/`（`custom/` を除く）、`.claude/skills/sg-*`、`.claude/agents/sg-*` | 新しい版で上書き。あなたが直接編集したファイルは上書きせず、新版を `*.sg-new` として並べて置く。新しい版に無いファイルは、編集していなければ削除 |
| `CLAUDE.md` | `<!-- spec-gen:start -->` 〜 `<!-- spec-gen:end -->` の間だけ。それ以外のあなたの記述は残る |
| `.claude/settings.json` / `settings.local.json` | 許可ルールを追加するだけ（削除しない） |
| `.gitignore` | 足りない行を追記するだけ |
| `sg-workspace/` | 無いファイルを作るだけ（既存のデータは上書きしない） |
| `.spec-gen/custom/`、`docs-site/`、`.github/workflows/` | 触らない（`docs-site/` と workflow は `site init` が無いときだけ作る） |

詳しくは [file-formats.md の manifest.json](file-formats.md#spec-genmanifestjsonインストールしたファイルの記録) を参照してください。

## 設定

`.spec-gen/custom/config.yaml` に書いたキーが `.spec-gen/config.yaml` を上書きします。
`.spec-gen/config.yaml` はインストーラーが持つファイルで、install の対話の回答（製品名・言語・フォルダ名・権限レベル・並列数）だけが入ります。それ以外のキーは更新のたびに捨てられ、新しい版の既定値が効きます（旧版が書いた `plan.approval: manual` なども消えます）。既定と違う値を使い続けたいときは custom 側に書きます。

```yaml
project:
  name: Foo                   # サイトのタイトルなどに使う
communication_language: 日本語   # 会話の言語
document_language: 日本語        # 生成する仕様書の言語
build:
  parallel: 4                 # /sg-run の同時機能数
  max_iterations: 3           # レビュー → 修正の上限
  reviewers: [evidence, completeness, consistency]
  reviewers_by_priority:      # 優先度ごとのレビュアー（scaffold が plan.md の reviewers に書く）。P0/P1 は reviewers
    P2: [evidence, completeness]
    P3: [evidence, completeness]
  drift_reviewers: [evidence] # done の後に drift で戻った機能のレビュアー
  carry_over_passes: true     # 同じサイクルの前の回で pass したレビュアーは再実行しない…
  always_review: [evidence]   # …ただしこれは毎回実行する
  lease_minutes: 30           # この時間内に状態が変わった機能は「別セッションが作業中かも」（active）として扱う
design:
  reviewers: [evidence, consistency]   # 詳細設計書のレビュアー（網羅は check M-xxx がユニット単位で検査）
coverage:
  min_entry_coverage: 1.0     # 入口ユニットのうち機能に対応しているべき割合（残りは scope.yaml で理由付き除外）
inventory:
  patterns:                   # パターン表にないフレームワークの入口・データ定義を追加する
    - { id: acme-screen, kind: screen, files: "\\.xml$", pattern: "<screen\\s+id=\"([^\"]+)\"", name_group: 1 }
  disable: [react-router]     # 誤検出の多い組み込みパターンを止める（id は inventory.md の「パターン」列）
plan:
  review: auto                # 承認前の sg-plan-reviewer。auto: 小さくクリーンなプラン（1 モジュール以下・読む量が目安の半分以下）は省く / true: 全件 / false: 無し
  approval: auto              # auto: 機械チェック 0 エラー・プランレビュー pass（または不要）のプランは自動承認し、残りだけ人が見る / manual: すべて人が承認（無人実行は常に auto）
  max_read_files: 20          # 「読むべきコード」がこれを超えたら check --plan が分割を勧める
  max_read_tokens: 40000      # 読むコードの推定トークン（行範囲はその行だけ数える。±30%。0 で無効）。超えると分割を提案し、自動承認の対象外
sources:
  fetch_max_pages: 30         # source fetch で保存する Web ページ数の上限
survey:
  lenses: [functional-spec, user-manual, ui, external-api, code, batch]   # 観点を追加できる
  coverage_reviewers: [docs-to-catalog, cross-check, structure]   # コードの入口の網羅は coverage --gate catalog、骨子への配置は outline check が検査
  merge_max_tokens: 60000     # 抽出結果（推定トークン）がこれを超えたら、統合を shard に分けて並列にする（catalog plan）
outline:
  max_groups_per_area: 8        # 1 つの大項目の中項目がこれを超えると outline check が分割を提案
  max_features_per_group: 12    # 1 つの中項目の機能がこれを超えると outline check が分割を提案
drift:
  inline: true                # 小さな drift は drift のセッションのまま、資料の読み直し・詳細設計・機能一覧の更新まで続ける
  inline_max_documents: 5     # これを超える資料の読み直しは段階ごと（/sg-init → /sg-plan）
  inline_max_modules: 0       # 0 = build.parallel（1 ウェーブ）。超えるモジュールの更新は段階ごと
loop:                         # spec-gen loop（無人実行）の既定値。コマンドのオプションが優先
  max_runs: 20
  max_minutes: 480
  max_cost_usd: 0             # 0 = 上限なし
  run_timeout_minutes: 120
  claude: claude              # 起動する Claude Code
  claude_args: ["--model", "sonnet"]
labels:                       # 確度ラベルの文字列（既定は document_language に従う）
  confirmed: "[OK]"
  inferred: "[仮]"
  gap: "[未]"
site:
  site_url: https://acme.github.io
  base: /foo-spec
  code_base_url: https://github.com/acme/foo/blob/main
  include_drafts: false
  theme: notes                # notes | modern | default | corporate | print | docs-site/themes/<name>.css
```

`labels` は CLI が認識するラベルを足します（組み込みのラベルも引き続き使えます）。テンプレートとエージェント向けのルール（`.spec-gen/rules/evidence.md`）には組み込みのラベルが書かれているので、`labels` を変えるときはそちらも変えてください。

画面キャプチャ（`spec-gen page capture`、任意の Playwright を使う）の設定:

```yaml
capture:
  base_url: http://localhost:3000   # テスト環境の URL（本番データは撮らない）
  viewport: { width: 1280, height: 800 }
  full_page: true
  wait_ms: 500
  storage_state: .spec-gen/custom/auth.json   # ログイン済みセッション（Git 管理外）。`npx playwright codegen --save-storage=<file> <url>` で作る
  require_screenshots: true          # 画面ページにキャプチャが無いと page check がエラーにする
```

Playwright は仕様書リポジトリに `npm i -D playwright && npx playwright install chromium` で入れます（`doctor` が有無を表示します）。

`paths.workspace` / `paths.site`（既定 `sg-workspace` / `docs-site`）は install のときに決めます。後から変える場合は、フォルダを移動してから `npx spec-gen install`（`--yes` を付けずに）を再実行し、対話で新しいフォルダ名を答えてください（`--yes` だと以前の設定が引き継がれます。権限の `Edit(/<workspace>/**)` も新しい名前で追加されます）。
サイトの設定（`site.*`）とテンプレートは、`/sg-init` の site / templates ステップで対話しながら決められます。

## 言語

| 設定 | 従うもの |
|---|---|
| `document_language` | テンプレート、確度ラベル、スキル・エージェント・ルールが引用する章名、ワークスペースの初期ファイル、CLI が書く表や注記、サイト |
| `communication_language` | 会話、`next` と `status` が示す理由、`/` メニューのスキルの説明 |

日本語なら日本語版、それ以外の言語なら英語版の組み込みを使います。エージェントが書く文章は、常に設定した言語です。

既存のワークスペースの言語を変えるには `npx spec-gen install --yes --lang <言語>` を実行します（または custom の 2 つのキーを設定して `npx spec-gen install`）。

- 作成済みの仕様書はそのままで、検査にも通ります。組み込みの確度ラベルは日英どちらも常に認識し、章は見出しではなくマーカーで見つけるためです
- `sg-workspace/` と `docs-site/` に既にあるファイルは置き換えません（`outputs/how-to-read.md`、`glossary.md` など）。新しい版が必要なら、そのファイルを消して install を再実行します
- 自作のテンプレートはそのまま使います

## テンプレート

解決順: `sg-workspace/outputs/templates/` → `.spec-gen/custom/templates/` → `.spec-gen/templates/`

- プロジェクト固有 → `outputs/templates/`
- 組織標準（複数プロジェクト共通） → `.spec-gen/custom/templates/`（この folder ごと社内で配布すればよい）

`feature-spec.md` を自作する場合は `<!-- sg:section id="..." required claims -->` マーカーを各章の直前に置きます。
「資料とコードの差分」「未解決事項」「根拠一覧」に相当する章を残すことを強く勧めます。

既定のテンプレートは日本語版と英語版があります。ほかの言語にするときは `feature-spec.md` の見出しを翻訳できます。CLI は章をマーカー（`id`）で見つけるので、マーカーだけ残してください。
`（…）`（英語版は `(TODO: ...)`）の形の文は記入の案内で、`check` は未記入とみなします。
プランのテンプレートは章を番号（`## 2.`、`## 3.` など）で見つけるので、番号を残してください。`design export` は `module-design.md` の列名をキーに使うので、途中で変えないでください。

## レビュアーを増やす

1. `.claude/agents/sg-reviewer-<name>.md` を作る（既存のレビュアーをコピー）。例: `security`（認可・入力検証の記述）、`ops`（運用・障害時の振る舞い）
2. `.spec-gen/custom/config.yaml` の `build.reviewers`（機能仕様書）または `design.reviewers`（詳細設計書）に `<name>` を追加
3. 既存の機能・モジュールに適用する場合は plan.md / packet.md の frontmatter の `reviewers` も更新（新規 scaffold 分は自動）

pipeline は `reviewers` の名前から `sg-reviewer-<name>` を起動し、`reviews/<name>-itN.md` を集計します。

## コード・資料の変更（drift）の扱い

次のサイクルの `/sg-plan` は、コードや資料が前回の解析から変わっていれば、影響するものだけを見直しに戻します（[workflow.md の 2.0](workflow.md)）。

- **差分に数えたくないファイル**（生成コード、ビルド成果物、テストなど）は `sources/code/scope.yaml` に `kinds` を付けない行で理由付きで除外します。除外したファイルは網羅性の対象からも外れ、変更しても drift になりません（`kinds` を付けた行はユニットだけを外すので、ファイルの変更は drift に数えます）
- **見直し不要な変更**（整形・コメントだけなど）は、drift 段階で `drift accept` を選べば何も戻さずベースラインだけ進みます
- **一部だけ見直したい**ときは `drift apply --only M-001,F-012,catalog` のように、戻すモジュール・機能とステップ（`modules` / `catalog`）を選べます
- **全体をやり直したい**（大きなリファクタリングの後など）ときは `npx spec-gen drift apply --all`
- **対象コードは git の作業ツリーに置き、コミットしてから解析する** と、drift が行単位になり、見直しに戻る機能が根拠の行が変わったものだけに絞られます。解析した時点で未コミットだったファイルは、次の drift ではファイル単位になります
- **資料** は、登録した場所のファイル・フォルダをそのまま見ます。新しい版を同じ場所に上書きすれば、次の `/sg-plan` で読み直しが提案されます（別の場所に置いた場合は `source set <ID> --location <path>` で場所を変えます）
- **Web サイト** は自動では取り直しません。更新を反映したいときは `npx spec-gen source fetch <ID>` で取り直してから `/sg-plan` を実行します
- 既定で走査しないディレクトリ（`node_modules`、`dist`、`build`、`target`、ドットディレクトリなど）は CLI のデータ表（`src/commands/code.js`）にあり、インベントリとベースラインで共通です

## スキルの手順を変える

`.claude/skills/sg-*/` を直接編集できます（更新時は `*.sg-new` で保護されます）。`/sg-plan` は段階ごとの手順を補助ファイル
`.claude/skills/sg-plan/stages/{drift,design,survey}.md` に持っているので、たとえば機能一覧の作り方だけを変えたいときは `stages/survey.md` だけを編集します。`/sg-run` も同様に `.claude/skills/sg-run/modes/{batch,single,plan,review,resolve}.md` に分かれています。
共通の生成パイプライン（ウェーブの進め方と、書き手 → 機械チェック → レビュー → 修正）は `.spec-gen/pipeline.md` です。
指示文は英語ですが、生成物と会話の言語は `document_language` / `communication_language` で決まります。

## テーマ

`docs-site/themes/<name>.css` を追加し `site.theme: <name>` → `npx spec-gen site sync`。
個別の調整は `docs-site/src/styles/custom.css`（spec-gen は触りません）。
`notes`（既定）は清青テックスタイルのテーマです。ダークモードは深いネイビー × ブライトブルー、ライトモードは白 × 濃青。Web フォントの Inter + Noto Sans JP、広めで中央に置いた本文、ページタイトル背景の電子回路風の模様、青系の注記ボックス、draw.io 風の図（処理は青の四角、判断は黄、データストアは緑、線は直角に配線）を使います。
`modern` は一般的な技術系ドキュメントサイト風の配色・余白・サイドバー・表・コードブロックです。
新しい spec-gen で追加された組み込みテーマは、`docs-site/themes/` にコピーがなくても使えます。コピーがある場合はそちらが優先されます。
Mermaid 図の大きさ調整（自然な大きさで表示し、横長の図はスクロール、クリックで全画面）は全テーマ共通で、`site sync` のたびに適用されます。ページ下部の「前へ / 次へ」リンクは出しません（読者はサイドバーと目次で移動します）。

テーマは、CSS では書けない設定を 2 つ、コメント内の `@sg` 行で指定できます。`site sync` がそれを `docs-site/sg-site.json` に写し、`astro.config.mjs` が使います。

| 行 | 効果 |
|---|---|
| `@sg fonts <スタイルシートの URL>` | `<head>` で Web フォントを読み込む |
| `@sg color-scheme dark`（または `light`） | 初めて訪れた人に見せるモード（`notes` はダーク）。訪問者がテーマのメニューで選んだもの（「自動」を含む）が優先される。指定しなければ端末の設定に従う |
| `@sg diagrams drawio` | Mermaid を中立の `base` テーマと直角配線の ELK（`@mermaid-js/layout-elk`）で一度だけ描画し、ライト／ダークの配色はテーマの CSS で付ける。指定しなければ Mermaid 自身のライト／ダークテーマを使う |

### 古いバージョンで作ったサイトの更新

`npx spec-gen install`（更新）と `npx spec-gen site update` は、サイト内の spec-gen のファイル（`astro.config.mjs`・`package.json`・`README.md`・`src/content.config.ts`・組み込みの `themes/*.css`）をインストールしたバージョンのものに更新します。そのあと、サイトのフォルダで `npm install`（`package.json` が変わったとき）と `npx spec-gen site sync` を実行します。

- 置き換えるのは、spec-gen が書いたままのファイルだけです。spec-gen は書いた内容を `docs-site/.sg-files.json` に記録します（コミットしてください）。記録のない v0.8.1 以前のサイトは、spec-gen がこれまでに配布したすべての版と比べて判定します。
- 自分で変更したファイルは残します。spec-gen 側の版も変わっていれば、新しい版を `*.sg-new` として横に置くので、マージしてください。
- `src/styles/custom.css` は利用者のファイルで、触りません。`sg-site.json`・`src/styles/theme.css`・各ページは `site sync` が作り直します。
- `.spec-gen/custom/config.yaml` も利用者のファイルです。`site.theme` を指定している場合（以前の `/sg-init` が書いた `modern` など）はそのテーマのままで、更新時にその旨を表示します。新しい見た目にするには、その行を消すか `notes` にしてください。

## 権限（承認の確認を減らす）

`install` は Claude Code の権限を設定します。`permissions.level`（または `install --permissions`）が `standard`（既定）なら、`ls` `find` `grep` `wc` `cat` `git log` `git diff` などの**読み取り専用**コマンドも許可します（コード解析のたびに承認を求められないため）。書き込み・削除・実行系は許可しません。`minimal` は spec-gen 関連だけです。

許可ルールだけでは、ループ・シェル変数・`sed`・ヒアドキュメントなどを含むコマンドで確認が出ます。そこで追加のインストールなしで次の 3 つを行います。

| 仕組み | 内容 |
|---|---|
| エージェントの指示（`.spec-gen/rules/shell.md`） | 読むのは Read、作るのは Write、直すのは Edit。シェルは `npx spec-gen`・変換ツール・単純な読み取りコマンドだけ。対象コードは実行しない |
| 差し戻しフック（`.claude/settings.json` の PreToolUse → `spec-gen hook bash`） | **`sg-*` のサブエージェントに限り**、確認が出そうな書き方を実行せず、代わりの方法を伝えて差し戻す。**差し戻すだけで、何も許可しない**（判定の漏れは通常の確認になる）。メインの会話には作用しない |
| リポジトリ外のソース | `source add` で、フォルダを `additionalDirectories`（読み取りで確認が出ない）と `Edit` の deny（書き換え禁止）にも登録する（`.claude/settings.local.json`） |

フックを使わない場合は `.spec-gen/custom/config.yaml` に `permissions: { bash_guard: false }` を書いて `npx spec-gen install` を再実行します。フックはローカル依存（`node_modules/spec-gen`）を呼びます。
`rm`・`npm install`・新しい Web サイトへのアクセスなどは、引き続き確認が出ます。

### それでも確認が多い場合: サンドボックス（任意）

Claude Code のサンドボックス（OS レベルの隔離）を使うと、隔離内の Bash を確認なしで実行できます。Linux / WSL2 では `bubblewrap` と `socat` のインストールが必要なため、spec-gen は自動では設定しません。
`.claude/settings.local.json` の例です（`<対象コード>` は置き換えます）。詳しくは [Claude Code のサンドボックスの説明](https://code.claude.com/docs/en/sandboxing)。

```json
{
  "sandbox": {
    "enabled": true,
    "autoAllowBashIfSandboxed": true,
    "failIfUnavailable": true,
    "filesystem": { "denyWrite": ["./<対象コード>"], "denyRead": ["~/.ssh", "~/.aws"] }
  }
}
```

## モデル

サブエージェントのモデルは `.claude/agents/sg-*.md` の `model:` で決まります。既定では、成果物の本体や構造を決める
エージェントはメインのセッションと同じモデル（`inherit`）、範囲が決まっていて並列に大量に動くエージェントは `sonnet` です。

| `model:` | エージェント | 理由 |
|---|---|---|
| `inherit` | sg-spec-writer, sg-design-writer, sg-overview-writer, sg-outline-architect, sg-code-mapper, sg-catalog-integrator, sg-page-mapper, sg-coverage-reviewer, sg-reviewer-consistency | 最終成果物を書く／全体の構造や網羅性を判断する |
| `sonnet` | sg-source-reader, sg-feature-extractor, sg-planner, sg-plan-reviewer, sg-page-writer, sg-page-reviewer, sg-reviewer-evidence, sg-reviewer-completeness | 1 件ずつ範囲が決まった読み取り・抽出・照合で、件数が多い（後段でレビューされる） |

レビュアーを書き手と別のモデルにすると、異なる視点も得られます。すべてを同じモデルにしたいときは `model:` を
`inherit`（または `opus` / `sonnet`）に書き換えます。書き換えたファイルは更新時に上書きされず、新版が `*.sg-new` として並びます。
`claude_args: ["--model", "sonnet"]` はメインのセッションのモデルなので、`inherit` のエージェントにだけ効きます。
