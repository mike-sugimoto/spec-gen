---
name: sg-publish
description: spec-gen の仕様書を Astro + Starlight のサイトに同期し、ビルドを確認して GitHub Pages へ公開する手順を案内する。
disable-model-invocation: true
argument-hint: "[--include-drafts]"
allowed-tools: Bash(npx spec-gen *) Read
---

# /sg-publish — publish to the site (HIL gate G5)

Talk to the user in {{COMM_LANG}}.

## Current state

!`npx spec-gen status --brief`

## Steps

1. Confirm the scope: done specs only (default) or drafts too (`--include-drafts` in `$ARGUMENTS`). If pages are not
   approved yet (`also` / `next` points to `/sg-plan survey pages…`), say the page list is incomplete; publishing may go ahead.
   Open DW items do not block publishing; tell the user they appear in the appendix 「未解決事項」.
   With an outline, `npx spec-gen outline status`: a 大項目 without a current overview is published with a generated
   page (its structure diagram and feature list); offer `/sg-run --overview` first.
2. Check all specs: `npx spec-gen check --all`. List features with errors and ask whether to exclude or fix them.
   Then `npx spec-gen design export` (machine-readable designs; `site sync` also publishes them as JSON).
3. Sync: `npx spec-gen site update` (brings `astro.config.mjs`, `package.json` and themes to this spec-gen version; tell the user about any `*.sg-new` it reports), then `npx spec-gen site sync [--include-drafts]`
4. Ask the user to build (or run it with their permission): `cd {{SITE}} && npm install && npm run build`
   (local preview: `npm run dev`). On `Node.js vX is not supported by Astro`, show the required version from
   `npx spec-gen doctor` and have the user upgrade Node. On Markdown errors (unclosed tables, Mermaid syntax), fix the spec.md and sync again.
5. Publish: committing and pushing to main lets `.github/workflows/deploy-docs.yml` deploy to GitHub Pages
   (first time: GitHub Settings → Pages → Source = "GitHub Actions"). **Commit and push only when the user asks.**
6. Theme: `site.theme` in `.spec-gen/custom/config.yaml` (notes (default) / modern / default (Starlight standard) / corporate / print / `{{SITE}}/themes/<name>.css`) → `site sync` again.
7. `npx spec-gen log "sg-publish: pages=N, drafts=yes/no" --session sg-publish`
8. Next cycle: tell the user the command from `npx spec-gen next`: `/clear` → `/sg-plan` if code / documents changed (drift) or the catalog changed, else `/sg-run` (it plans and builds unplanned or newly added features).
