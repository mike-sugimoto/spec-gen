# .spec-gen/ (installed by spec-gen {{VERSION}})

Framework files. **Overwritten on `npx spec-gen install` (update)** — files you changed are kept and the
new version is written next to them as `*.sg-new`.

- `config.yaml` — install answers (project name, languages, paths, build settings)
- `custom/config.yaml` — your overrides (never touched by the installer)
- `custom/templates/` — your organization's templates (override `templates/`)
- `pipeline.md` — the build pipeline shared by /sg-run and /sg-plan (design stage)
- `templates/` — default templates
- `rules/` — rules every agent reads (evidence, writing, context, HIL)
- `manifest.json` — hashes of installed files

Template resolution order: `{{WS}}/outputs/templates/` → `.spec-gen/custom/templates/` → `.spec-gen/templates/`.
