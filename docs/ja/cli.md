# CLI — スキルが内部で使う決定的な処理

[English](../en/cli.md) | **日本語**

spec-gen では、LLM に任せない処理を CLI（`npx spec-gen`）が受け持ちます。
状態遷移、ID の採番、次にやることの判定、根拠の実在チェック、網羅性の集計、コード・資料の差分の判定、レビューの集計、サイトの生成です。
スキル（`/sg-*`）とサブエージェントは「いつ・誰が・何を」を決め、状態の読み書きは必ずこの CLI を通します。

```mermaid
flowchart LR
    SK["スキル /sg-*<br/>サブエージェント"] -->|npx spec-gen …| CLI["spec-gen CLI"]
    CLI <-->|ロックして読み書き| WS[("sg-workspace/")]
```

- **並列でも壊れない**: 共有ファイル（registry・deferred・decisions・機能の状態・state・ベースライン）は、ロックを取ってから更新します。
  並列のサブエージェントや、無人ループと対話セッションが同時に呼んでも衝突しません。
- **全コマンドの一覧**: `npx spec-gen help`

## 人が直接使うコマンド

| コマンド | 用途 |
|---|---|
| `npx spec-gen hook bash` | Claude Code の PreToolUse フック（`install` が登録。人は打たない）。`sg-*` サブエージェントの確認が出るシェルコマンドを差し戻す。何も許可しない |
| `npx spec-gen install [--yes] [--permissions standard\|minimal]` | スキル・エージェント・テンプレート・ルールを展開する。再実行で最新版に更新（変更したファイルは `*.sg-new` で保護）。`standard`（既定）は `ls` `find` `grep` `git log` などの読み取り専用コマンドも許可して承認の確認を減らし、`minimal` は spec-gen 関連だけ許可する |
| `npx spec-gen doctor` | 環境の診断（Node・ローカル依存・変換ツール・ソースの所在）。何も変更しない |
| `npx spec-gen loop [--parallel N] …` | `/sg-run` を無人で繰り返す（端末で実行。[workflow.md](workflow.md#無人で回すspec-gen-loop)） |
| `npx spec-gen source locate <SRC-ID> <path>` | 対象コードの場所がマシンごとに違うときに、このマシンでの場所を登録する |
| `npx spec-gen status` / `next` | 現在地と次の一手（`/sg-help` と同じ情報） |

## スキル・サブエージェントが使うコマンド

```bash
npx spec-gen status | next [--json] | paths   # next --json の stage で /sg-plan・/sg-run が段階・モードを決める（also: /sg-run と並行できるページ層）
npx spec-gen status --plan                    # 計画の残りの対応と次に取り組む場所の表（/sg-plan が開始前に表示。drift・outline・design・survey の分。機能一覧の承認後は骨子の見直し）
npx spec-gen state set init.product done      # init / outline / design / survey のステップの状態
npx spec-gen log "引き継ぎ" --session sg-run   # セッションの終わりの引き継ぎ

npx spec-gen source add --type public-doc --title "利用者マニュアル" --location sg-workspace/inbox/public-docs/manual.pdf
npx spec-gen source fetch SRC-003             # Web サイトの原文をローカルに保存
npx spec-gen code scan ../product-src         # 言語非依存の構成スキャン（言語別・ディレクトリ別の行数と推定トークン）
npx spec-gen code inventory                   # 画面・API・ジョブ・テーブルなどのコード単位（初回はベースラインも記録）

npx spec-gen outline check [A-xx|root]        # 骨子の形と機能の配置（全機能が 1 つの中項目・空の中項目なし）／概要書の章・図・言及
npx spec-gen outline summary | diff | approve [--skeleton]   # 骨子の全体図と表・承認済みからの差分・承認の記録（比較元 outline/approved.yaml。--skeleton は構造だけ検査）
npx spec-gen outline status | packet A-01 | stamp A-01   # 概要書の状態（waiting/ready/stale/current）・書き手のパケット・レビュー後の確定
npx spec-gen outline diagram [A-01]           # 骨子の Mermaid 図（システム全体、または 1 つの大項目と配下の機能）

npx spec-gen design scaffold | list | claim   # モジュール（M-xxx）の詳細設計書
npx spec-gen design export                    # 詳細設計書の表を design.json・design/index.json に（AI・ツール向けのデータ）
npx spec-gen page scaffold|list|check            # ページ（画面・外部インターフェース）の雛形・一覧・検査
npx spec-gen page capture P-001|--all          # 画面キャプチャ（Playwright。テスト環境の URL が必要）
npx spec-gen page compare P-001|--all          # 入力資料の画像と実画面の対応づけ
npx spec-gen coverage --gate design|catalog   # コード単位の網羅性（モジュールごとのファイル数・推定トークン・ユニット数も表示）
npx spec-gen drift | drift apply [--only M-001,F-012,SRC-003,outline] | drift accept   # コード・資料の変更と影響範囲（apply の followup: 続きをこのセッションで済ませるか）

npx spec-gen feature scaffold | list | ready --for plan | claim --limit 3 | status F-012 approved
npx spec-gen check F-012                      # 章・確度ラベル・根拠参照（ファイル・行範囲・ID）の検査
npx spec-gen check F-012 --bundle             # 検査に加え、主張ごとに引用先（コード範囲・資料のアンカー・決定）の抜粋を evidence-bundle.md に書く（根拠レビュアー用）
npx spec-gen check F-012 --plan               # プランの検査（参照の実在・読む量）
npx spec-gen review summary F-012             # レビュアーの判定の集計（approved / changes-requested / incomplete / stale）
npx spec-gen review plans [--approve-clean]    # プラン承認用の一覧（--approve-clean: 機械チェック ok・プランレビュー pass のものを承認）
npx spec-gen review plans --sheet [--limit 10] # 人の承認用の表（スコープ・論点・確認事項・重大な指摘をプランから抜き出す）
npx spec-gen catalog plan | merge             # 機能抽出の統合を 1 体で行うか shard に分けるか / shard の結果を features.yaml に結合して ID を振る
npx spec-gen feature summary                  # 機能一覧の承認用の集計（中項目（骨子が無ければカテゴリ）×優先度・basis 別・docs-only / code-only の機能名）

npx spec-gen defer add --type conflict --title "取消可能時間: 資料48h/コード24h" --feature F-012
npx spec-gen decision add --title "..." --decision "..." --refs DW-004,F-012
npx spec-gen template path feature-spec       # テンプレートの解決（workspace > custom > 既定）
npx spec-gen site init | sync | update        # Astro + Starlight のサイト（update: このバージョンの astro.config.mjs・package.json・テーマに更新）
```

## コマンドの分類

| 分類 | コマンド | 詳細 |
|---|---|---|
| セッションの状態 | `status` `next` `paths` `state` `log` | [file-formats.md](file-formats.md)（state.yaml・sessions/） |
| 原本 | `source` `code scan` `code inventory` | [file-formats.md](file-formats.md)（registry.yaml・inventory） |
| 変更への追従 | `drift` | [architecture.md](architecture.md#42-コード資料の変更への追従drift) |
| 骨子・概要書 | `outline` | [architecture.md](architecture.md#43-骨子と上位の整合機械チェック)・[file-formats.md](file-formats.md)（outline.yaml） |
| 詳細設計・網羅性 | `design` `coverage` | [architecture.md](architecture.md#41-コード単位の網羅性機械チェック) |
| 機能 | `feature` | [architecture.md](architecture.md#3-機能のライフサイクル)（状態遷移） |
| 未解決事項・決定 | `defer` `decision` | [file-formats.md](file-formats.md)（deferred.yaml・decisions.md） |
| 品質ゲート | `check` `review` | [file-formats.md](file-formats.md)（根拠記法・レビューファイル） |
| テンプレート・サイト | `template` `site` | [customization.md](customization.md) |
| 無人実行 | `loop` | [workflow.md](workflow.md#無人で回すspec-gen-loop) |
| 環境 | `install` `doctor` | [workflow.md](workflow.md#0-インストール) |

実装は `src/commands/<コマンド>.js` にあります（開発者向けの説明は [developing.md](developing.md)）。
