import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import {
  ASSETS,
  DEFAULT_CONFIG,
  INSTALL_DIR,
  PKG_ROOT,
  deepMerge,
  defaultState,
} from '../lib/project.js';
import {
  ensureDir,
  exists,
  listFiles,
  readJson,
  readText,
  readYaml,
  sha256Text,
  writeJson,
  writeText,
  writeYaml,
} from '../lib/fsutil.js';
import { loadProject, loadRegistry, SgError } from '../lib/project.js';
import { LABELS, localeOf, localizedFiles, skillDescriber, termTranslator } from '../lib/locale.js';
import { sourcePath } from './source.js';
import { applySourceRules, baseRules, ruleForSource, setBashGuard, updateAllowRules } from '../lib/settings.js';
import { doctor } from './doctor.js';
import { refreshSite, reportSiteRefresh } from './site.js';

const BLOCK_START = '<!-- spec-gen:start -->';
const BLOCK_END = '<!-- spec-gen:end -->';

export async function run(_cmd, { flags }) {
  const root = path.resolve(flags.dir ?? process.cwd());
  ensureDir(root);
  const installDir = path.join(root, INSTALL_DIR);
  const pkg = readJson(path.join(PKG_ROOT, 'package.json'));
  const prevConfig = readYaml(path.join(installDir, 'config.yaml'), {});
  const isUpdate = Object.keys(prevConfig).length > 0;
  // config.yaml is installer-owned: keep only what the install interview chose, so a new version's defaults reach
  // existing workspaces (an older version wrote every default there). Overrides live in .spec-gen/custom/config.yaml.
  let config = deepMerge(DEFAULT_CONFIG, interviewAnswers(prevConfig));
  config.version = pkg.version;

  if (!flags.yes && process.stdin.isTTY) {
    config = await interview(config, isUpdate);
  } else {
    if (flags.name) config.project.name = flags.name;
    if (flags.permissions) config.permissions.level = flags.permissions;
    if (flags.lang) config.communication_language = config.document_language = flags.lang;
  }

  if (!['standard', 'minimal'].includes(config.permissions.level)) {
    throw new SgError(`--permissions must be standard|minimal (got ${config.permissions.level})`);
  }
  // custom/config.yaml wins at run time, so the installed text must follow it too
  const custom = readYaml(path.join(installDir, 'custom', 'config.yaml'), {}) ?? {};
  const docLang = custom.document_language ?? config.document_language;
  const talkLang = custom.communication_language ?? config.communication_language;
  const locale = localeOf(docLang);
  config.labels = { ...LABELS[locale] };
  const translate = termTranslator(ASSETS, locale);
  const describe = skillDescriber(ASSETS, localeOf(talkLang));
  const vars = {
    WS: config.paths.workspace,
    SITE: config.paths.site,
    DOC_LANG: docLang,
    COMM_LANG: talkLang,
    PROJECT: config.project.name,
    VERSION: pkg.version,
  };

  const manifestPath = path.join(installDir, 'manifest.json');
  const oldManifest = readJson(manifestPath, { files: {} });
  const newManifest = { version: pkg.version, installed: new Date().toISOString(), files: {} };
  const report = { written: [], kept: [], conflicts: [], removed: [], orphans: [] };

  const managed = [
    ['claude/skills', '.claude/skills'],
    ['claude/agents', '.claude/agents'],
    ['framework', INSTALL_DIR],
  ];
  for (const [src, dst] of managed) {
    for (const { rel, file, localized } of localizedFiles(ASSETS, src, locale)) {
      const toRel = `${dst}/${rel}`;
      const to = path.join(root, toRel);
      // files with their own English version are ready as they are; instructions are one English text with Japanese terms
      let text = readText(file);
      if (!localized) text = translate(text);
      if (src === 'claude/skills' && rel.endsWith('/SKILL.md')) text = describe(path.dirname(rel), text);
      const content = render(text, vars);
      const newHash = sha256Text(content);
      newManifest.files[toRel] = newHash;
      if (exists(to)) {
        const current = sha256Text(readText(to));
        const installedHash = oldManifest.files[toRel];
        if (current === newHash) continue;
        if (installedHash && current !== installedHash) {
          // user modified an installed file: never clobber it
          writeText(`${to}.sg-new`, content);
          newManifest.files[toRel] = installedHash;
          report.conflicts.push(toRel);
          continue;
        }
      }
      writeText(to, content);
      report.written.push(toRel);
    }
  }

  // files this version no longer ships (e.g. a merged skill): remove them unless the user changed them
  for (const [toRel, installedHash] of Object.entries(oldManifest.files)) {
    if (toRel in newManifest.files) continue;
    const to = path.join(root, toRel);
    if (!exists(to)) continue;
    if (sha256Text(readText(to)) !== installedHash) {
      report.orphans.push(toRel);
      newManifest.files[toRel] = installedHash; // keep reporting it until the user deletes it
      continue;
    }
    fs.rmSync(to);
    report.removed.push(toRel);
    for (let dir = path.dirname(to); dir !== root && fs.readdirSync(dir).length === 0; dir = path.dirname(dir)) fs.rmdirSync(dir);
  }

  // workspace skeleton: create only what is missing, never overwrite user data
  const ws = path.join(root, config.paths.workspace);
  for (const { rel, file } of localizedFiles(ASSETS, 'workspace', locale)) {
    const to = path.join(ws, rel);
    if (exists(to)) {
      report.kept.push(`${config.paths.workspace}/${rel}`);
      continue;
    }
    writeText(to, render(readText(file), vars));
    report.written.push(`${config.paths.workspace}/${rel}`);
  }
  const statePath = path.join(ws, 'state.yaml');
  if (!exists(statePath)) {
    writeYaml(statePath, defaultState(), '# spec-gen session state — updated via `spec-gen state set`');
  }
  ensureDir(path.join(installDir, 'custom', 'templates'));

  writeYaml(
    path.join(installDir, 'config.yaml'),
    config,
    '# spec-gen configuration (installer-owned). Put overrides in .spec-gen/custom/config.yaml',
  );
  writeJson(manifestPath, newManifest);
  upsertClaudeMd(root, render(translate(readText(path.join(ASSETS, 'claude-md-block.md'))), vars));
  const perms = await mergeSettings(root, config);
  appendGitignore(root, config);

  console.log(`spec-gen ${pkg.version} ${isUpdate ? 'updated' : 'installed'} in ${root}`);
  console.log(`  written: ${report.written.length} files, kept: ${report.kept.length} workspace files`);
  if (report.conflicts.length) {
    console.log('  modified by you (new version saved as *.sg-new, please merge):');
    for (const c of report.conflicts) console.log(`    - ${c}`);
  }
  if (report.removed.length) console.log(`  removed (no longer part of spec-gen): ${report.removed.join(', ')}`);
  if (report.orphans.length) {
    console.log('  no longer part of spec-gen but modified by you (kept, delete when done):');
    for (const o of report.orphans) console.log(`    - ${o}`);
  }
  if (perms.added.length) console.log(`  permissions added: ${perms.added.join(', ')}`);
  // a docs site made with `site init` gets this version's astro.config.mjs, package.json and themes
  if (isUpdate) {
    const p = loadProject(root);
    reportSiteRefresh(p, refreshSite(p));
  }

  // environment check (same as `spec-gen doctor`): local dependency, Node for CLI and site, tools, sources
  console.log('\nEnvironment check (npx spec-gen doctor):');
  const problems = doctor(root);
  if (problems) {
    console.log(`\n${problems} problem(s) above (✖). Fix them, then re-run \`npx spec-gen doctor\`.`);
  }
  console.log(`
Next:
  1. Start Claude Code in this directory:   claude
  2. Run the first session:                 /sg-init
  (Anytime: /sg-help shows where you are and what to do next.)`);
  return 0;
}

function render(text, vars) {
  return text.replace(/\{\{(WS|SITE|DOC_LANG|COMM_LANG|PROJECT|VERSION)\}\}/g, (_, k) => vars[k]);
}

/** The values the install interview sets (and paths / permissions given as flags), taken from a previous config.yaml. */
export function interviewAnswers(prev) {
  const out = {};
  const keep = (keys) => {
    let v = prev;
    for (const k of keys) v = v?.[k];
    if (v === undefined) return;
    let o = out;
    for (const k of keys.slice(0, -1)) o = o[k] ??= {};
    o[keys.at(-1)] = v;
  };
  for (const k of [['project', 'name'], ['communication_language'], ['document_language'], ['paths', 'workspace'], ['paths', 'site'], ['permissions', 'level'], ['build', 'parallel']]) keep(k);
  return out;
}

async function interview(config, isUpdate) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (q, def) => {
    const a = (await rl.question(`${q} [${def}]: `)).trim();
    return a || def;
  };
  console.log(isUpdate ? 'spec-gen: updating existing installation' : 'spec-gen: new installation');
  config.project.name = await ask('Product / project name', config.project.name);
  config.communication_language = await ask('Language for conversation', config.communication_language);
  config.document_language = await ask('Language for generated specs', config.document_language);
  config.paths.workspace = await ask('Workspace folder', config.paths.workspace);
  config.paths.site = await ask('Docs site folder (Astro + Starlight)', config.paths.site);
  config.permissions.level = await ask('Permissions: standard (also allow read-only shell like ls/grep/find) | minimal', config.permissions.level);
  config.build.parallel = Number(await ask('Parallel subagents for build', String(config.build.parallel)));
  rl.close();
  return config;
}

function upsertClaudeMd(root, block) {
  const file = path.join(root, 'CLAUDE.md');
  const wrapped = `${BLOCK_START}\n${block.trim()}\n${BLOCK_END}`;
  let text = readText(file, '');
  if (text.includes(BLOCK_START) && text.includes(BLOCK_END)) {
    text = text.replace(new RegExp(`${BLOCK_START}[\\s\\S]*?${BLOCK_END}`), wrapped);
  } else {
    text = `${text.trimEnd()}${text ? '\n\n' : ''}${wrapped}\n`;
  }
  writeText(file, text);
}

async function mergeSettings(root, config) {
  const lockDir = path.join(root, config.paths.workspace, '.locks');
  const shared = await updateAllowRules(root, lockDir, { add: baseRules(config) });
  // re-apply per-source rules (sources registered before this version, or on a new machine)
  const p = loadProject(root);
  const guard = await setBashGuard(root, lockDir, config.permissions.bash_guard !== false);
  const rules = loadRegistry(p).sources.map((s) => ruleForSource(root, sourcePath(p, s) ?? s.location, s.kind));
  const added = [...shared.added, ...(await applySourceRules(root, lockDir, rules))];
  if (guard.changed) added.push('PreToolUse hook (spec-gen hook bash)');
  return { added };
}

function appendGitignore(root, config) {
  const file = path.join(root, '.gitignore');
  const lines = [
    `${config.paths.workspace}/.locks/`,
    '*.sg-new',
    '.claude/settings.local.json',
    `${INSTALL_DIR}/custom/auth*.json`, // Playwright login sessions for page capture
    `${config.paths.workspace}/sources/locations.local.yaml`,
    `${config.paths.workspace}/**/evidence-bundle.md`, // regenerated by `check --bundle` for each review
    `${config.paths.site}/node_modules/`,
    `${config.paths.site}/dist/`,
    `${config.paths.site}/.astro/`,
  ];
  const text = readText(file, '');
  const missing = lines.filter((l) => !text.split('\n').includes(l));
  if (missing.length) {
    writeText(file, `${text.trimEnd()}${text ? '\n\n' : ''}# spec-gen\n${missing.join('\n')}\n`);
  }
}

