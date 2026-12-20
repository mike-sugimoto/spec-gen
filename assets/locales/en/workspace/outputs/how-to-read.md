# How to read this specification

- The feature specs are ordered **area → group → feature**. Read "System overview" and the page of each area first (their diagrams give
  the big picture), then go to the features you need. Each feature page starts with its position in the skeleton (area > group).
- In a feature spec, look at "Processing flow" for the whole, then at "Processing and business rules" for conditions and results. Each step of the diagram corresponds to a numbered rule.

- **[Confirmed]** Verified in the code (or in runtime output). The file and lines are given as evidence.
- **[Inferred]** Inferred from names, documents or context. It may be wrong.
- **[Unknown]** Cannot be decided from the code. Tracked by its DW number in the appendix "Open items".
- The section "Differences between documents and code" shows where the existing documents and the implementation disagree. Check it when you fix incidents or change the system.
