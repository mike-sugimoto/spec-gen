# Writing rules for generated specs

- Language: write every generated file in **{{DOC_LANG}}** — specs, designs, digests, plans, reviews, DW / DEC titles
  and log lines — even though these instructions are in English. Talk to the user in **{{COMM_LANG}}**.
  Keep template headings, section names quoted in 「」 and the confidence labels exactly as they are.
- Audience: a developer who must fix or extend this product next week. Prefer concrete conditions, values,
  and names over general descriptions.
- Describe **behavior** (what happens, under which condition, with which result), not code structure,
  in functional specs. Class/function names appear only as evidence or in the data/integration sections.
- One claim per bullet / table row. Keep each claim checkable.
- Use the project's terms from `{{WS}}/glossary.md`; add new terms there via the integrator, not ad hoc.
- Diagrams: Mermaid (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`) when a flow, state
  machine, or data relation is easier to see than to read. Keep each diagram small enough to read on a web page:
  at most ~12 nodes, prefer top-down (`flowchart TB`) over a long `LR` chain, short node labels (line-break with `<br/>`),
  and split a big picture into several diagrams instead of one wide one.
- Units of measure: when you count things, name the unit — "source files", "units (screens/routes/jobs/tables)", "modules", "features" —
  and never write a bare "N items". Give sizes as estimated tokens (約 12k) when you justify splitting work.
- Never invent screens, messages, limits, or error codes. If unknown → 【不明】 + DW.
- Keep all `<!-- sg:section ... -->` markers from the template, in order.
