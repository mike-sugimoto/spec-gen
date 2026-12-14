# Roadmap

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

## v0.2 候補

- [ ] **詳細仕様書**（How）テンプレートとパイプライン: シーケンス図・クラス責務・CRUD 表・状態遷移
- [ ] **横断ドキュメントの自動生成**: 画面一覧・API 一覧・バッチ一覧・テーブル CRUD マトリクス（features.yaml と spec から集計）
- [ ] `spec-gen check` の拡張: 根拠行に引用語句が実在するか（`ev:code:...#L10 "CANCEL_WINDOW"`）、章ごとの最低 claim 数
- [ ] 資料の変換コマンド `spec-gen source convert`（markitdown / pandoc / PDF の章分割）
- [ ] Claude Code plugin 形式での配布（`/plugin install`）と、AGENTS.md 対応の他エージェント向け出力

## v0.3 候補

- [ ] 特性テスト（characterization test）との連携: 【推定】を実行して【確定】に上げる `ev:run:` ワークフロー（worktree 分離）
- [ ] 評価用 golden set: 人が確定した機能仕様と再生成結果の claim 一致率を測り、テンプレート・プロンプト変更の回帰を検出
- [ ] 進捗ダッシュボード（status の HTML 出力、サイトの「進捗」ページ）
- [ ] 多言語サイト（Starlight の locales）
- [ ] 英語版の README・ドキュメント（`README.en.md`、`docs/en/`）
