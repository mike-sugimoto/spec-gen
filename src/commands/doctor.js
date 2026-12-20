import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { ASSETS, PKG_ROOT, findRoot, loadCatalog, loadProject, loadRegistry } from '../lib/project.js';
import { sourcePath } from './source.js';
import { exists, listFiles, readJson, readText, readYaml } from '../lib/fsutil.js';
import { installHint, localInstall, satisfiesMin, siteNodeRequirement } from '../lib/env.js';
import { parseFrontmatter } from '../lib/frontmatter.js';
import { validateCatalog } from './feature.js';
import { parseSections } from './check.js';
import { PATTERNS, UNIT_KINDS } from '../lib/inventory-patterns.js';
import { loadPlaywright } from './page.js';
import { localizedFiles, skillDescriber, termTranslator } from '../lib/locale.js';
import { COMMANDS } from '../cli.js';

export async function run(cmd) {
  if (cmd === 'self-check') return selfCheck();
  const problems = doctor();
  if (problems) console.log(`${problems} problem(s)`);
  return problems ? 1 : 0;
}

function which(bin, args = ['--version']) {
  try {
    return execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).split('\n')[0].trim();
  } catch {
    return null;
  }
}

/**
 * Environment check. Read-only, safe to run any time; `install` runs it at the end.
 * Returns the number of blocking problems (✖); `·` lines are informational.
 */
export function doctor(start) {
  let failed = 0;
  const cliRange = readJson(path.join(PKG_ROOT, 'package.json'), {}).engines?.node;
  if (!satisfiesMin(process.version, cliRange)) {
    console.log(`✖ ${'node (spec-gen CLI)'.padEnd(36)} ${process.version} — need ${cliRange}`);
    failed++;
  } else {
    console.log(`✔ ${'node (spec-gen CLI)'.padEnd(36)} ${process.version}`);
  }
  const rows = [
    ['git', which('git'), null],
    ['claude (Claude Code)', which('claude'), 'required to run /sg-* skills'],
    ['markitdown (docx/pptx/xlsx → md)', which('markitdown') ?? which('uvx', ['markitdown', '--version']), 'optional: `uv tool install markitdown` or `pip install markitdown[all]`'],
    ['pandoc (fallback converter)', which('pandoc'), 'optional'],
  ];
  for (const [name, v, hint] of rows) console.log(`${v ? '✔' : '·'} ${name.padEnd(36)} ${v ?? `not found — ${hint}`}`);
  if (!findRoot(start)) {
    console.log('· project: not installed here (run `npx spec-gen install`)');
    return failed;
  }
  const p = loadProject(start);
  console.log(`✔ project: ${p.root}`);

  // the docs site (Astro) usually needs a newer Node than the CLI
  const site = siteNodeRequirement(exists(p.site) ? p.site : null);
  if (site.range && !satisfiesMin(process.version, site.range)) {
    console.log(`✖ node for docs site: ${process.version} — ${site.from} needs ${site.range} (\`npm run build\` will fail)`);
    failed++;
  } else if (site.range) {
    console.log(`✔ node for docs site: ${site.range} (${site.from})`);
  }

  const local = localInstall(p.root);
  const installed = readJson(path.join(p.installDir, 'manifest.json'), {}).version;
  if (!local.installed) {
    console.log(`✖ spec-gen is not a local dependency — skills call \`npx spec-gen\`. Install:\n    ${installHint().join('\n    ')}`);
    failed++;
  } else if (installed && local.version !== installed) {
    console.log(`· spec-gen local ${local.version}, installed assets ${installed} — run \`npx spec-gen install\` to update`);
  } else {
    console.log(`✔ spec-gen local dependency ${local.version}`);
  }

  // sources registered by a teammate may live elsewhere on this machine
  for (const s of loadRegistry(p).sources) {
    const where = sourcePath(p, s);
    if (where && !exists(where)) {
      console.log(`✖ source ${s.id} (${s.title}) not found: ${where}\n    run \`npx spec-gen source locate ${s.id} <path-on-this-machine>\``);
      failed++;
    }
  }

  const pw = loadPlaywright(p.root);
  console.log(`${pw?.chromium ? '✔' : '·'} ${'playwright (screen captures)'.padEnd(36)} ${pw?.chromium ? 'available' : 'not found — optional: npm i -D playwright && npx playwright install chromium (for `spec-gen page capture`)'}`);

  const errs = validateCatalog(loadCatalog(p));
  console.log(errs.length ? `✖ catalog: ${errs.length} problem(s)\n  - ${errs.join('\n  - ')}` : '✔ catalog: ok');
  return failed + (errs.length ? 1 : 0);
}

const APM_SKILL = '.apm/skills/sg-setup/SKILL.md';

/**
 * The APM package (apm.yml + the bootstrap skill) is copied verbatim by `apm install`: its versions must follow
 * package.json, and it cannot contain the {{...}} placeholders that only `spec-gen install` renders.
 */
export function apmProblems(root = PKG_ROOT) {
  const problems = [];
  const { version } = readJson(path.join(root, 'package.json'), {});
  const manifest = readYaml(path.join(root, 'apm.yml'), {});
  if (manifest.version !== version) problems.push(`apm.yml: version ${manifest.version} != package.json ${version}`);
  const text = readText(path.join(root, APM_SKILL), '');
  const { data } = parseFrontmatter(text);
  if (data?.name !== 'sg-setup' || !data.description) problems.push(`${APM_SKILL}: name/description missing`);
  if (String(data?.['disable-model-invocation']) !== 'true') problems.push(`${APM_SKILL}: needs disable-model-invocation: true`);
  const versions = [...text.matchAll(/\b\d+\.\d+\.\d+\b/g)].map((m) => m[0]);
  if (!text.includes(`#v${version}`) || versions.some((v) => v !== version)) {
    problems.push(`${APM_SKILL}: every version must be ${version} (package.json)`);
  }
  if (/\{\{[A-Z_]+\}\}/.test(text)) problems.push(`${APM_SKILL}: placeholders are not rendered by APM`);
  return problems;
}

const JAPANESE = /[\u3000-\u30ff\u4e00-\u9fff\uff01-\uffef]/;
const LOCALIZED_DIRS = ['claude/skills', 'claude/agents', 'framework', 'workspace', 'site'];

/**
 * Built-in languages besides Japanese (assets/locales/<locale>): nothing Japanese may be left in what `install` and
 * `site init` write, templates must have the same structure as their Japanese counterpart (the machine checks read it),
 * and section names the instructions quote must be headings of the localized templates.
 */
export function localeProblems(locale, assets = ASSETS) {
  const problems = [];
  const base = path.join(assets, 'locales', locale);
  const translate = termTranslator(assets, locale);
  const describe = skillDescriber(assets, locale);
  const known = new Set(LOCALIZED_DIRS.flatMap((dir) => listFiles(path.join(assets, dir)).map((f) => `${dir}/${f}`)));
  for (const f of listFiles(base)) {
    if (!['terms.yaml', 'skills.yaml'].includes(f) && !known.has(f)) problems.push(`locales/${locale}/${f}: no such file in assets/`);
  }
  const japanese = (name, text) => {
    const i = text.split('\n').findIndex((l) => JAPANESE.test(l));
    if (i >= 0) problems.push(`${locale}: Japanese left in ${name}:${i + 1} (add it to locales/${locale}/terms.yaml or a localized file)`);
  };
  for (const dir of LOCALIZED_DIRS) {
    for (const { rel, file, localized } of localizedFiles(assets, dir, locale)) {
      let text = readText(file);
      // instructions go through the term table; workspace and site files are copied as they are
      if (!localized && !['workspace', 'site'].includes(dir)) text = translate(text);
      if (dir === 'claude/skills' && rel.endsWith('/SKILL.md')) text = describe(path.dirname(rel), text);
      japanese(`${dir}/${rel}`, text);
      if (localized) problems.push(...structureProblems(`locales/${locale}/${dir}/${rel}`, readText(path.join(assets, dir, rel)), text));
    }
  }
  japanese('claude-md-block.md', translate(readText(path.join(assets, 'claude-md-block.md'))));

  const headings = listFiles(path.join(base, 'framework', 'templates'))
    .flatMap((f) => [...readText(path.join(base, 'framework', 'templates', f)).matchAll(/^#{1,3} (.+?)(?: \{#.*\})?$/gm)].map((m) => m[1]));
  for (const [ja, en] of Object.entries(readYaml(path.join(base, 'terms.yaml'), {}))) {
    const name = /^「\d+\. /.test(ja) && !ja.includes('」〜「') ? en.replace(/^"|"$/g, '') : null;
    if (name && !headings.some((h) => h.startsWith(name))) problems.push(`locales/${locale}/terms.yaml: ${en} is not a heading of any template`);
  }
  return problems;
}

/** What the CLI reads from a template — markers, placeholders, anchors, keys, table widths — must survive translation. */
function structureProblems(name, ja, own) {
  const all = (text, re) => [...text.replace(/<!--(?! sg:section)[\s\S]*?-->/g, '').matchAll(re)].map((m) => m[0]);
  const parts = {
    'sg:section markers': /<!-- sg:section [^>]*-->/g,
    placeholders: /\{\{[^}]+\}\}/g,
    anchors: /\{#[\w-]+\}/g,
    'heading levels and numbers': /^#{1,6} (?:\d+\.)?/gm,
    'template version': /^template: .*$/gm,
  };
  const out = [];
  for (const [what, re] of Object.entries(parts)) if (all(ja, re).join('\n') !== all(own, re).join('\n')) out.push(`${name}: ${what} differ from the Japanese file`);
  const widths = (text) => all(text, /^\|[-:| ]+\|$/gm).join('\n');
  if (widths(ja) !== widths(own)) out.push(`${name}: table columns differ from the Japanese file`);
  if (/\.ya?ml$/.test(name)) {
    const keys = (text) => JSON.stringify([...text.matchAll(/^[ -]*([a-z_]+):/gm)].map((m) => m[1]));
    if (keys(ja) !== keys(own)) out.push(`${name}: YAML keys differ from the Japanese file`);
  }
  return out;
}

/**
 * Docs, README, skills and agents may only name slash commands that are shipped skills and CLI commands that exist,
 * so a renamed or removed command cannot linger in the text people and agents follow.
 */
export function referenceProblems(skillNames, root = PKG_ROOT) {
  const problems = [];
  const known = new Set(skillNames);
  const files = [
    'README.md',
    'README.ja.md',
    ...listFiles(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`),
    ...listFiles(path.join(root, 'assets')).filter((f) => f.endsWith('.md')).map((f) => `assets/${f}`),
    APM_SKILL,
  ];
  for (const f of files) {
    const file = path.join(root, f);
    if (!exists(file)) continue;
    const text = readText(file);
    for (const m of text.matchAll(/(?<![\w./(-])\/(sg-[a-z][a-z-]*)(?![\w/-])/g)) {
      if (m[1] === 'sg-xxx') continue; // placeholder for any skill
      if (!known.has(m[1])) problems.push(`${f}: unknown skill /${m[1]}`);
    }
    for (const m of text.matchAll(/(?:npx spec-gen|`spec-gen) ([a-z][\w-]*)/g)) {
      if (!COMMANDS[m[1]] && !['help'].includes(m[1])) problems.push(`${f}: unknown CLI command spec-gen ${m[1]}`);
    }
  }
  return [...new Set(problems)];
}

/** Development check of the bundled assets (run in this repository: npm run lint:assets). */
function selfCheck() {
  const problems = [];
  const skills = listFiles(path.join(ASSETS, 'claude', 'skills')).filter((f) => f.endsWith('/SKILL.md'));
  // a skill folder without SKILL.md (e.g. left empty after a merge) is not a skill: it only confuses
  for (const d of fs.readdirSync(path.join(ASSETS, 'claude', 'skills'), { withFileTypes: true })) {
    if (d.isDirectory() && !skills.includes(`${d.name}/SKILL.md`)) problems.push(`skill folder ${d.name}/ has no SKILL.md (remove it)`);
  }
  for (const f of skills) {
    const { data } = parseFrontmatter(readText(path.join(ASSETS, 'claude', 'skills', f)));
    const dir = f.split('/')[0];
    if (data.name !== dir) problems.push(`skill ${f}: name "${data.name}" != folder "${dir}"`);
    if (!data.description) problems.push(`skill ${f}: description missing`);
    // skills are typed by the human; a model-invocable skill puts its description in every context and gets picked by mistake
    if (String(data['disable-model-invocation']) !== 'true') problems.push(`skill ${f}: needs disable-model-invocation: true`);
  }
  const agents = listFiles(path.join(ASSETS, 'claude', 'agents')).filter((f) => f.endsWith('.md'));
  const agentNames = new Set();
  for (const f of agents) {
    const { data } = parseFrontmatter(readText(path.join(ASSETS, 'claude', 'agents', f)));
    if (!data.name || !data.description) problems.push(`agent ${f}: name/description missing`);
    if (data.name !== path.basename(f, '.md')) problems.push(`agent ${f}: name "${data.name}" != file name`);
    // agent descriptions sit in every main-session context: one short line, and only the sg-* skills launch them
    const desc = String(data.description ?? '');
    if (desc.length > 160 || !/Launched only by .*not for ad-hoc requests\.$/.test(desc)) {
      problems.push(`agent ${f}: description must be ≤160 chars and end with "Launched only by /sg-…; not for ad-hoc requests."`);
    }
    // an agent that cannot use Edit must not be told to change files with it
    const has = (v, t) => String(v ?? '').split(/[\s,]+/).includes(t);
    const canEdit = has(data.tools, 'Edit') && !has(data.disallowedTools, 'Edit');
    if (!canEdit && /change them with `Edit`/.test(readText(path.join(ASSETS, 'claude', 'agents', f)))) {
      problems.push(`agent ${f}: has no Edit tool but its instructions say to change files with Edit`);
    }
    agentNames.add(data.name);
  }
  // supporting files of a skill (e.g. sg-plan/stages/*.md) are read on demand: check them like SKILL.md
  const skillDocs = listFiles(path.join(ASSETS, 'claude', 'skills')).filter((f) => f.endsWith('.md'));
  for (const f of skills) {
    const text = readText(path.join(ASSETS, 'claude', 'skills', f));
    for (const m of text.matchAll(/\.claude\/skills\/([\w./-]+\.md)/g)) {
      if (!exists(path.join(ASSETS, 'claude', 'skills', m[1]))) problems.push(`skill ${f}: references missing .claude/skills/${m[1]}`);
    }
  }
  // every agent referenced from skills must exist
  for (const f of skillDocs) {
    const text = readText(path.join(ASSETS, 'claude', 'skills', f));
    for (const m of text.matchAll(/`(sg-[a-z-]+)` (?:subagent|サブエージェント)/g)) {
      if (!agentNames.has(m[1])) problems.push(`skill ${f}: references unknown subagent ${m[1]}`);
    }
  }
  // every framework file a skill/agent points to (`.spec-gen/pipeline.md`, `.spec-gen/rules/x.md`) must be shipped
  // (config.yaml and custom/ are created by the installer / the user)
  const docs = [...skillDocs.map((f) => ['skills', f]), ...agents.map((f) => ['agents', f])];
  for (const [dir, f] of docs) {
    const text = readText(path.join(ASSETS, 'claude', dir, f));
    for (const m of text.matchAll(/\.spec-gen\/([\w./-]+\.(?:md|ya?ml))/g)) {
      if (m[1] === 'config.yaml' || m[1].startsWith('custom/')) continue;
      if (!exists(path.join(ASSETS, 'framework', m[1]))) problems.push(`${dir}/${f}: references missing .spec-gen/${m[1]}`);
    }
  }
  const spec = parseSections(readText(path.join(ASSETS, 'framework', 'templates', 'feature-spec.md')));
  for (const t of ['feature-spec', 'module-design', 'area-overview', 'system-overview']) {
    const secs = parseSections(readText(path.join(ASSETS, 'framework', 'templates', `${t}.md`)));
    if (!secs.some((s) => s.required)) problems.push(`${t}.md: no required sections`);
    // overviews cite features, not code: they have no claims sections
    if (!t.endsWith('-overview') && !secs.some((s) => s.claims)) problems.push(`${t}.md: no claims sections`);
    // readable documents start from a picture: each template requires at least one diagram
    if (!secs.some((s) => s.required && s.diagram)) problems.push(`${t}.md: no required diagram section`);
  }
  // pattern table sanity: ids unique, kinds known, regexes compile
  const ids = new Set();
  for (const x of PATTERNS) {
    if (ids.has(x.id)) problems.push(`inventory pattern ${x.id}: duplicate id`);
    ids.add(x.id);
    if (!UNIT_KINDS[x.kind]) problems.push(`inventory pattern ${x.id}: unknown kind ${x.kind}`);
  }
  for (const locale of fs.readdirSync(path.join(ASSETS, 'locales'))) problems.push(...localeProblems(locale));
  problems.push(...apmProblems());
  problems.push(...referenceProblems([...skills.map((f) => f.split('/')[0]), 'sg-setup']));
  console.log(`skills: ${skills.length}, agents: ${agents.length}, spec sections: ${spec.length}`);
  for (const pr of problems) console.log(`✖ ${pr}`);
  console.log(problems.length ? `${problems.length} problem(s)` : 'self-check ok');
  return problems.length ? 1 : 0;
}
