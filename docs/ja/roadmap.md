# Roadmap

[English](../en/roadmap.md) | **日本語**

## v0.1（このリポジトリ）

- [x] インストーラー（スキル・エージェント・テンプレート・ルール・workspace、更新時の変更保護、不要になったスキルの削除、古い state.yaml の読み替え）
- [x] CLI: status / next / paths / state / log / source（add・set・list・show・locate・fetch）/ code scan・inventory / design / coverage / drift / loop / feature / defer / decision / check / review / template / site / doctor
- [x] スキル 5 個（init / plan / run / publish / help）。人が回すのは init → plan → run → publish → plan のサイクルだけで、始める場所は `next --json` の `stage` が決める
      （サイト・テンプレートのセットアップは init のステップ、drift・詳細設計・機能一覧は plan の段階、機能ごとのプランと生成・判断は run のモード）
- [x] サブエージェント 13 個（資料読み取り・コード地図・モジュール分割・詳細設計の書き手・機能抽出・統合・網羅レビュー・プラン・プランレビュー・書き手・3 レビュアー）
- [x] コード単位のインベントリと網羅性ゲート（`coverage --gate design|catalog`、`check M-xxx`）。scope.yaml の除外は、`kinds` を付けた行はユニットだけ、`paths` だけの行はファイルごと
- [x] **drift 検出**: ベースライン（ファイルごとのハッシュ）といまのコードを比べ、影響するモジュール・機能・ステップだけを戻す（`spec-gen drift [apply|accept]`、/sg-plan の drift 段階）。
      人が選んだものだけを戻す部分適用（`drift apply --only M-001,F-012,catalog`）。git があれば行単位で判定し、位置だけずれた根拠の行番号は付け替える。
      資料（ファイル・フォルダ・Web サイトのスナップショット）も、読んだときの内容と比べて、読み直しと `ev:src:` で根拠にする機能・機能一覧だけを戻す
- [x] Web サイトのスナップショット取得（`source fetch`）と、マシンごとのソース所在（`source locate`）
- [x] 機能仕様書・詳細設計書テンプレート（章マーカー・確度ラベル・根拠参照）
- [x] Astro + Starlight サイトと GitHub Pages ワークフロー、テーマ 3 種
- [x] **headless runner**: `spec-gen loop` が `claude -p "/sg-run N --headless"` を新しいセッションで繰り返し起動する。生成できる機能があるあいだ続け、
      先にやるべきこと（init・drift・design・survey）が残っているとき・生成できる機能がなくなったとき・上限（回数・時間・コスト）・1 回の時間切れ・進捗なしで止まる。`sessions/loop.jsonl` に記録
- [x] テスト（e2e・並列ロック・段階の判定・drift・loop）

## v0.6（骨子からの分析）

- [x] **骨子（outline）段階**: 資料から機能仕様書の大項目・中項目を先に作って承認し（G1c）、機能一覧で機能を中項目に配置しながら骨子を増減する。
      `spec-gen outline check / summary / diff / approve` が配置と承認済みからの差分を機械的に示す。structure の網羅性レビュアー
- [x] **積み上げ（roll-up）**: 機能が揃った大項目から概要書、最後にシステム全体の概要（`/sg-run --overview`、`outline packet / check / stamp / status`）。
      子との食い違いは DW（structure）で骨子の見直しに戻す
- [x] **図解の必須化**: テンプレートの `diagram` 属性を `check` が検査。機能仕様書 v2（処理の流れ・状態の変化）、概要書、詳細設計書の処理フロー
- [x] **詳細設計のデータ化**: 列を固定した表を `design export` が design.json / design/index.json に書き出し、サイトでも JSON を公開
- [x] サイトの機能仕様を大項目 → 中項目 → 機能で表示し、大項目ページ（概要書）・機能ページの位置づけを付ける

## v0.7（配布と英語ドキュメント）

- [x] APM（Agent Package Manager）での配布: `apm install mike-sugimoto/spec-gen --target claude` で入口のスキル `/sg-setup` を入れる
- [x] 英語版の README・ドキュメント（`README.md`、`docs/en/`。日本語は `README.ja.md`、`docs/ja/` に移動）

## v0.8（英語の組み込み対応）

- [x] **英語の組み込み対応**: テンプレート・確度ラベル・指示文の中の章名・ワークスペースとサイトのファイル・CLI の表とメッセージが `document_language` / `communication_language` に従う。
      日本語ラベルで書いた既存の仕様書もそのまま有効
- [x] v0.8.1: 概要書の作業パケットに仕様書が引用する open の DW をすべて載せる。差し戻した機能をすぐ再開できる。`check` が表の行のセル数を検査する
- [x] v0.9.0: 清青テックスタイルの `notes` テーマ（既定はダークモード、draw.io 風の図）を既定に。ページ下部の前へ / 次へリンクをなくす。`site update`（`install` でも実行）で既存のサイトを新しい版に更新

## 次の版の候補

- [ ] **詳細仕様書**（How）テンプレートとパイプライン: シーケンス図・クラス責務・CRUD 表・状態遷移
- [ ] **横断ドキュメントの自動生成**: 画面一覧・API 一覧・バッチ一覧・テーブル CRUD マトリクス（features.yaml と spec から集計）
- [ ] `spec-gen check` の拡張: 根拠行に引用語句が実在するか（`ev:code:...#L10 "CANCEL_WINDOW"`）、章ごとの最低 claim 数
- [ ] 資料の変換コマンド `spec-gen source convert`（markitdown / pandoc / PDF の章分割）
- [ ] Claude Code plugin 形式での配布（`/plugin install`）と、AGENTS.md 対応の他エージェント向け出力

## その後の候補

- [ ] 特性テスト（characterization test）との連携: 【推定】を実行して【確定】に上げる `ev:run:` ワークフロー（worktree 分離）
- [ ] 評価用 golden set: 人が確定した機能仕様と再生成結果の claim 一致率を測り、テンプレート・プロンプト変更の回帰を検出
- [ ] 進捗ダッシュボード（status の HTML 出力、サイトの「進捗」ページ）
- [ ] 多言語サイト（Starlight の locales）
