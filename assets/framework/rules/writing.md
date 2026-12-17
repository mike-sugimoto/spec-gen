# Writing rules for generated specs

- Language: write every generated file in **{{DOC_LANG}}** — specs, designs, digests, plans, reviews, DW / DEC titles
  and log lines — even though these instructions are in English. Talk to the user in **{{COMM_LANG}}**.
  Keep template headings, section names quoted in 「」 and the confidence labels exactly as they are.
- Audience depends on the document:
  - **Functional specs, 大項目 / system overviews** — people who know the business but not the code (PM, QA, support,
    new members) first, developers second. Lead with the purpose and a picture; plain words; define a term before using it.
    Describe **behavior** (what happens, under which condition, with which result), not code structure.
    Class / function names appear only as evidence or in the data / integration sections.
  - **Module designs** — developers and AI agents. Precise names, fixed table columns, one item per row, IDs
    (U-, M-, F-, A-xx-yy) in their own column, so `spec-gen design export` can read the tables as data.
  Either way, prefer concrete conditions, values and names over general descriptions.
- Top-down: every document says first where it sits (位置づけ: 大項目 > 中項目, or the 中項目 a module serves), then the
  whole in one picture, then the details. A reader who stops after the first picture should know what the thing is for.
- One claim per bullet / table row. Keep each claim checkable.
- Use the project's terms from `{{WS}}/glossary.md`; add new terms there via the integrator, not ad hoc.
- Diagrams: Mermaid (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`). Sections marked `diagram` in the
  template must have one (`spec-gen check` fails otherwise); add more wherever a flow, state machine, or data relation is
  easier to see than to read. A diagram never says more than the labeled claims of the document. Keep each diagram small enough to read on a web page:
  at most ~12 nodes, prefer top-down (`flowchart TB`) over a long `LR` chain, short node labels (line-break with `<br/>`),
  and split a big picture into several diagrams instead of one wide one.
- Units of measure: when you count things, name the unit — "source files", "units (screens/routes/jobs/tables)", "modules", "features" —
  and never write a bare "N items". Give sizes as estimated tokens (約 12k) when you justify splitting work.
- Never invent screens, messages, limits, or error codes. If unknown → 【不明】 + DW.
- Keep all `<!-- sg:section ... -->` markers from the template, in order.
