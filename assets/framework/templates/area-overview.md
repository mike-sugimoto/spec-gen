---
area: "{{area.id}}"
title: "{{area.title}}"
template: area-overview@1
---

# {{area.id}} {{area.title}}

<!--
spec-gen area overview template (大項目の概要書, default). Written by sg-overview-writer AFTER every feature of the area is
done, from the packet (`spec-gen outline packet {{area.id}}`), never from the code.
- Readers: people who know the business but not this system (PM, QA, support, new members). Plain words, pictures first.
- Keep every `<!-- sg:section ... -->` marker. `required` sections must not be empty. `diagram` sections need a Mermaid diagram.
- Mention every 中項目 (A-xx-yy) and every feature (F-xxx) of the area by its ID; `spec-gen outline check {{area.id}}` lists the missing ones.
- State only what the feature specs say; cite them by ID (F-xxx). Never add behavior that no spec states.
- Replace this template: put your own area-overview.md in {{WS}}/outputs/templates/ (same markers).
-->

<!-- sg:section id="purpose" required -->
## 1. この大項目の目的と範囲

（どの業務を・誰のために扱うかを 2〜4 文で。含まないもの（別の大項目）も 1 文で）

<!-- sg:section id="map" required diagram -->
## 2. 機能の構成

（パケットの構成図（大項目 → 中項目 → 機能）を載せ、1〜2 文で読み方を添える）

<!-- sg:section id="flow" required diagram -->
## 3. 業務の流れ

（代表的な業務シナリオで、中項目・機能がどの順に使われるかを flowchart か sequenceDiagram で。ノードに F-xxx を書く。
シナリオが複数なら図を分ける。1 図 12 ノード程度まで）

<!-- sg:section id="groups" required -->
## 4. 中項目ごとの説明

（中項目ごとに `### A-xx-yy 名前` の見出し、2〜3 文の説明、機能ごとに 1 行の一覧「F-xxx 名前 — 何ができるか」）

<!-- sg:section id="data" diagram -->
## 5. 共有するデータと状態

（この大項目の機能が共有するデータ・状態。erDiagram / stateDiagram-v2 で。なければ「該当なし（理由）」）

<!-- sg:section id="relations" -->
## 6. 他の大項目との関係

（依存する・される大項目と、その理由。なければ「該当なし」）

<!-- sg:section id="open-items" required -->
## 7. 未解決事項・資料との差分のまとめ

（この大項目の機能にある DW と、資料とコードの主な食い違い（docs-only / code-only の機能を含む）。なければ「なし」）
