# spec-gen — development rules (this repository)

This repository is the **framework itself** (an npm package). It is installed into spec repositories with
`npx spec-gen install`. Read `docs/en/architecture.md` and `docs/en/developing.md` first.

## Rules

- Deterministic logic (state transitions, IDs, validation, aggregation, site generation) belongs in the CLI (`src/`).
  Skills/agents (`assets/claude/`) describe *when / who / what* and call the CLI.
- Every command that read-modify-writes a shared workspace file must use `withLock` and be safe for parallel agents.
- Keep the input-agnostic promise: no language- or framework-specific logic in the CLI except data tables
  (e.g. extension → language in `src/commands/code.js`).
- Changing the spec format means updating together: `assets/framework/templates/feature-spec.md` and its English version under `assets/locales/en/`,
  `src/commands/check.js`, `assets/framework/rules/evidence.md`, `docs/{en,ja}/file-formats.md`, and tests.
- Text for users exists in Japanese and English: templates in `assets/` + `assets/locales/en/`, terms quoted in skills / agents / rules in
  `assets/locales/en/terms.yaml`, CLI text through `tr()` / `say()` (`src/lib/locale.js`). `npm run lint:assets` checks them.
- Skills stay under 500 lines; move long procedures to supporting files next to SKILL.md.
- Docs are in English (`README.md`, `docs/en/`, primary) and Japanese (`README.ja.md`, `docs/ja/`), with Mermaid diagrams; update both languages together; code and code comments in English.

## Branches

- `main` is the released version (GitHub default branch; `npm install github:mike-sugimoto/spec-gen` installs it). Never commit to it directly.
- Work on `develop` (or a topic branch merged into `develop`). Releases fast-forward `main` to `develop` and tag `v<version>`;
  see "Branches and releases" in `docs/en/developing.md`.

## Commands

```bash
npm test                 # node:test, includes an install → site sync e2e and a parallel-lock test
npm run lint:assets      # frontmatter / reference consistency of skills and agents
node bin/spec-gen.js install --dir /tmp/try --yes
```
