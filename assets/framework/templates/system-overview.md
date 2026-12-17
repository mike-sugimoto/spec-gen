---
title: "システム全体の概要"
template: system-overview@1
---

# システム全体の概要

<!--
spec-gen system overview template (ルートの概要書, default). Written by sg-overview-writer AFTER every 大項目 overview is
current, from the packet (`spec-gen outline packet root`): the area overviews and the product brief, never the code.
- Readers: anyone opening the specification for the first time. Plain words, pictures first.
- Keep every `<!-- sg:section ... -->` marker. `required` sections must not be empty. `diagram` sections need a Mermaid diagram.
- Mention every 大項目 (A-xx) by its ID; `spec-gen outline check root` lists the missing ones.
- Replace this template: put your own system-overview.md in {{WS}}/outputs/templates/ (same markers).
-->

<!-- sg:section id="purpose" required -->
## 1. このシステムの目的

（何のためのシステムで、誰が使うかを 3〜5 文で。製品概要と矛盾しないこと）

<!-- sg:section id="map" required diagram -->
## 2. 全体構成（大項目の地図）

（パケットの全体構成図を載せ、大項目の並びの意味を 1〜2 文で）

<!-- sg:section id="flow" required diagram -->
## 3. 利用者と主な業務の流れ

（主な利用者ごとに、どの大項目をどの順に使うかを flowchart か sequenceDiagram で。ノードに A-xx を書く）

<!-- sg:section id="areas" required -->
## 4. 大項目ごとの概要

（大項目ごとに `### A-xx 名前` と 2〜3 文。詳しくは各大項目の概要書へ）

<!-- sg:section id="context" diagram -->
## 5. 外部システムとの関係

（連携する外部システムと、どの大項目が使うか。flowchart で。なければ「該当なし（理由）」）

<!-- sg:section id="open-items" required -->
## 6. 全体にかかわる未解決事項

（複数の大項目にまたがる DW、骨子の見直し候補。なければ「なし」）
