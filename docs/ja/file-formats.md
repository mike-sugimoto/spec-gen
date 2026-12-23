# File formats

[English](../en/file-formats.md) | **日本語**

> 例は `document_language` が日本語のワークスペースのものです。日本語以外では、見出し・表の列名・注記・確度ラベル（`[Confirmed]`、`[Inferred]`、`[Unknown]`）が英語になります。
> ID・キー・マーカーは同じです。[言語](customization.md#言語) を参照してください。

## sg-workspace/state.yaml

```yaml
phase: survey            # init → outline → design → survey → build → publish（ステップが全部閉じると自動で進む）
steps:
  init:    { product: done, documents: done, code: done, site: done, templates: done }
  outline: { hypothesis: done, skeleton: done, skeleton_approved: done }
  design:  { inventory: done, modules: done, modules_approved: done }
  survey:  { extract: done, merge: in-progress, coverage_review: pending, catalog_approved: pending }
history:
  - { at: 2026-12-01T10:00:00Z, set: init.product, to: done }
  - { at: 2026-12-08T09:00:00Z, set: survey.coverage_review, to: pending, note: drift since 2026-12-01T10:00:00Z }
```

- 更新: `npx spec-gen state set <phase>.<step> pending|in-progress|done|skipped`（phase は init / outline / design / survey）
- `drift apply` は、影響するステップだけを `done` → `pending` に戻し、`phase` も戻した段階に合わせます（history に理由が残ります）
- v0.6 より前の state.yaml（`outline` フェーズが無い）は、読み込み時に `design.outline` を `outline.hypothesis` に移します。機能一覧が承認済み（`survey.catalog_approved` が done / skipped）なら `outline.skeleton`・`skeleton_approved` を skipped にし、機能はカテゴリのまま生成を続けます（後から骨子を入れるときは `/sg-plan outline skeleton`）。未承認なら新しいワークスペースと同じく骨子から進みます。次の `state set` で書き戻され、history に記録されます

## next --json（次にやることの判定）

ファイルではありませんが、スキルがこの出力で始める場所を決めるので形式を固定しています。判定は `src/commands/status.js` の `recommend()`。

```json
{ "command": "/sg-plan", "stage": "survey", "step": "merge", "phase": "survey", "reason": "survey 段階: 次は「機能一覧への統合」(merge)" }
```

`stage: build` のときは、並行して進められる `/sg-plan` の作業を `also` に入れます（骨子の見直しがあればそれ、無ければ残っているページ層）。
`step: review`（骨子の見直し）は state のステップではなく、`args: "outline review"` で示します。

| `stage` | `command` | 条件（上から順に判定） |
|---|---|---|
| `init` | `/sg-init` | init のステップが残っている |
| `drift` | `/sg-plan` | コードがベースラインから変わっている、またはベースラインが無いが解析済み |
| `outline` | `/sg-plan` | outline（骨子）のステップが残っている |
| `design` | `/sg-plan` | design のステップが残っている、または詳細設計書が未完了のモジュールがある（`step: run`） |
| `survey` | `/sg-plan` | survey のステップが残っている、または機能フォルダが無い |
| `outline`（`step: review`） | `/sg-plan outline review` | 機能一覧の承認後、`outline check` がエラー（機能が骨子の外にある）。`/sg-run` より先 |
| `build` | `/sg-run F-xxx` | 途中（drafting / reviewing / revising）の機能がある |
| `build` | `/sg-run` | approved の機能がある（プラン未作成の機能も続けて作る） |
| `build` | `/sg-run` | 承認待ち（planned）またはプラン未作成（identified）の機能がある（プラン作成・承認から始める） |
| `outline`（`step: review`） | `/sg-plan outline review` | 生成できる機能が無く、未解決の structure DW か承認後の骨子の変更がある（生成できる機能がある間は `also`） |
| `build` | `/sg-run --overview` | 機能がすべて done になった大項目の概要書、またはシステム全体の概要が未作成・古い（`mode: "overview"`） |
| `build` | `/sg-run --resolve` | 人の判断待ち（needs-info / blocked / open の DW）がある |
| `publish` | `/sg-publish` | すべて done |

## sources/registry.yaml（原本レジストリ）

```yaml
sources:
  - id: SRC-002
    type: public-doc        # product-brief | website | public-doc | design-doc | code | supplement
    title: 利用者マニュアル v3.2
    location: sg-workspace/inbox/public-docs/manual.pdf   # path (repo-relative or absolute) or URL
    kind: file              # file | dir | url
    status: confirmed       # registered → digested → confirmed | excluded
    digest: public-docs/SRC-002.md                         # relative to sources/
    sha256: 3f1c…
    added: 2026-12-01
```

- `location` は、リポジトリ内か 2 階層以内の兄弟ディレクトリならリポジトリからの相対パスで、それ以外は絶対パスで記録します。
- **マシンごとの場所** は `sources/locations.local.yaml`（git 管理外）に `npx spec-gen source locate SRC-004 /path/on/this/machine` で記録し、registry より優先されます。
  チームメンバーのマシンでパスが違う場合は、`doctor` が該当ソースと `source locate` のコマンドを示します。
- Web サイトは `npx spec-gen source fetch SRC-003` で `sources/converted/SRC-003/`（各ページの Markdown と `index.md`）に原文を保存し、
  registry の `snapshot` に記録します。sg-source-reader はスナップショットがあればそちらを読みます。
- Word / PowerPoint / Excel は `sg-source-reader` が `sources/converted/<ID>.md` に Markdown 化してから読みます（変換結果も根拠として残す）。
- `source add` は、そのソースをサブエージェントが確認なしで読めるよう Claude Code の許可を追加します。URL なら `.claude/settings.json` に `WebFetch(domain:<host>)` を、リポジトリ外のパスなら `.claude/settings.local.json` に `Read(//<絶対パス>/**)` を追加します。

## outline/outline.yaml（骨子 — 機能仕様書の大項目・中項目）

sg-outline-architect が資料と製品概要から作り（コードは読まない）、人が承認します（`outline approve` が `outline/approved.yaml` に記録）。
機能一覧（survey）で各機能を中項目に配置し、コードと食い違う所は項目を足す・外す・分けます。サイトの「機能仕様」はこの順に並びます。

```yaml
title: "Foo 機能仕様書"
areas:                      # 大項目
  - id: A-02                # A-01 …。変えない・再利用しない
    title: 注文
    slug: order             # 省略可。フォルダ名 outline/A-02-order/
    summary: 注文の受付から取消まで
    origin: docs            # 項目を立てた根拠: docs（資料）| code（コードのみ）| brief（製品概要のみ）
    evidence: [ev:src:SRC-002#order]
    groups:                 # 中項目
      - id: A-02-01         # A-02-01 …。移動しても ID はそのまま
        title: 注文受付
        summary: 利用者がカートから注文を確定する
        includes: 支払い方法の選択
        excludes: 注文後の変更（A-02-02）
        origin: docs
        evidence: [ev:src:SRC-002#checkout]
      - id: A-02-03
        title: 一括取込
        summary: CSV で注文を取り込む
        origin: code        # 資料に無く、コードで見つかった
      - id: A-02-04
        title: ギフト注文
        out_of_scope: true  # 消さずに外す
        note: 資料のみ。2024 年に廃止済み（DEC-007）
```

`npx spec-gen outline check` が検査すること:

| 対象 | エラー | 警告 |
|---|---|---|
| 骨子そのもの | ID の形式・重複、title なし、中項目の無い大項目、3 階層目 | summary なし、大項目の中項目が `outline.max_groups_per_area`（既定 8）超 |
| 機能を配置した後（features.yaml に機能がある） | 中項目の無い機能、存在しない・対象外・大項目の ID を指す `outline:`、**機能の無い中項目** | 中項目の機能が `outline.max_features_per_group`（既定 12）超、別の大項目へ移動した中項目 |

関連するファイル:

| ファイル | 書き手 | 内容 |
|---|---|---|
| `outline/approved.yaml` | `outline approve` | 最後に人が承認した骨子（G1c・G2・G1d の見直し）。`outline diff` / `summary` の比較元。編集しない。G1c では `--skeleton`（構造だけを検査） |
| `outline/drift.md` | `drift apply` | 骨子が根拠にする資料が変わったときの見直しの理由（変わった資料と、それを `evidence` に持つ大項目・中項目）。`state set outline.skeleton_approved done` で CLI が消す |
| `outline/outline-notes.md` | sg-outline-architect | 骨子の切り方の理由・未決の論点 |
| `outline/changes.md` | sg-catalog-integrator / sg-outline-architect | 承認後に骨子を変えた理由（日付・項目・変更・理由・きっかけ） |
| `outline/A-xx-slug/overview.md` | sg-overview-writer | 大項目の概要書（テンプレート `area-overview`）。frontmatter の `stamp` はレビュー後に `outline stamp` が付ける |
| `outline/A-xx-slug/packet.md` | `outline packet A-xx` | 概要書の作業パケット（中項目・機能の一覧、各仕様書の「概要」「処理の流れ」、構成図、その機能を対象にするか仕様書が引用している open の DW。`root` では open の DW すべて） |
| `outline/A-xx-slug/review.md` | sg-reviewer-consistency（overview モード） | 概要書のレビュー（`verdict: pass` で stamp できる） |
| `outline/overview.md`・`overview-packet.md`・`overview-review.md` | 同上（`root`） | システム全体の概要（テンプレート `system-overview`） |

概要書の状態（`npx spec-gen outline status`）:

```mermaid
stateDiagram-v2
    [*] --> waiting
    waiting --> ready: 大項目の機能がすべて done
    ready --> current: check → review pass → outline stamp
    current --> stale: 子の spec.md・骨子の項目が変わった
    stale --> current: 書き直し → review → stamp
```

`stamp` は、概要書がまとめた内容（大項目・中項目の名前と概要、配下の機能の spec.md）のハッシュです。システム全体の概要は、大項目の概要書がすべて `current` になってから `ready` になり、大項目の概要書の本文のハッシュで同じように判定します。

## survey/features.yaml（機能一覧 — 機能の唯一の正）

```yaml
features:
  - id: F-012               # 変えない・再利用しない
    title: 注文取消
    slug: order-cancel      # 英数字。フォルダ名 features/F-012-order-cancel/
    outline: A-02-02        # 骨子の中項目（骨子があれば必須。`outline check` が検査）
    category: 注文           # 骨子が無いときだけ使う（骨子があれば大項目の名前になる）
    priority: P1            # P0〜P3（ready の並び順に使う）
    summary: 確定済みの注文を利用者が取り消す
    found_in: [user-manual, code]
    evidence: [ev:src:SRC-002#cancel, ev:code:src/orders/cancel.py#L5-L14]
    depends_on: [F-010]
    modules: [M-003]        # 関係するモジュール（詳細設計書）
    units: [U-5e205693]     # この機能が扱う入口ユニット（evidence の ev:code がユニットの行を含めば省略可）
    basis: both             # both（資料とコードが一致）| docs-only（資料のみ＝未実装・廃止の疑い）| code-only（コードのみ＝隠れ機能・資料の書き漏れ）
    out_of_scope: false     # true なら scaffold しない（削除せずこれで外す）
    note: ""                # out_of_scope の理由など
```

`basis` は sg-catalog-integrator が付け、`docs-only` / `code-only` の機能には DW を記録します。理由は `survey/merge-notes.md` に書きます。値は `doctor` / `feature scaffold` が検証します（省略可）。

## sources/code/inventory.json（コード単位のインベントリ）

`npx spec-gen code inventory` が作る（人もエージェントも編集しない）。読みやすい一覧は `inventory.md`。

```json
{
  "generated_at": "…",
  "roots": [{ "id": "SRC-001", "path": "/work/product-src" }],
  "counts": { "route": 120, "screen": 45, "job": 12, "table": 60 },
  "files": [{ "root": "SRC-001", "file": "src/orders/routes.js", "lang": "JavaScript", "lines": 80, "tokens": 900 }],
  "units": [{ "id": "U-5e205693", "kind": "route", "name": "GET /orders", "root": "SRC-001", "file": "src/orders/routes.js", "line": 2, "pattern": "js-router" }]
}
```

- `kind`: route / api / screen / job / consumer / cli / program（以上が **入口**）、table / entity（**データ**）
- `id` は `kind|root|file|name` のハッシュ。再スキャンしても同じユニットは同じ ID
- **用語**: *ソースファイル* = 解析対象の 1 ファイル、*ユニット* = ファイルの中の検査単位（画面・ルート・ジョブ・テーブルなど。1 ファイルに複数あり得る）、*モジュール* = 詳細設計書 1 冊分のまとまり、*機能* = 仕様書 1 本分
- `tokens` は文字数からの概算（ASCII は約 4 文字 / トークン、日本語などは約 1.5 文字 / トークン。±30% 程度）。モジュールの大きさ（サブエージェント 1 本が読む量）の目安で、正確な値ではありません。`coverage` が 15 万トークンを 100% とした割合をモジュールごとに出し、超えるものに ⚠ を付けます
- `files` は設定・データ形式（md / json / yaml / xml など）を除くソースファイル。モジュール分割の対象
- `drift apply` が作り直します（コードが変わったとき）。初回の作成時にはベースライン `snapshot.json` も記録されます

## sources/code/scope.yaml（網羅性の対象外）

```yaml
exclude:
  - paths: ["**/test/**", "SRC-002:legacy/**"]   # glob（コードルートからの相対。"SRC-xxx:" でルート指定）
    reason: テストコード                          # 必須。無いと coverage のゲートが失敗する
  - units: [U-1a2b3c4d]
    reason: ヘルスチェック
  - kinds: [cli]
    paths: ["tools/**"]
    reason: 開発者用ツール
```

| 書き方 | 外れるもの | 外れないもの |
|---|---|---|
| `paths` だけ | そのファイルと、そこにあるすべてのユニット | — |
| `kinds` だけ | その種別のユニット（どこにあっても） | ファイル |
| `kinds` + `paths` | その範囲にある、その種別のユニット | ファイル、その範囲の他の種別のユニット |
| `units` | そのユニット | ファイル |

- 外れたファイルは、モジュールへの所属（`--gate design`）とコードの変更（drift）の対象外になります。外れたユニットは、詳細設計への記載・機能への対応（`--gate catalog`）・drift の「新しい入口」の対象外になります
- `kinds` を付けた行ではファイルは外れないので、そのコードはどこかのモジュールに属させます。ファイルごと外したいときは `kinds` を付けない行を足します（`--gate design` が失敗したときに、該当する行があればそう案内されます）

## sources/code/snapshot.json（ベースライン — 解析したときのコード）

コードのファイル単位のハッシュ。最初の `npx spec-gen code inventory` が記録し、以後は `drift apply` / `drift accept` だけが更新します。
`status` / `next` はいまのコードと比べ（サイズと更新時刻が同じファイルはハッシュを再計算しない）、差分があれば `/sg-plan` の drift 段階を勧めます。

```json
{
  "taken_at": "2026-12-01T10:00:00Z",
  "roots": {
    "SRC-003": {
      "orders/routes.js": { "size": 1234, "mtime": 1764583200000, "hash": "3f9a0c1d2e4b5a67" }
    }
  },
  "git": {
    "SRC-003": { "head": "9c1e2f…", "dirty": ["orders/new.js"] }
  }
}
```

`git` は、コードルートが git の作業ツリーにあるときだけ記録します（その時点の HEAD と、HEAD と違っていた＝未コミットだったファイル）。
次の drift では `git diff -U0 <head>` で変わった行範囲を取り、**行単位** で判定します:

| 根拠 | 判定 |
|---|---|
| `ev:code:f#La-Lb` で、変わった行が a〜b と重なる（範囲の内側への行の追加も含む） | 影響あり（見直しに戻す） |
| 同じく、重ならないが上で行が増減して位置だけずれた | 行番号を CLI が付け替える（plan.md・spec.md・design.md・features.yaml の evidence） |
| 行範囲の無い根拠（ファイル全体）、追加・削除されたファイル | 影響あり |
| git が無い、HEAD が無くなった（rebase など）、ベースライン時点で未コミットだったファイル | ファイル単位（そのファイルを根拠にしていれば影響あり） |
| 作業中（drafting / reviewing / revising）の項目 | 常にファイル単位。行番号の付け替えもしない（書き手が編集中のため） |

モジュールの詳細設計書は、行単位でもこれまでどおり「変わったファイルを含むモジュール」を見直しに戻します（構造の記述なので）。行番号の付け替えだけは行います。

- 対象は `code scan` / `code inventory` と同じ（`node_modules` などの既定除外とドットディレクトリを除く全ファイル）。scope.yaml で対象外のファイルの変更は差分に数えません
- マシンにないコードルート（`source locate` 未設定）は比較しません

## sources/docs-snapshot.json（資料のベースライン — 読んだときの資料）

資料（website / public-doc / design-doc / supplement）ごとの、ファイル単位のハッシュ。sg-source-reader が読み終えて `source set <ID> --status digested` を実行した時点で記録します
（`confirmed` に直接進めた資料は、未記録の場合だけ記録）。以後は `drift apply` / `drift accept` と、読み直したときの `digested` が更新します。

```json
{ "sources": { "SRC-002": { "at": "2026-12-01T10:00:00Z", "files": { "": { "size": 52011, "mtime": 1764583200000, "hash": "a1b2c3d4e5f60718" } } } } }
```

- ファイルの資料はキー `""` の 1 件、フォルダの資料はフォルダ内の相対パスごと（ドットディレクトリを除く）
- Web サイトは `source fetch` のスナップショット（`sources/converted/<ID>/`）を対象にします。サイトの更新は、取り直したときに分かります。取り直していないサイト（WebFetch で読んだもの）は対象外
- 製品概要（product-brief）は spec-gen が書くファイルなので対象外。コードは `snapshot.json`
- `status` / `next` は、読んだ（digested / confirmed の）資料をこのベースラインと比べます（サイズと更新時刻が同じファイルはハッシュを再計算しない）。マシンにない資料は判定しません

## design/M-xxx・features/F-xxx の drift.md（コード・資料の変更一覧）

`drift apply` が、変わったファイル・資料に関係するモジュール・機能のフォルダに置きます（「コード」の章: 変更の種類・ファイル・変わった行（前回の行番号）の表。行単位で判定できないファイルは「ファイル全体」。「資料」の章: 変わった資料の ID・種別・題名）。`--only` で選んだ場合は、選んだものだけに置きます。書き手はこれを渡されて該当箇所だけを更新します。
その項目が `done` になると CLI が自動で消します。作業中・未着手の項目にも置かれますが、状態は変えません。

| 対象 | 戻し方（`drift apply`） |
|---|---|
| モジュール（変わったファイルを含む） | `done` → `revising`（iteration を 0 から数え直す） |
| どのモジュールにも属さない新しいコードファイル | state の `design.modules` / `design.modules_approved` を `pending` |
| 新しい入口ユニット、features.yaml の `units` にあるユニットの消失 | state の `survey.coverage_review` / `survey.catalog_approved` を `pending` |
| 機能（plan.md / spec.md の `ev:code:` 根拠が変わった。git があれば行単位） | `done` → `revising`（iteration 0 から）、`approved` → `planned`（再承認） |
| 内容が変わった資料 | registry の status を `registered` に戻し、state の `init.documents` を `pending`（skipped でも）。`/sg-init` で読み直す |
| 機能（plan.md / spec.md の `ev:src:SRC-xxx` 根拠の資料が変わった） | `done` → `revising`（iteration 0 から）、`approved` → `planned`（再承認） |
| 骨子の大項目・中項目（`evidence` の `ev:src:SRC-xxx` の資料が変わった） | state の `outline.hypothesis` / `outline.skeleton_approved` を `pending`、`outline/drift.md` を置く |
| 機能一覧があり、資料が変わった | state の `survey.coverage_review` / `survey.catalog_approved` を `pending` |

`drift apply --only M-001,F-012,SRC-003,outline,catalog` は、指定したモジュール・機能・資料と、キーワードで指定したステップ（`modules` = design の 2 ステップ、`outline` = outline の 2 ステップ、`catalog` = survey の 2 ステップ）だけを戻します。
選ばなかったものは見直し不要として扱い、ベースラインはそれも含めて前へ進みます（選ばなかった資料は、いまの内容がベースラインになります）。影響範囲に無い ID や、戻すものが無いキーワードはエラーになり、何も変更しません。

## survey/drift.md（機能一覧を見直す理由）

`drift apply` が survey の coverage_review を `pending` に戻したときに置きます。「コードの入口の増減」（新しい入口・消えた入口）と「内容が変わった資料」の章があり、
/sg-plan の survey 段階はこれを見て、入口の割り当て（`coverage --gate catalog`）と、変わった資料についての docs-to-catalog レビューだけを行います。
`state set survey.catalog_approved done` で CLI が消します。

## design/modules.yaml（モジュール一覧）

sg-code-mapper（partition）が作り、人が承認する。`npx spec-gen coverage --gate design` が、すべてのソースファイル・ユニットが
**ちょうど 1 つ** のモジュールに属すること（未所属・重複なし）を検査する。

```yaml
modules:
  - id: M-001               # 変えない・再利用しない
    title: 注文管理
    slug: order
    summary: 注文の登録・変更・取消と、その状態管理
    paths: ["src/order/**", "SRC-002:batch/order*.cbl"]
    depends_on: [M-002]     # 参考情報（作成順は制約しない）
    outline: [A-02-01, A-02-02]  # 主に支える骨子の中項目（共通基盤なら省略）
```

## design/M-xxx-slug/packet.md と design.md（詳細設計書）

- `packet.md`: 状態（frontmatter は feature の plan.md と同じ。`design scaffold` 時点で `approved`）と、
  **このモジュールの対象ユニット・ファイルの一覧**（`<!-- sg:units:start -->` 〜 `<!-- sg:units:end -->`。`design scaffold --refresh` で再生成）
- `design.md`: テンプレート `module-design`。章マーカー・確度ラベル・根拠のルールは機能仕様書と同じ。
  加えて `npx spec-gen check M-xxx` が、packet.md のユニットが **すべて** 本文に現れることを検査する
  （その行を含む `ev:code:` 範囲、ユニット ID、またはバッククォートで囲んだ名前 `` `GET /orders` ``）
- レビュー・状態遷移・`done` の条件は機能と同じ（`spec-gen design status / claim / ready`、`review summary M-xxx`）
- 読み手は 2 種類: 人（散文と図。「6. 主要な処理フロー」は図が必須）と AI エージェント（表）。表の列はテンプレートのまま固定し、
  1 行 1 項目、ID（`U-`・`M-`・`F-`・`A-xx-yy`）は専用の列に書きます

### design/M-xxx-slug/design.json と design/index.json（詳細設計のデータ）

`npx spec-gen design export`（`site sync` も実行）が design.md の表を読み取って書き出します。LLM は使いません。

```json
{
  "module": "M-003", "title": "注文管理", "status": "done", "outline": ["A-02-01"],
  "summary": "注文の登録・変更・取消と、その状態管理を担う。",
  "entries": [
    { "row": { "ユニット": "U-5e205693", "種別": "route", "入口": "`POST /orders/:id/cancel`", "処理の概要": "注文を取り消す", "中項目": "A-02-02", "確度・根拠": "【確定】 `ev:code:src/orders/routes.js#L40-L52`" },
      "label": "confirmed", "refs": ["ev:code:src/orders/routes.js#L40-L52"], "units": ["U-5e205693"], "outline": ["A-02-02"], "modules": [], "features": [], "dw": [] }
  ],
  "interfaces": [], "data": [], "dependencies": [], "structure": [], "crosscutting": [], "feature_hints": []
}
```

`design/index.json` は全モジュールの要約（`modules`: ID・名前・状態・概要・中項目・依存・関係する機能・件数）と、
ユニット → モジュール（`units`）、データ → それを扱うモジュール（`tables`）、モジュール間の依存（`dependencies`）の索引です。
サイトでは `sg-data/design-index.json` として公開し、詳細設計の一覧ページに依存関係の図を載せます。

## survey/catalog-parts/ と survey/merge-candidates.md（分割した統合）

`npx spec-gen catalog plan` が分割を決めたときだけ作られます。

| ファイル | 書くもの | 内容 |
|---|---|---|
| `catalog-parts/<shard>.input.md` | `catalog plan` | その shard の抽出ファイル・モジュールと、`ev:src` のアンカーで振り分けた資料の行 |
| `catalog-parts/<shard>.yaml` | sg-catalog-integrator（shard） | features.yaml と同じ形式で **`id` の無い** 機能 |
| `catalog-parts/<shard>-notes.md` | sg-catalog-integrator（shard） | 統合の理由・用語のゆれ（最後に merge-notes.md へまとめる） |
| `features.yaml` | `catalog merge` | shard の順に F-001 から ID を振る。出どころは `part:` に残る（最後の統合で消す） |
| `merge-candidates.md` | `catalog merge` | 重複の候補（同じ入口ユニット・同じ資料のアンカー・同じ名前）と、どの機能にも引用されていない資料の行 |

`catalog merge` は、機能が scaffold された後は実行できません（ID が固定された機能一覧は、少しずつ直す）。

## survey/coverage/code-units.{md,json}（網羅性レポート）

`npx spec-gen coverage` が作る。サイトの付録「コード網羅性」にも出る。

| ゲート | 条件 |
|---|---|
| `--gate design` | 未所属のファイル・ユニットが 0、複数モジュールに重複するファイルが 0、scope.yaml の reason 漏れが 0 |
| `--gate catalog` | 入口ユニットのうち機能に対応する割合 ≥ `coverage.min_entry_coverage`（既定 100%） |

機能への対応は、features.yaml の `evidence` / `units`、plan.md・spec.md の `ev:code:` のいずれかがユニットを指していれば成立します。

## features/F-xxx-slug/plan.md（作業パケット＋状態）

frontmatter は CLI が管理（`feature scaffold` / `feature status`）。本文は sg-planner が書く。

```yaml
---
feature: F-012
title: 注文取消
status: reviewing          # identified planned approved drafting reviewing revising done needs-info blocked deferred
priority: P1
iteration: 2               # reviewing に入るたびに +1。done / blocked / needs-info から戻ったとき（drift・再レビュー・判断）は 0 から数え直す
max_iterations: 3          # 超えると revising に進めず blocked
depends_on: [F-010]
reviewers: [evidence, completeness, consistency]   # scaffold が優先度から決める（P2/P3 は evidence, completeness）。drift で戻ったサイクルは drift_reviewers が優先
review_base: 3f1c9a…       # reviewing に入った時点の spec.md のハッシュ。変わっていれば review summary は stale
history:
  - { at: …, from: planned, to: approved, note: approved by human }
  - { at: …, from: approved, to: drafting, note: claimed, by: run-1 }   # feature claim
  - { at: …, from: done, to: revising, note: drift since 2026-12-01T10:00:00Z }   # drift apply
---
```

- `done` にできるのは `review summary` が approved のときだけ（人の判断で通すときは `--force`）。
- 最後の history から `build.lease_minutes` 以内の機能は、`feature ready --for resume` で `active: true` になる（別セッションが作業中の可能性）。
  差し戻された直後の機能（決定・drift・再レビューによる `done` → `revising`）は、まだ誰も作業していないので active にならない。`feature claim F-xxx` はこうした機能や時間切れの機能を引き受ける。状態は変えずに `claimed_at` を書き、ほかのセッションからは active に見えるようにする。

## features/F-xxx-slug/plan-review.md（プランレビュー）

`check --plan` は読むコードの推定トークン（`read_tokens`）も出し、`plan.max_read_files` / `plan.max_read_tokens` を超えると分割を勧める。
sg-plan-reviewer が書く。`npx spec-gen review plans` が集計して承認用の表を作り、`--approve-clean` は機械チェック ok・読む量が目安以内で、`verdict: pass`（またはレビュー不要の小さいプラン）のものだけを承認する（既定の `plan.approval: auto`・無人実行）。

```yaml
---
feature: F-012
reviewer: plan
verdict: concerns       # pass | concerns
findings: { critical: 0, major: 1, minor: 2 }
questions: 1
---
```

機械チェック `npx spec-gen check F-012 --plan` は、plan.md の `ev:` 参照がすべて実在すること、「3. 読むべきコード」が空でないこと、
ファイル数が `plan.max_read_files` 以内であることを検査し、結果を `plan-check.json` に書きます。
章は番号（`## 2.` 入口、`## 3.` 読むべきコード）で見つけるので、プランのテンプレートを変えるときも番号は保ってください。
人の承認用の表 `npx spec-gen review plans --sheet` も、`## 1.`（スコープ）・`## 6.`（論点・リスク）・`## 8.`（人への確認事項）を番号で抜き出し、
plan-review.md の指摘表から重大度が critical / major の行の「指摘」列を添えます。

## features/F-xxx-slug/evidence-bundle.md（根拠の抜粋。生成物）

`npx spec-gen check <ID> --bundle` が、仕様書（設計書・ページも同じ）の【確定】【推定】の主張ごとに、引用先の抜粋を行番号付きで書きます。
sg-reviewer-evidence はこれを読み、抜粋が途中で切れているときや前後のコードが要るときだけ元のファイルを開きます。

| 引用 | 抜粋 |
|---|---|
| `ev:code:path#L10-L20` | その行範囲（60 行を超える分は切り、残りの範囲を示す）。行範囲が無ければファイル全体を引用したと注記 |
| `ev:src:SRC-xxx#anchor` | ダイジェストのアンカーの見出しから次の見出しまで（最大 15 行） |
| `ev:decision:DEC-xxx` | decisions.md のその決定（最大 15 行） |
| `ev:run:...` | 抜粋しない |

frontmatter の `spec_sha` は生成したときの spec.md のハッシュです。spec.md が変わったら作り直します（パイプラインの Step 2 が毎回作り直す）。
`.gitignore` に入れます（install が追記）。

## features/F-xxx-slug/spec.md（機能仕様書）

テンプレート（`feature-spec@2`）の **章マーカー** を残したまま書きます。読み手は業務を知っていてコードを知らない人が先、開発者が後です。
「1. 概要」に骨子での位置づけ（大項目 > 中項目。plan.md から写す）を書き、「3. 処理の流れ（図解）」の図で全体をつかめるようにします。

```markdown
<!-- sg:section id="rules" required claims -->
## 6. 処理・業務ルール

1. 【確定】 出荷済みの注文は取り消せない `ev:code:src/orders/cancel.py#L9-L10`
2. 【推定】 取消時に在庫が戻る（名前からの推定） `ev:code:src/stock/restore.py#L3`
3. 【不明】 取消後の返金の扱い DW-004
```

マーカーの属性:

| 属性 | 意味 | check が見ること |
|---|---|---|
| `id="..."` | 章の ID（英小文字・ハイフン） | テンプレートの required 章がすべてある |
| `required` | 空にしてはいけない | 見出し・表ヘッダ・（例文）以外の内容がある |
| `claims` | 主張の章 | 箇条書きの先頭レベルと表の各行に確度ラベル、【確定】にはコード根拠、【不明】には DW |
| `diagram` | 図の章 | Mermaid の図（` ```mermaid `）が 1 つ以上ある。`required` と併せれば常に、そうでなければ「該当なし（理由）」以外の内容があるとき |

表の各行は、見出し行と同じセル数にします（書くことがなければ空のセルを残す。セルの中の縦棒は `\|`）。`check` は詳細設計書・ページ・概要書でもこれを検査します。

既定のテンプレートで図が必要な章:

| 文書 | 必須の図 | 内容があれば図 |
|---|---|---|
| 機能仕様書（feature-spec） | 3. 処理の流れ | 8. 状態の変化、10. 画面・操作の流れ |
| 詳細設計書（module-design） | 6. 主要な処理フロー | — |
| 大項目の概要書（area-overview） | 2. 機能の構成、3. 業務の流れ | 5. 共有するデータと状態 |
| システム全体の概要（system-overview） | 2. 全体構成、3. 利用者と主な業務の流れ | 5. 外部システムとの関係 |

図は主張ではありません（確度ラベルは付けない）。図に描いた手順・状態は、同じ文書のどこかに確度ラベル付きの主張として書きます。

## 根拠参照（evidence refs）

| 記法 | 意味 | check の検証 |
|---|---|---|
| `` `ev:code:src/a.py#L10-L20` `` | コード（登録されたコードルートからの相対パス） | ファイルが存在し、行範囲がファイル内 |
| `` `ev:code:SRC-004/src/a.py#L10` `` | コードルートを明示 | 同上 |
| `` `ev:src:SRC-002#cancel` `` | 資料（ダイジェストのアンカー） | ソース ID が存在（アンカーはダイジェストにあるか警告） |
| `` `ev:decision:DEC-003` `` | 人の決定 | decisions.md に存在 |
| `` `ev:run:trace-123` `` | 実行時の観測（ログ・トレース・テスト） | 記法のみ |
| `` `ev:run:shot:initial.png` `` | ページ仕様書の画面キャプチャ（そのページの `shots/` のファイル） | ファイルが存在（`check P-xxx` のみ） |
| `DW-004` | 未解決事項 | deferred.yaml に存在 |

`site.code_base_url` を設定すると、サイト上では `ev:code:` が GitHub などのコード行へのリンクになります。

## survey/pages.yaml（ページ一覧 — 画面・外部インターフェースの単位）

`sg-page-mapper` が作り、人が承認する（`survey.pages_approved`）。形式の見本は `npx spec-gen template path pages.yaml`。
**ページ（P-xxx）は機能（F-xxx）の 1 つ上の単位** です。画面のある製品では主要な画面 1 つ、画面の無い製品では外部 API / コマンドのまとまり 1 つ。
仕様書のサイトでは、ページが入口になり、そこから機能仕様へたどります。

```mermaid
flowchart LR
    P["ページ P-001<br/>画面イメージ・構成要素・遷移"] --> F1["機能 F-001"]
    P --> F2["機能 F-002"]
    A["ページ P-002（api / command）<br/>外部インターフェース仕様"] --> F3["機能 F-003"]
```

| キー | 意味 |
|---|---|
| `surface` | `screen`（画面）/ `api` / `command`。画面の無い製品は api / command のページを入口にする |
| `route` | 画面の URL パス、API のベースパス、コマンド名 |
| `features` | このページから使う機能（features.yaml の ID）。**すべての機能がどこかのページに載る** |
| `units` / `evidence` | ページが受け持つコード単位（U-xxxx）と根拠。機能の根拠でも網羅される。入口ユニットはどこかのページに属す（scope.yaml で理由付きの対象外も可） |
| `capture` | 撮影手順（`name` / `url` / `actions`（click・fill・select・press・goto・wait・wait_for）/ `wait_for` / `full_page`）。省略時は `route` を開いて 1 枚 |
| `doc_images` | 入力資料にあるこの画面のイメージ（workspace からの相対パス）。実画面と突き合わせる |
| `external_spec` | api / command のみ。`SRC-xxx` = その資料が基、`code` = コードから導いた外部仕様案（承認時に人が確認） |

- 外部仕様（OpenAPI・API 設計書・コマンド仕様）があればそれを基にし、無ければコードから確認した内容を `page.md` の「外部インターフェース仕様」に書いて、承認のときに人へ示します
- `npx spec-gen page check` が検査します: ID・参照の実在、全機能がページに載っているか、全入口ユニットがページに属すか、画面ページにキャプチャがあるか（`capture.require_screenshots`）

## pages/P-xxx-slug/（ページ仕様書）

```
pages/P-001-order-list/
├── page.md          # ページ仕様書（テンプレート page-spec。`check P-001` で検査）
├── shots/           # 画面キャプチャ（page capture が作る。人が置いた画像も可）
├── shots.json       # 撮影の記録（URL・viewport・日時・ハッシュ）
├── compare.json     # 資料の画像と実画面の対応（page compare。類似度は粗い目安）
└── compare.md       # sg-page-reviewer の差分レポート
```

- `page.md` の必須章は表面（surface）で決まります: 画面は「画面イメージ」「画面の構成要素」「操作と画面遷移」、api / command は「外部インターフェース仕様」、共通で「概要」「このページから使う機能」
- 構成要素などの主張は機能仕様書と同じ確度ラベル・根拠で検査されます。画像でしか確認できないものは `` `ev:run:shot:<file>` `` を根拠にできます
- `![説明](shots/initial.png)` の画像と `ev:run:shot:` は、ファイルの実在を検査します

## survey/deferred.yaml（未解決事項）

```yaml
items:
  - id: DW-004
    type: conflict          # question | gap | conflict | todo | structure（骨子の大項目・中項目が合わない）
    title: 取消可能時間: マニュアル 48h / コード 24h
    status: open            # open | resolved
    features: [F-012]
    source: ev:src:SRC-002#cancel
    raised_by: sg-spec-writer
    raised_at: …
    resolution: コードの 24h が正。マニュアルを改訂する   # resolve 時
    decision: DEC-003
```

## features/F-xxx/reviews/<reviewer>-it<N>.md（レビュー）

```yaml
---
feature: F-012
reviewer: evidence          # evidence | completeness | consistency
iteration: 2
verdict: fail               # critical か major が 1 件以上なら fail
findings: { critical: 0, major: 1, minor: 3 }
---
```

`npx spec-gen review summary F-012` が最新 iteration を集計し `approved | changes-requested | incomplete | stale` を返します
（`stale` = レビュー開始後に spec.md が書き換わった。そのレビューでは done にできない）。
新しいサイクル（iteration が 0 に戻る遷移）に入ると、前のサイクルのレビューファイルは `reviews/cycle-<k>/` に移され、集計には使われません。

## outputs/templates/root-structure.yaml（サイトの章立て）

```yaml
title: "Foo 機能仕様書"
sections:
  - label: 製品概要
    pages:
      - { slug: overview/product, title: 製品概要, from: sources/product-brief.md }
  - label: 機能仕様
    generate: features      # done の spec.md を展開（--include-drafts でドラフトも）
    group_by: outline       # 大項目 → 中項目 → 機能。大項目ごとに概要書のページ（未作成なら構成図と一覧）。骨子が無ければ category
  - label: 付録
    pages:
      - { slug: appendix/deferred, title: 未解決事項, generate: deferred }
```

`site sync` はこのファイルから Starlight のページと `docs-site/sg-site.json`（タイトル・base・サイドバー、テーマの `fonts` / `diagrams`）を生成します。
生成したページは `.sg-generated.json` に記録し、次回の sync ではそれだけを置き換えます（手で追加したページは残ります）。
`docs-site/.sg-files.json` は、サイト内の spec-gen のファイル（`astro.config.mjs`・`package.json`・テーマなど）を spec-gen が最後に書いたときのハッシュの記録です。`site update` はこれで利用者の変更と spec-gen の変更を見分けます。

## sessions/loop.jsonl（無人実行の記録）

`spec-gen loop` が 1 回のセッションごとに 1 行追記します。

```json
{"at":"…","run":3,"prompt":"/sg-run 3 --headless","exit":0,"seconds":1260,"cost_usd":1.84,"session_id":"…","changes":["F-012 reviewing#1→done#1"],"result":"…"}
```

`changes` は機能ごとの「状態#iteration」の変化です。空なら loop はそこで止まります。失敗した回は `stderr` の末尾も残ります。

## .spec-gen/manifest.json（インストールしたファイルの記録）

`npx spec-gen install` が書きます。人もエージェントも編集しません。

```json
{ "version": "0.8.1", "installed": "…", "files": { ".claude/skills/sg-plan/SKILL.md": "<sha256>", ".spec-gen/pipeline.md": "<sha256>" } }
```

再インストール時は、ファイルごとに「インストールしたときのハッシュ」「いまのハッシュ」「新しい版のハッシュ」を比べます。

| 状況 | 動作 |
|---|---|
| 変更していない | 新しい版で上書き |
| あなたが変更した | 上書きせず、新しい版を `<file>.sg-new` として置く |
| 新しい版に無い（統合されたスキルなど）・変更していない | 削除（空になったフォルダも） |
| 新しい版に無い・あなたが変更した | 残して、削除してよいかを毎回報告 |
