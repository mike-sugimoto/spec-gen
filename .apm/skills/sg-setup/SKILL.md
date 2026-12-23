---
name: sg-setup
description: spec-gen をこのリポジトリに導入・更新する（CLI をローカル依存として入れ、/sg-* スキル・エージェント・テンプレートを展開する）。
disable-model-invocation: true
allowed-tools: Read Bash(node --version) Bash(npx spec-gen *)
---

# /sg-setup — install or update spec-gen in this repository

This skill is the entry point distributed through APM. The other `/sg-*` skills, the subagents and `.spec-gen/` are
deployed by the spec-gen CLI, because they are rendered with this project's settings. Never write or copy them by hand.

Talk to the user in the language they use. If a step fails, show the error and stop; do not work around it.

## 1. Check the directory

1. Run `node --version`. spec-gen needs Node.js 22 or later; if it is older or missing, say so and stop.
2. Read `.spec-gen/config.yaml`. If it exists this is an **update**, otherwise a **new installation**.
3. Read `node_modules/spec-gen/package.json` if it exists. If its `version` is newer than 0.9.0, do not downgrade:
   tell the user to run `apm update` to refresh this skill, skip step 3 and continue with the installed version.
4. New installation only: if this directory looks like the product's source code rather than a repository for the specs,
   say that a separate repository is recommended and ask whether to continue here.

## 2. Settings (new installation only)

Ask for these together, offering the defaults. An update keeps the previous answers.

| Setting | Flag | Default |
|---|---|---|
| Product / project name | `--name` | directory name |
| Language for conversation and specs | `--lang` | `日本語` |
| Permissions: `standard` also allows read-only shell (ls, grep, find …), `minimal` does not | `--permissions` | `standard` |

To choose different languages for conversation and specs, or other folder names, the user can run
`npx spec-gen install` in their own terminal after step 3 instead of step 4.

## 3. Install the CLI as a local dependency

```bash
npm install -D github:mike-sugimoto/spec-gen#v0.9.0
```

The local dependency is required. Never run `npx spec-gen` before this succeeds: npx would look the name up on the npm
registry, where spec-gen is not published, and could run an unrelated package.

## 4. Deploy

- New installation: `npx spec-gen install --yes --name "<name>" --lang "<language>" --permissions <level>`
- Update: `npx spec-gen install --yes`

It also updates `CLAUDE.md`, `.claude/settings.json` (permissions and a Bash guard hook) and `.gitignore`, and ends with
an environment check.

## 5. Report

Summarise briefly: the version, any `✖` from the environment check with its fix, and any `*.sg-new` files (the user changed
the original, so the new version was saved beside it to merge). Then tell the user to restart Claude Code in this directory,
so that the new skills, subagents and permissions are loaded, and to type `/sg-init` (new) or `/sg-help` (update).
