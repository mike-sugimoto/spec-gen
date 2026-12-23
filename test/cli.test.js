import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { parseArgs } from '../src/lib/args.js';
import { nextId, normalizeFeatureId } from '../src/lib/project.js';
import { parseSections, checkCodeRef } from '../src/commands/check.js';
import { TRANSITIONS, FEATURE_STATUSES } from '../src/lib/features.js';
import { satisfiesMin } from '../src/lib/env.js';
import { ruleForSource } from '../src/lib/settings.js';
import { inspectCommand } from '../src/lib/bash-guard.js';
import { portableLocation } from '../src/commands/source.js';
import { htmlToMarkdown, parseRobots } from '../src/lib/html.js';
import { exclusionFor, scanRoot, unitsCoveredByText } from '../src/lib/inventory.js';
import { diffSnapshots } from '../src/lib/snapshot.js';
import { parseUnifiedDiff, shiftLine, touchesRange } from '../src/lib/git.js';
import { globToRegExp } from '../src/lib/glob.js';
import { langOf, ignoreDir } from '../src/commands/code.js';
import { planTable, recommend } from '../src/commands/status.js';
import { catalogSummary, validateCatalog } from '../src/commands/feature.js';
import { followupOf } from '../src/commands/drift.js';
import { DEFAULT_CONFIG } from '../src/lib/project.js';
import { estimateTokens, fmtTokens } from '../src/lib/tokens.js';
import { hamming, pairImages, similarity, verdict } from '../src/lib/pages.js';
import { themeOptions } from '../src/commands/site.js';

const MERMAID = '```mermaid\nflowchart TB\n    A --> B\n```\n\n';
const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'spec-gen.js');
const sg = (cwd, ...args) => execFileSync('node', [BIN, ...args], { cwd, encoding: 'utf8' });
const sgRaw = (cwd, ...args) => spawnSync('node', [BIN, ...args], { cwd, encoding: 'utf8' });

test('parseArgs handles positionals, values and flags', () => {
  const r = parseArgs(['add', '--type', 'code', '--title=App', '--json', '-y']);
  assert.deepEqual(r.positionals, ['add']);
  assert.equal(r.flags.type, 'code');
  assert.equal(r.flags.title, 'App');
  assert.equal(r.flags.json, true);
  assert.equal(r.flags.yes, true);
});

test('ids', () => {
  assert.equal(nextId('SRC', []), 'SRC-001');
  assert.equal(nextId('DW', ['DW-001', 'DW-009']), 'DW-010');
  assert.equal(normalizeFeatureId('f-7'), 'F-007');
});

test('every transition target is a known status', () => {
  for (const [from, tos] of Object.entries(TRANSITIONS)) {
    assert.ok(FEATURE_STATUSES.includes(from), from);
    for (const t of tos) assert.ok(FEATURE_STATUSES.includes(t), `${from}→${t}`);
  }
});

test('parseSections reads marker attributes', () => {
  const s = parseSections('<!-- sg:section id="a" required claims -->\n## A\nx\n<!-- sg:section id="b" -->\n## B\n');
  assert.equal(s.length, 2);
  assert.deepEqual([s[0].id, s[0].required, s[0].claims], ['a', true, true]);
  assert.deepEqual([s[1].id, s[1].required, s[1].claims], ['b', false, false]);
});

test('checkCodeRef validates file and line range', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-ref-'));
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'a.py'), 'a\nb\nc\n');
  const roots = [{ id: 'SRC-001', abs: dir }];
  assert.equal(checkCodeRef('src/a.py#L1-L3', roots), null);
  assert.match(checkCodeRef('src/a.py#L2-L9', roots), /beyond end/);
  assert.match(checkCodeRef('src/missing.py', roots), /not found/);
  assert.equal(checkCodeRef('SRC-001/src/a.py#L2', roots), null);
  assert.match(checkCodeRef('SRC-002/src/a.py', roots), /unknown code source/);
});

test('end-to-end: install → sources → catalog → spec check → reviews → site sync', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-e2e-'));
  fs.mkdirSync(path.join(root, 'app'));
  fs.writeFileSync(path.join(root, 'app', 'cancel.py'), 'def cancel(o):\n    if o.shipped:\n        raise ValueError()\n    o.status = "cancelled"\n');
  sg(root, 'install', '--yes', '--name', 'T');
  assert.ok(fs.existsSync(path.join(root, '.claude', 'skills', 'sg-init', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(root, '.claude', 'agents', 'sg-spec-writer.md')));
  assert.match(fs.readFileSync(path.join(root, '.claude', 'skills', 'sg-init', 'SKILL.md'), 'utf8'), /sg-workspace\/sources\/product-brief\.md/);

  assert.equal(sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', 'app').trim(), 'SRC-001');
  sg(root, 'code', 'scan', 'app');
  assert.ok(fs.existsSync(path.join(root, 'sg-workspace', 'sources', 'code', 'SRC-001-scan.md')));

  fs.writeFileSync(
    path.join(root, 'sg-workspace', 'survey', 'features.yaml'),
    'features:\n  - id: F-001\n    title: Cancel\n    slug: cancel\n    priority: P1\n',
  );
  sg(root, 'feature', 'scaffold');
  assert.equal(sgRaw(root, 'feature', 'status', 'F-001', 'approved').status, 1, 'cannot skip planning');
  sg(root, 'feature', 'status', 'F-001', 'planned');
  sg(root, 'feature', 'status', 'F-001', 'approved');
  assert.equal(sg(root, 'feature', 'ready', '--for', 'build').trim(), 'F-001');
  sg(root, 'feature', 'status', 'F-001', 'drafting');

  const tpl = fs.readFileSync(path.join(root, '.spec-gen', 'templates', 'feature-spec.md'), 'utf8');
  const sections = parseSections(tpl).filter((s) => s.required);
  const body = sections
    .map((s) => `<!-- sg:section id="${s.id}" required${s.claims ? ' claims' : ''} -->\n## ${s.id}\n\n${s.diagram ? MERMAID : ''}- 【確定】 shipped orders cannot be cancelled \`ev:code:cancel.py#L2-L3\`\n`)
    .join('\n');
  const spec = path.join(root, 'sg-workspace', 'features', 'F-001-cancel', 'spec.md');
  fs.writeFileSync(spec, `---\nfeature: F-001\n---\n\n${body}`);
  assert.equal(sgRaw(root, 'check', 'F-001').status, 0, sgRaw(root, 'check', 'F-001').stdout);

  fs.writeFileSync(spec, fs.readFileSync(spec, 'utf8').replace('#L2-L3', '#L2-L30'));
  assert.equal(sgRaw(root, 'check', 'F-001').status, 1);
  fs.writeFileSync(spec, fs.readFileSync(spec, 'utf8').replace('#L2-L30', '#L2-L3'));

  sg(root, 'feature', 'status', 'F-001', 'reviewing');
  for (const r of ['evidence', 'completeness', 'consistency']) {
    fs.writeFileSync(
      path.join(root, 'sg-workspace', 'features', 'F-001-cancel', 'reviews', `${r}-it1.md`),
      `---\nreviewer: ${r}\niteration: 1\nverdict: pass\nfindings: { critical: 0, major: 0, minor: 0 }\n---\n`,
    );
  }
  assert.equal(JSON.parse(sg(root, 'review', 'summary', 'F-001', '--json')).outcome, 'approved');
  sg(root, 'feature', 'status', 'F-001', 'done');

  const dw = sg(root, 'defer', 'add', '--title', 'refund?', '--feature', 'F-001').trim();
  assert.equal(dw, 'DW-001');
  assert.equal(JSON.parse(sg(root, 'next', '--json')).command, '/sg-init');

  sg(root, 'site', 'init');
  sg(root, 'site', 'sync');
  const page = path.join(root, 'docs-site', 'src', 'content', 'docs', 'features', 'f-001-cancel.md');
  assert.ok(fs.existsSync(page));
  const site = JSON.parse(fs.readFileSync(path.join(root, 'docs-site', 'sg-site.json'), 'utf8'));
  assert.ok(JSON.stringify(site.sidebar).includes('features/f-001-cancel'));
});

test('site themes: notes is the default, its @sg lines reach sg-site.json, built-in themes work without a local copy', () => {
  const opts = themeOptions('/* x\n   @sg fonts https://f.example/css?a=1&b=2\n   @sg diagrams drawio\n   @sg color-scheme dark\n*/\n:root{}');
  assert.deepEqual(opts, { fonts: 'https://f.example/css?a=1&b=2', diagrams: 'drawio', 'color-scheme': 'dark' });
  assert.deepEqual(themeOptions(':root{}'), {});

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-theme-'));
  sg(root, 'install', '--yes', '--name', 'T');
  sg(root, 'site', 'init');
  const siteDir = path.join(root, 'docs-site');
  assert.match(fs.readFileSync(path.join(siteDir, 'astro.config.mjs'), 'utf8'), /pagination: false/);
  assert.ok(JSON.parse(fs.readFileSync(path.join(siteDir, 'package.json'), 'utf8')).dependencies['@mermaid-js/layout-elk']);
  // a site scaffolded before the notes theme existed has no copy of it
  fs.rmSync(path.join(siteDir, 'themes', 'notes.css'));
  sg(root, 'site', 'sync');
  const read = (...f) => fs.readFileSync(path.join(siteDir, ...f), 'utf8');
  assert.match(read('src', 'styles', 'theme.css'), /theme: notes/);
  let site = JSON.parse(read('sg-site.json'));
  assert.equal(site.diagrams, 'drawio');
  assert.equal(site.colorScheme, 'dark');
  assert.match(site.fonts, /^https:\/\/fonts\.googleapis\.com\/css2\?family=Inter/);

  // another theme: no fonts, Mermaid's own themes
  const cfg = path.join(root, '.spec-gen', 'config.yaml');
  fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace('theme: notes', 'theme: corporate'));
  sg(root, 'site', 'sync');
  site = JSON.parse(read('sg-site.json'));
  assert.equal(site.diagrams, 'auto');
  assert.equal(site.colorScheme, 'auto');
  assert.equal(site.fonts, '');
  assert.match(read('src', 'styles', 'theme.css'), /theme: corporate/);
});

test('site update: unedited spec-gen files follow the package, edited ones get *.sg-new, the user\'s CSS is never touched', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-siteup-'));
  sg(root, 'install', '--yes', '--name', 'T');
  sg(root, 'site', 'init');
  const siteDir = path.join(root, 'docs-site');
  const file = (...f) => path.join(siteDir, ...f);
  const hash = (t) => createHash('sha256').update(t).digest('hex');
  const record = JSON.parse(fs.readFileSync(file('.sg-files.json'), 'utf8'));
  assert.ok(record.files['astro.config.mjs'] && record.files['themes/notes.css'] && !record.files['src/styles/custom.css']);

  // as an older version wrote it (recorded) → replaced
  fs.writeFileSync(file('astro.config.mjs'), '// old\n');
  record.files['astro.config.mjs'] = hash('// old\n');
  // edited by the user, and spec-gen's version changed since → kept, new version beside it
  fs.writeFileSync(file('package.json'), '{"mine":true}\n');
  record.files['package.json'] = hash('{"older":true}\n');
  // edited by the user, spec-gen's version unchanged → kept silently
  fs.appendFileSync(file('themes', 'corporate.css'), '/* mine */\n');
  // a built-in theme missing from the site → added
  fs.rmSync(file('themes', 'notes.css'));
  fs.writeFileSync(file('.sg-files.json'), JSON.stringify(record));
  fs.writeFileSync(file('src', 'styles', 'custom.css'), '/* my css */\n');

  const out = sg(root, 'site', 'update');
  assert.match(fs.readFileSync(file('astro.config.mjs'), 'utf8'), /pagination: false/);
  assert.ok(fs.existsSync(file('themes', 'notes.css')));
  assert.equal(fs.readFileSync(file('package.json'), 'utf8'), '{"mine":true}\n');
  assert.ok(fs.existsSync(file('package.json.sg-new')));
  assert.match(fs.readFileSync(file('themes', 'corporate.css'), 'utf8'), /mine/);
  assert.ok(!fs.existsSync(file('themes', 'corporate.css.sg-new')));
  assert.equal(fs.readFileSync(file('src', 'styles', 'custom.css'), 'utf8'), '/* my css */\n');
  assert.match(out, /docs site updated: .*astro\.config\.mjs/);
  assert.match(out, /package\.json/);

  // install (update) does the same
  fs.writeFileSync(file('astro.config.mjs'), '// old\n');
  const r = JSON.parse(fs.readFileSync(file('.sg-files.json'), 'utf8'));
  r.files['astro.config.mjs'] = hash('// old\n');
  fs.writeFileSync(file('.sg-files.json'), JSON.stringify(r));
  sg(root, 'install', '--yes');
  assert.match(fs.readFileSync(file('astro.config.mjs'), 'utf8'), /pagination: false/);
});

test('catalog basis is validated; inventory cannot be skipped while code is registered', () => {
  assert.deepEqual(validateCatalog({ features: [{ id: 'F-001', title: 'A', basis: 'both' }, { id: 'F-002', title: 'B' }] }), []);
  assert.match(validateCatalog({ features: [{ id: 'F-001', title: 'A', basis: 'docs' }] })[0], /basis must be one of/);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-skip-'));
  fs.mkdirSync(path.join(root, 'app'));
  fs.writeFileSync(path.join(root, 'app', 'a.py'), 'x = 1\n');
  sg(root, 'install', '--yes', '--name', 'T');
  // without code, skipping is allowed
  sg(root, 'state', 'set', 'design.inventory', 'skipped');
  sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', 'app');
  const r = sgRaw(root, 'state', 'set', 'design.inventory', 'skipped');
  assert.equal(r.status, 1);
  assert.match(r.stderr + r.stdout, /cannot be skipped/);
  sg(root, 'state', 'set', 'design.modules', 'skipped');
  sg(root, 'state', 'set', 'design.inventory', 'skipped', '--force');
});

test('parallel defer add never loses an item (file locking)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-lock-'));
  sg(root, 'install', '--yes');
  const { spawn } = await import('node:child_process');
  await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      new Promise((res) => spawn('node', [BIN, 'defer', 'add', '--title', `q${i}`], { cwd: root }).on('exit', res)),
    ),
  );
  const items = JSON.parse(sg(root, 'defer', 'list', '--json'));
  assert.equal(items.length, 8);
  assert.equal(new Set(items.map((x) => x.id)).size, 8);
});

const readSettings = (root, local = false) =>
  JSON.parse(fs.readFileSync(path.join(root, '.claude', local ? 'settings.local.json' : 'settings.json'), 'utf8')).permissions.allow;

test('satisfiesMin compares >= ranges', () => {
  assert.equal(satisfiesMin('v22.23.2', '>=22.23.4'), false);
  assert.equal(satisfiesMin('v22.23.4', '>=22.23.4'), true);
  assert.equal(satisfiesMin('v24.0.0', '>=22.23.4'), true);
  assert.equal(satisfiesMin('v20.9.0', '>=22'), false);
  assert.equal(satisfiesMin('v20.9.0', '^20 || >=22'), true, 'unknown syntax does not block');
});

test('ruleForSource: URL → WebFetch domain, outside repo → absolute Read, inside → none', () => {
  const root = path.resolve('/work/spec');
  assert.deepEqual(ruleForSource(root, 'https://docs.example.com/manual/', 'url'), { rule: 'WebFetch(domain:docs.example.com)', local: false });
  assert.deepEqual(ruleForSource(root, '../product-src', 'dir'), { rule: 'Read(//work/product-src/**)', local: true, directory: path.resolve('/work/product-src'), deny: 'Edit(//work/product-src/**)' });
  assert.equal(ruleForSource(root, '..', 'dir').directory, undefined, 'a parent of the project is never edit-denied');
  assert.deepEqual(ruleForSource(root, '/data/spec.pdf', 'file'), { rule: 'Read(//data/spec.pdf)', local: true });
  assert.equal(ruleForSource(root, 'sg-workspace/inbox/a.pdf', 'file'), null);
});

test('install writes permissions for parallel subagents', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-perm-'));
  fs.mkdirSync(path.join(root, '.claude'));
  fs.writeFileSync(
    path.join(root, '.claude', 'settings.json'),
    JSON.stringify({ permissions: { allow: ['Bash(git status)'] } }),
  );
  const out = sg(root, 'install', '--yes');
  assert.match(out, /not a local dependency/);
  // spec-gen is not on npm: the hint installs from GitHub, pinned to this version's tag
  const version = JSON.parse(fs.readFileSync(path.join(path.dirname(BIN), '..', 'package.json'), 'utf8')).version;
  assert.match(out, new RegExp(`npm install -D github:[\\w.-]+/spec-gen#v${version.replace(/\./g, '\\.')}`));
  assert.doesNotMatch(out, /npm install -D spec-gen\b/);
  const allow = readSettings(root);
  for (const r of ['Bash(npx spec-gen *)', 'Edit(/sg-workspace/**)', 'Bash(markitdown *)', 'Bash(git status)']) {
    assert.ok(allow.includes(r), r);
  }
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\.claude\/settings\.local\.json$/m);

  // sources outside the repository / on the web get their own rules
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-src-'));
  sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', outside);
  sg(root, 'source', 'add', '--type', 'website', '--title', 'site', '--location', 'https://docs.example.com/');
  const abs = outside.split(path.sep).join('/');
  assert.ok(readSettings(root, true).includes(`Read(/${abs}/**)`));
  assert.ok(readSettings(root).includes('WebFetch(domain:docs.example.com)'));

  // a fresh machine: re-running install rebuilds the local rules from the registry
  fs.rmSync(path.join(root, '.claude', 'settings.local.json'));
  sg(root, 'install', '--yes');
  assert.ok(readSettings(root, true).includes(`Read(/${abs}/**)`));
});

test('install update removes files no longer shipped, keeps the ones the user changed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-upd-'));
  sg(root, 'install', '--yes');
  const manifestPath = path.join(root, '.spec-gen', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  // pretend an earlier version shipped two more skills
  const stale = '.claude/skills/sg-old/SKILL.md';
  const edited = '.claude/skills/sg-old2/SKILL.md';
  for (const rel of [stale, edited]) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), 'old\n');
    manifest.files[rel] = createHash('sha256').update('old\n').digest('hex');
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  fs.writeFileSync(path.join(root, edited), 'old, edited by user\n');
  const out = sg(root, 'install', '--yes');
  assert.ok(!fs.existsSync(path.join(root, '.claude', 'skills', 'sg-old')), 'unchanged obsolete skill and its folder removed');
  assert.ok(fs.existsSync(path.join(root, edited)), 'user-modified obsolete file kept');
  assert.match(out, /removed \(no longer part of spec-gen\): \.claude\/skills\/sg-old\/SKILL\.md/);
  assert.match(out, /modified by you \(kept, delete when done\)/);
});

test('parallel source add never loses a permission rule (file locking)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-plock-'));
  sg(root, 'install', '--yes');
  const dirs = Array.from({ length: 6 }, () => fs.mkdtempSync(path.join(os.tmpdir(), 'sg-psrc-')));
  const { spawn } = await import('node:child_process');
  await Promise.all(
    dirs.map((d, i) =>
      new Promise((res) =>
        spawn('node', [BIN, 'source', 'add', '--type', 'supplement', '--title', `s${i}`, '--location', d], { cwd: root }).on('exit', res),
      ),
    ),
  );
  const local = readSettings(root, true);
  for (const d of dirs) assert.ok(local.includes(`Read(/${d.split(path.sep).join('/')}/**)`), d);
});

// ---------------------------------------------------------------- helpers for build-phase tests

/** install + one code source + N approved features (F-001..). */
function buildFixture(n = 1) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-build-'));
  fs.mkdirSync(path.join(root, 'app'));
  fs.writeFileSync(path.join(root, 'app', 'cancel.py'), 'def cancel(o):\n    if o.shipped:\n        raise ValueError()\n    o.status = "cancelled"\n');
  sg(root, 'install', '--yes');
  sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', 'app');
  const feats = Array.from({ length: n }, (_, i) => `  - id: F-${String(i + 1).padStart(3, '0')}\n    title: F${i + 1}\n    slug: f${i + 1}\n`).join('');
  fs.writeFileSync(path.join(root, 'sg-workspace', 'survey', 'features.yaml'), `features:\n${feats}`);
  sg(root, 'feature', 'scaffold');
  for (let i = 1; i <= n; i++) {
    const id = `F-${String(i).padStart(3, '0')}`;
    sg(root, 'feature', 'status', id, 'planned');
    sg(root, 'feature', 'status', id, 'approved');
  }
  return root;
}

test('state from before v0.6: design.outline moves to the outline phase; an approved catalog skips the skeleton', () => {
  const root = buildFixture(1);
  const file = path.join(root, 'sg-workspace', 'state.yaml');
  const v05 = (catalog) => [
    'phase: build',
    'steps:',
    '  init: { product: done, documents: done, code: done, site: done, templates: done }',
    '  design: { inventory: done, outline: done, modules: done, modules_approved: done }',
    `  survey: { extract: done, merge: done, coverage_review: done, catalog_approved: ${catalog}, pages: skipped, pages_approved: skipped }`,
    'history: []',
    '',
  ].join('\n');

  // mid-build: keep building with the categories, no outline stage in the way
  fs.writeFileSync(file, v05('done'));
  const n = JSON.parse(sg(root, 'next', '--json'));
  assert.equal(n.command, '/sg-run');
  sg(root, 'state', 'set', 'init.product', 'done'); // the next write persists the migration
  const saved = YAML.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(saved.steps.outline, { hypothesis: 'done', skeleton: 'skipped', skeleton_approved: 'skipped' });
  assert.equal(saved.steps.design.outline, undefined);
  assert.ok(saved.history.some((h) => /migrated to v0\.6/.test(h.note ?? '')));

  // before the catalog approval: the skeleton comes first, the hypothesis is kept
  fs.writeFileSync(file, v05('pending'));
  const s = JSON.parse(sg(root, 'status', '--json'));
  assert.deepEqual(s.steps.outline, { hypothesis: 'done', skeleton: 'pending', skeleton_approved: 'pending' });
  assert.equal(s.steps.design.outline, undefined);
  assert.equal(JSON.parse(sg(root, 'next', '--json')).stage, 'outline');
});

test('portableLocation keeps repo/sibling paths relative and far paths absolute', () => {
  const root = path.resolve('/work/team/spec');
  assert.equal(portableLocation(root, path.resolve('/work/team/spec/app')), 'app');
  assert.equal(portableLocation(root, path.resolve('/work/team/product-src')), '../product-src');
  assert.equal(portableLocation(root, path.resolve('/mnt/data/legacy/src')), '/mnt/data/legacy/src');
});

test('source locate: per-machine override fixes a teammate path; check reports missing roots clearly', () => {
  const root = buildFixture(1);
  // simulate a registry written on another machine
  const reg = path.join(root, 'sg-workspace', 'sources', 'registry.yaml');
  fs.writeFileSync(reg, fs.readFileSync(reg, 'utf8').replace('location: app', 'location: /nowhere/teammate/app'));
  const spec = path.join(root, 'sg-workspace', 'features', 'F-001-f1', 'spec.md');
  fs.writeFileSync(spec, '---\nfeature: F-001\n---\n\n- 【確定】 x `ev:code:cancel.py#L2`\n');
  const r = sgRaw(root, 'check', 'F-001');
  assert.match(r.stdout, /code source SRC-001 not found on this machine/);
  assert.match(sgRaw(root, 'doctor').stdout, /source locate SRC-001/);

  sg(root, 'source', 'locate', 'SRC-001', path.join(root, 'app'));
  const roots = JSON.parse(sg(root, 'paths', '--json')).code_roots;
  assert.equal(roots[0].available, true);
  assert.doesNotMatch(sgRaw(root, 'check', 'F-001').stdout, /not found on this machine/);
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /locations\.local\.yaml/);
});

test('htmlToMarkdown keeps headings, lists, tables and code; drops chrome and scripts', () => {
  const { title, markdown } = htmlToMarkdown(
    '<html><head><title>Manual &amp; Guide</title><script>evil()</script></head><body><nav>menu</nav>' +
      '<main><h2>注文の取消</h2><p>出荷前のみ&nbsp;取消できます。</p><ul><li>条件A</li><li>条件B</li></ul>' +
      '<table><tr><th>項目</th><th>値</th></tr><tr><td>期限</td><td>24h</td></tr></table><pre>a &lt; b</pre></main></body></html>',
  );
  assert.equal(title, 'Manual & Guide');
  assert.match(markdown, /^## 注文の取消$/m);
  assert.match(markdown, /出荷前のみ 取消できます。/);
  assert.match(markdown, /^- 条件B$/m);
  assert.match(markdown, /\| 期限 \| 24h \|/);
  assert.match(markdown, /```\na < b\n```/);
  assert.doesNotMatch(markdown, /menu|evil/);
  assert.deepEqual(parseRobots('User-agent: other\nDisallow: /x\n\nUser-agent: *\nDisallow: /private\n'), ['/private']);
});

test('source fetch snapshots a website within scope and respects robots.txt', async () => {
  const http = await import('node:http');
  const pages = {
    '/robots.txt': 'User-agent: *\nDisallow: /manual/secret',
    '/manual/': '<title>Top</title><main><h1>Top</h1><a href="a.html">A</a><a href="secret.html">S</a><a href="/blog/">B</a></main>',
    '/manual/a.html': '<title>A</title><main><h1>Page A</h1><p>取消は24時間以内。</p></main>',
    '/manual/secret.html': '<main>secret</main>',
    '/blog/': '<main>out of scope</main>',
  };
  const server = http.createServer((req, res) => {
    const body = pages[req.url];
    if (!body) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': req.url.endsWith('.txt') ? 'text/plain' : 'text/html; charset=utf-8' }).end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-fetch-'));
    sg(root, 'install', '--yes');
    sg(root, 'source', 'add', '--type', 'website', '--title', 'manual', '--location', `${base}/manual/`);
    const { execFile } = await import('node:child_process');
    const out = await new Promise((res, rej) =>
      execFile('node', [BIN, 'source', 'fetch', 'SRC-001', '--delay', '0'], { cwd: root, encoding: 'utf8' }, (e, so) => (e ? rej(e) : res(so))),
    );
    assert.match(out, /fetched 2 page\(s\)/);
    const dir = path.join(root, 'sg-workspace', 'sources', 'converted', 'SRC-001');
    const index = fs.readFileSync(path.join(dir, 'index.md'), 'utf8');
    assert.match(index, /manual\/a\.html/);
    assert.doesNotMatch(index, /secret|blog/);
    const a = fs.readdirSync(dir).find((f) => f.includes('manual-a'));
    assert.match(fs.readFileSync(path.join(dir, a), 'utf8'), /取消は24時間以内。/);
    assert.equal(JSON.parse(sg(root, 'source', 'show', 'SRC-001')).snapshot, 'converted/SRC-001/index.md');
  } finally {
    server.close();
  }
});

test('feature claim: parallel orchestrators never take the same feature', async () => {
  const root = buildFixture(6);
  const { execFile } = await import('node:child_process');
  const run = () =>
    new Promise((res) =>
      execFile('node', [BIN, 'feature', 'claim', '--limit', '2', '--json'], { cwd: root, encoding: 'utf8' }, (_e, so) => res(JSON.parse(so).claimed.map((x) => x.id))),
    );
  const results = await Promise.all([run(), run(), run(), run()]);
  const all = results.flat();
  assert.equal(all.length, 6, 'all six claimed exactly once');
  assert.equal(new Set(all).size, 6);
  const resume = JSON.parse(sg(root, 'feature', 'ready', '--for', 'resume', '--json'));
  assert.ok(resume.every((f) => f.active === true), 'just-claimed features are reported active');
  assert.equal(JSON.parse(sg(root, 'feature', 'ready', '--for', 'resume', '--skip-active', '--json')).length, 0);
});

test('reviews become stale when spec.md changes during review; done needs approved reviews', () => {
  const root = buildFixture(1);
  sg(root, 'feature', 'claim', 'F-001');
  const dir = path.join(root, 'sg-workspace', 'features', 'F-001-f1');
  fs.writeFileSync(path.join(dir, 'spec.md'), '---\nfeature: F-001\n---\n\n- 【確定】 x `ev:code:cancel.py#L2`\n');
  sg(root, 'feature', 'status', 'F-001', 'reviewing');
  for (const r of ['evidence', 'completeness', 'consistency']) {
    fs.writeFileSync(path.join(dir, 'reviews', `${r}-it1.md`), `---\nreviewer: ${r}\niteration: 1\nverdict: pass\nfindings: { critical: 0, major: 0, minor: 0 }\n---\n`);
  }
  fs.appendFileSync(path.join(dir, 'spec.md'), '- 【推定】 a reviewer edited this\n');
  assert.equal(JSON.parse(sg(root, 'review', 'summary', 'F-001', '--json')).outcome, 'stale');
  const r = sgRaw(root, 'feature', 'status', 'F-001', 'done');
  assert.equal(r.status, 1);
  assert.match(r.stderr + r.stdout, /cannot mark done/);
  // the pipeline's recovery path: revising → reviewing re-bases the hash on the new text
  sg(root, 'feature', 'status', 'F-001', 'revising');
  sg(root, 'feature', 'status', 'F-001', 'reviewing');
  for (const rv of ['evidence', 'completeness', 'consistency']) {
    fs.writeFileSync(path.join(dir, 'reviews', `${rv}-it2.md`), `---\nreviewer: ${rv}\niteration: 2\nverdict: pass\nfindings: { critical: 0, major: 0, minor: 0 }\n---\n`);
  }
  assert.equal(JSON.parse(sg(root, 'review', 'summary', 'F-001', '--json')).outcome, 'approved');
  sg(root, 'feature', 'status', 'F-001', 'done');
});

test('reopening done / blocked starts a new review cycle; old reviews are archived, never reused', () => {
  const root = buildFixture(2);
  const passAll = (dir, it) => {
    for (const r of ['evidence', 'completeness', 'consistency']) {
      fs.writeFileSync(path.join(dir, 'reviews', `${r}-it${it}.md`), `---\nreviewer: ${r}\niteration: ${it}\nverdict: pass\nfindings: { critical: 0, major: 0, minor: 0 }\n---\n`);
    }
  };
  const status = (id, s) => sg(root, 'feature', 'status', id, s);
  const summary = (id) => JSON.parse(sg(root, 'review', 'summary', id, '--json'));

  // F-001 passes only on the last allowed iteration (3 of 3)
  const d1 = path.join(root, 'sg-workspace', 'features', 'F-001-f1');
  sg(root, 'feature', 'claim', 'F-001');
  fs.writeFileSync(path.join(d1, 'spec.md'), '---\nfeature: F-001\n---\n\n- 【確定】 x `ev:code:cancel.py#L2`\n');
  status('F-001', 'reviewing');
  status('F-001', 'revising');
  status('F-001', 'reviewing');
  status('F-001', 'revising');
  assert.match(status('F-001', 'reviewing'), /iteration 3/);
  passAll(d1, 3);
  status('F-001', 'done');
  // re-review (/sg-run F-xxx --review) must be possible and start from zero
  assert.match(status('F-001', 'revising'), /iteration 0/);
  assert.ok(fs.existsSync(path.join(d1, 'reviews', 'cycle-1', 'evidence-it3.md')));
  assert.match(status('F-001', 'reviewing'), /iteration 1/);
  const s = summary('F-001');
  assert.equal(s.outcome, 'incomplete'); // nothing from the previous cycle counts
  assert.equal(s.missing.length, 2); // P2 (fixture default): evidence + completeness

  // F-002 is blocked at the limit; after a human decision it gets a full cycle again
  const d2 = path.join(root, 'sg-workspace', 'features', 'F-002-f2');
  sg(root, 'feature', 'claim', 'F-002');
  fs.writeFileSync(path.join(d2, 'spec.md'), '---\nfeature: F-002\n---\n\n- 【確定】 x `ev:code:cancel.py#L2`\n');
  for (let i = 0; i < 2; i++) {
    status('F-002', 'reviewing');
    status('F-002', 'revising');
  }
  status('F-002', 'reviewing');
  status('F-002', 'blocked');
  status('F-002', 'approved');
  sg(root, 'feature', 'claim', 'F-002');
  assert.match(status('F-002', 'reviewing'), /iteration 1/);
  assert.match(status('F-002', 'revising'), /iteration 1/);
});

test('check --plan rejects invented files and an empty reading list; review plans shows the sheet', () => {
  const root = buildFixture(1);
  sg(root, 'feature', 'status', 'F-001', 'planned'); // approved → planned (re-plan)
  const plan = path.join(root, 'sg-workspace', 'features', 'F-001-f1', 'plan.md');
  const original = fs.readFileSync(plan, 'utf8');
  // scaffolded template still has the `ev:code:...` placeholder
  assert.equal(sgRaw(root, 'check', 'F-001', '--plan').status, 1);
  const filled = original
    .replace('- `ev:code:...`', '- `ev:code:cancel.py#L1-L4` 本体\n- `ev:code:invented.py#L1` 存在しない')
    .replace('- `ev:src:SRC-xxx#...`', '- なし')
    .replace('|---|---|---|', '|---|---|---|\n| 関数 | cancel | `ev:code:cancel.py#L1` |');
  fs.writeFileSync(plan, filled);
  const bad = JSON.parse(sgRaw(root, 'check', 'F-001', '--plan', '--json').stdout);
  assert.ok(bad.errors.some((e) => /invented\.py/.test(e)));
  fs.writeFileSync(plan, filled.replace('\n- `ev:code:invented.py#L1` 存在しない', ''));
  const ok = JSON.parse(sg(root, 'check', 'F-001', '--plan', '--json'));
  assert.equal(ok.ok, true, ok.errors.join('\n'));
  assert.equal(ok.stats.read_files, 1);
  assert.equal(ok.stats.entry_points, 1);
  let sheet = JSON.parse(sg(root, 'review', 'plans', '--json'));
  assert.equal(sheet[0].review, 'missing');
  fs.writeFileSync(path.join(path.dirname(plan), 'plan-review.md'), '---\nfeature: F-001\nreviewer: plan\nverdict: concerns\nfindings: { critical: 0, major: 2, minor: 0 }\n---\n');
  sheet = JSON.parse(sg(root, 'review', 'plans', '--json'));
  assert.deepEqual([sheet[0].check, sheet[0].review, sheet[0].findings.major], ['ok', 'concerns', 2]);

  // the human sheet is built from the plan's sections 1 / 6 / 8 and the major findings, not by the orchestrator
  fs.writeFileSync(
    plan,
    fs.readFileSync(plan, 'utf8')
      .replace('- 含む:', '- 含む: 出荷前の注文の取消')
      .replace('- （資料とコードの食い違いが疑われる点、業務ルールが複雑な点など）', '- 取消期限が資料とコードで違う | 要確認')
      .replace(/## 8\. 人への確認事項（承認時に回答）\n\n- /, '## 8. 人への確認事項（承認時に回答）\n\n- 取消後の返金は対象か'),
  );
  fs.writeFileSync(
    path.join(path.dirname(plan), 'plan-review.md'),
    '---\nfeature: F-001\nreviewer: plan\nverdict: concerns\nfindings: { critical: 0, major: 1, minor: 1 }\n---\n\n' +
      '| # | 重大度 | 箇所（章） | 指摘 | 根拠（ev:） | 修正案 |\n|---|---|---|---|---|---|\n' +
      '| 1 | major | 3 | 返金処理が読む範囲にない | `ev:code:cancel.py#L4` | 追加 |\n| 2 | minor | 1 | 表記ゆれ | — | 直す |\n',
  );
  const table = sg(root, 'review', 'plans', '--sheet');
  const row = table.split('\n').find((l) => l.startsWith('| 1 |'));
  assert.match(row, /F-001 F1/);
  assert.match(row, /出荷前の注文の取消/);
  assert.match(row, /取消期限が資料とコードで違う \\\| 要確認/, 'a pipe inside a cell is escaped');
  assert.match(row, /取消後の返金は対象か/);
  assert.match(row, /major: 返金処理が読む範囲にない/);
  assert.doesNotMatch(row, /表記ゆれ/, 'minor findings stay out of the sheet');
  assert.doesNotMatch(row, /含まない/, 'an empty template item is left out');
  assert.match(sg(root, 'review', 'plans', '--sheet', '--limit', '0'), /残り 1 件は次のセッションで扱います/);
});

test('check --bundle writes each claim with excerpts of the code and decisions it cites', () => {
  const root = buildFixture(1);
  const dec = sg(root, 'decision', 'add', '--title', '取消期限', '--decision', '24 時間').trim().match(/DEC-\d+/)[0];
  const dir = path.join(root, 'sg-workspace', 'features', 'F-001-f1');
  fs.writeFileSync(
    path.join(dir, 'spec.md'),
    '---\nfeature: F-001\n---\n\n<!-- sg:section id="rules" required claims -->\n## rules\n\n' +
      '- 【確定】 出荷済みは取り消せない `ev:code:cancel.py#L2-L3`\n' +
      `- 【推定】 期限は 24 時間 \`ev:decision:${dec}\`\n` +
      '- 【確定】 状態を cancelled にする `ev:code:cancel.py`\n' +
      '- 【推定】 例外で止まる `ev:code:cancel.py#L2-L3`\n',
  );
  const r = JSON.parse(sgRaw(root, 'check', 'F-001', '--bundle', '--json').stdout);
  assert.equal(r.bundle, 'sg-workspace/features/F-001-f1/evidence-bundle.md');
  const b = fs.readFileSync(path.join(dir, 'evidence-bundle.md'), 'utf8');
  assert.match(b, /^claims: 4$/m);
  assert.match(b, /`ev:code:cancel\.py#L2-L3` — same excerpt as under L8/, 'a range cited again is not repeated');
  assert.match(b, /## L\d+ \[rules\] confirmed\n\n> - 【確定】 出荷済みは取り消せない/);
  assert.match(b, /2:     if o\.shipped:\n3:         raise ValueError\(\)/, 'the cited range, numbered');
  assert.match(b, /cancel\.py#L2-L3` — SRC-001\/cancel\.py\n```\n2:     if o\.shipped:\n3:         raise ValueError\(\)\n```/, 'only the cited lines for a range');
  assert.match(b, new RegExp(`ev:decision:${dec}\` — decisions\\.md#L\\d+`));
  assert.match(b, /24 時間/);
  assert.match(b, /no line range: the whole file \(4 lines\) is cited/);
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /evidence-bundle\.md/);
});

test('feature summary counts the catalog by category, priority and basis', () => {
  const s = catalogSummary({
    features: [
      { id: 'F-001', title: '注文', category: '注文', priority: 'P0', basis: 'both' },
      { id: 'F-002', title: '取消', category: '注文', basis: 'docs-only' },
      { id: 'F-003', title: '管理画面', category: '管理', priority: 'P3', basis: 'code-only' },
      { id: 'F-004', title: '旧機能', category: '管理', out_of_scope: true },
      { id: 'F-005', title: '未分類' },
    ],
  });
  assert.equal(s.total, 4);
  assert.equal(s.out_of_scope, 1);
  assert.deepEqual(s.basis, { both: 1, 'docs-only': 1, 'code-only': 1, unset: 1 });
  assert.deepEqual(s.categories.find((c) => c.category === '注文').priority, { P0: 1, P1: 0, P2: 1, P3: 0 });
  assert.deepEqual(s.docs_only.map((f) => f.id), ['F-002']);
  assert.ok(s.categories.some((c) => c.category === '（未分類）'));
});

// ---------------------------------------------------------------- code-unit inventory & detailed design

function writeTree(root, files) {
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
}

test('globToRegExp handles **, *, ? and {a,b}', () => {
  assert.ok(globToRegExp('src/**').test('src/a/b.js'));
  assert.ok(globToRegExp('**/test/**').test('a/test/x.js'));
  assert.ok(globToRegExp('**/test/**').test('test/x.js'));
  assert.ok(!globToRegExp('src/*.js').test('src/a/b.js'));
  assert.ok(globToRegExp('src/*.{js,ts}').test('src/a.ts'));
  assert.ok(globToRegExp('a?c').test('abc'));
});

test('inventory finds entry and data units across languages (data-table driven)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-inv-'));
  writeTree(root, {
    'js/routes.js': "router.get('/orders', h);\napp.post(\"/orders/:id/cancel\", h);\n",
    'java/OrderController.java': '@RestController\nclass OrderController {\n  @PostMapping("/api/orders")\n  void create() {}\n  @Scheduled(cron = "0 0 * * *")\n  void nightly() {}\n  @KafkaListener(topics = "orders")\n  void on() {}\n}\n',
    'java/Order.java': '@Entity\n@Table(name = "orders")\npublic class Order {}\n',
    'py/app.py': "@app.route('/health')\ndef health(): pass\n\n@router.get('/items')\ndef items(): pass\n",
    'config/routes.rb': "Rails.application.routes.draw do\n  resources :invoices\n  get 'reports', to: 'r#i'\nend\n",
    'php/web.php': "<?php\nRoute::get('/members', [C::class, 'index']);\n",
    'cs/Api.cs': '[HttpGet("api/stock")]\npublic IActionResult Get() {}\n',
    'go/main.go': 'r.GET("/ping", h)\nfunc main() {}\n',
    'web/pages/orders/index.tsx': 'export default function X() {}\n',
    'db/schema.sql': 'CREATE TABLE IF NOT EXISTS customers (id int);\n',
    'prisma/schema.prisma': 'model Customer {\n  id Int @id\n}\n',
    'cobol/BILL01.cbl': '       IDENTIFICATION DIVISION.\n       PROGRAM-ID. BILL01.\n',
    'api/openapi.yaml': 'openapi: 3.0.0\npaths:\n  /v1/orders:\n    get: {}\n',
    'node_modules/x/index.js': "router.get('/ignored', h);\n",
  });
  const { files, units } = scanRoot({ id: 'SRC-001', abs: root }, DEFAULT_CONFIG, { langOf, ignoreDir });
  const has = (kind, name) => units.some((u) => u.kind === kind && u.name === name);
  for (const [k, n] of [
    ['route', 'GET /orders'], ['route', 'POST /orders/:id/cancel'], ['route', 'POST /api/orders'], ['route', '/health'],
    ['route', 'GET /items'], ['route', 'resources invoices'], ['route', 'GET reports'], ['route', 'GET /members'],
    ['route', 'GET api/stock'], ['route', 'GET /ping'], ['screen', '/orders'], ['table', 'customers'], ['table', 'orders'],
    ['entity', 'Order'], ['entity', 'Customer'], ['program', 'BILL01'], ['api', '/v1/orders'], ['consumer', '@KafkaListener(topics = "orders")'],
  ]) assert.ok(has(k, n), `${k} ${n} — got ${units.map((u) => `${u.kind}:${u.name}`).join(', ')}`);
  assert.ok(units.some((u) => u.kind === 'job' && u.name.startsWith('@Scheduled')));
  assert.ok(!units.some((u) => u.name.includes('ignored')), 'ignored dirs are skipped');
  assert.ok(!files.some((f) => f.file.endsWith('.yaml')), 'config files are not module-assignable source files');
  assert.equal(units.find((u) => u.name === 'POST /orders/:id/cancel').line, 2);
  // ids are stable across scans
  const again = scanRoot({ id: 'SRC-001', abs: root }, DEFAULT_CONFIG, { langOf, ignoreDir });
  assert.deepEqual(again.units.map((u) => u.id).sort(), units.map((u) => u.id).sort());
  // project-specific patterns extend the table
  writeTree(root, { 'ui/screens.xml': '<screen id="ORDER_LIST"/>\n' });
  const cfg = { ...DEFAULT_CONFIG, inventory: { patterns: [{ id: 'acme-screen', kind: 'screen', files: '\\.xml$', pattern: '<screen\\s+id="([^"]+)"' }], disable: [] } };
  assert.ok(scanRoot({ id: 'SRC-001', abs: root }, cfg, { langOf, ignoreDir }).units.some((u) => u.kind === 'screen' && u.name === 'ORDER_LIST'));
});

test('unitsCoveredByText: by ev:code range, by id, or by backticked name — not by loose words', () => {
  const u = { id: 'U-12345678', kind: 'route', name: 'GET /orders', root: 'SRC-001', file: 'routes.js', line: 5 };
  assert.equal(unitsCoveredByText('x `ev:code:routes.js#L3-L8`', [u]).length, 1);
  assert.equal(unitsCoveredByText('x `ev:code:SRC-001/routes.js`', [u]).length, 1);
  assert.equal(unitsCoveredByText('x `ev:code:routes.js#L6-L8`', [u]).length, 0);
  assert.equal(unitsCoveredByText('see U-12345678', [u]).length, 1);
  assert.equal(unitsCoveredByText('入口 `GET /orders`', [u]).length, 1);
  assert.equal(unitsCoveredByText('GET /orders is mentioned loosely', [u]).length, 0);
});

test('design phase: inventory → modules gate → packets → module check → coverage gates → site', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-design-'));
  writeTree(path.join(root, 'app'), {
    'orders/routes.js': "router.get('/orders', list);\nrouter.post('/orders/:id/cancel', cancel);\n",
    'users/UserController.java': 'class UserController {\n  @GetMapping("/users/{id}")\n  User get() { return null; }\n}\n',
    'db/schema.sql': 'CREATE TABLE orders (id int);\n',
    'test/a.test.js': "router.get('/in-test', h);\n",
  });
  sg(root, 'install', '--yes');
  sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', 'app');
  const inv = JSON.parse(sg(root, 'code', 'inventory', '--json'));
  assert.equal(inv.counts.route, 4, 'test code is still inventoried; scope.yaml excludes it from coverage');

  // no modules yet: everything unassigned
  assert.equal(sgRaw(root, 'coverage', '--gate', 'design').status, 1);
  const modulesFile = path.join(root, 'sg-workspace', 'design', 'modules.yaml');
  fs.writeFileSync(modulesFile, 'modules:\n  - id: M-001\n    title: Orders\n    slug: orders\n    paths: ["orders/**", "db/**"]\n  - id: M-002\n    title: Users\n    slug: users\n    paths: ["users/**", "orders/routes.js"]\n');
  const overlap = sgRaw(root, 'coverage', '--gate', 'design');
  assert.equal(overlap.status, 1);
  assert.match(overlap.stdout, /more than one module/);
  fs.writeFileSync(modulesFile, fs.readFileSync(modulesFile, 'utf8').replace(', "orders/routes.js"', ''));
  assert.equal(sgRaw(root, 'coverage', '--gate', 'design').status, 0, sgRaw(root, 'coverage', '--gate', 'design').stdout);

  // packets list the units each design must cover; modules start approved
  sg(root, 'design', 'scaffold');
  const dir = path.join(root, 'sg-workspace', 'design', 'M-001-orders');
  const packet = fs.readFileSync(path.join(dir, 'packet.md'), 'utf8');
  assert.match(packet, /`GET \/orders`/);
  assert.match(packet, /対象ユニット 3 件/);
  assert.equal(JSON.parse(sg(root, 'design', 'claim', '--json')).claimed.length, 2);

  // a design that misses units fails the check; describing them passes
  const tpl = fs.readFileSync(path.join(root, '.spec-gen', 'templates', 'module-design.md'), 'utf8');
  const sections = parseSections(tpl).filter((x) => x.required);
  const doc = (extra) =>
    `---\nmodule: M-001\n---\n\n${sections
      .map((x) => `<!-- sg:section id="${x.id}" required${x.claims ? ' claims' : ''} -->\n## ${x.id}\n\n${x.diagram ? MERMAID : ''}- 【確定】 order routing \`ev:code:orders/routes.js#L1\`\n`)
      .join('\n')}${extra}`;
  const design = path.join(dir, 'design.md');
  fs.writeFileSync(design, doc(''));
  const bad = JSON.parse(sgRaw(root, 'check', 'M-001', '--json').stdout);
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.filter((e) => /is not described/.test(e)).length, 2);
  fs.writeFileSync(design, doc('\n- 【確定】 cancel `ev:code:orders/routes.js#L2` and table `orders` `ev:code:db/schema.sql#L1`\n'));
  const good = JSON.parse(sg(root, 'check', 'M-001', '--json'));
  assert.deepEqual(good.stats.units, { total: 3, covered: 3 });

  // review lifecycle is shared with features (design reviewers: evidence, consistency)
  sg(root, 'design', 'status', 'M-001', 'reviewing');
  for (const r of ['evidence', 'consistency']) {
    fs.writeFileSync(path.join(dir, 'reviews', `${r}-it1.md`), `---\nreviewer: ${r}\niteration: 1\nverdict: pass\nfindings: { critical: 0, major: 0, minor: 0 }\n---\n`);
  }
  assert.equal(JSON.parse(sg(root, 'review', 'summary', 'M-001', '--json')).outcome, 'approved');
  sg(root, 'design', 'status', 'M-001', 'done');

  // catalog gate: every entry unit must be in a feature (or excluded with a reason)
  const cov = () => JSON.parse(sg(root, 'coverage', '--json')).units;
  assert.equal(cov().design.pct, 100);
  fs.writeFileSync(path.join(root, 'sg-workspace', 'survey', 'features.yaml'), 'features:\n  - id: F-001\n    title: Order list\n    evidence: ["ev:code:orders/routes.js#L1"]\n');
  assert.equal(cov().features.covered, 1);
  assert.equal(sgRaw(root, 'coverage', '--gate', 'catalog').status, 1);
  const cancelId = JSON.parse(fs.readFileSync(path.join(root, 'sg-workspace', 'sources', 'code', 'inventory.json'), 'utf8')).units.find((u) => u.name.includes('cancel')).id;
  fs.appendFileSync(path.join(root, 'sg-workspace', 'survey', 'features.yaml'), `  - id: F-002\n    title: Cancel\n    units: [${cancelId}]\n`);
  const scope = path.join(root, 'sg-workspace', 'sources', 'code', 'scope.yaml');
  fs.appendFileSync(scope, '  - paths: ["users/**"]\n    kinds: [route]\n');
  assert.match(sgRaw(root, 'coverage', '--gate', 'catalog').stdout, /reason is required/);
  fs.appendFileSync(scope, '    reason: out of scope for this release\n');
  assert.equal(sgRaw(root, 'coverage', '--gate', 'catalog').status, 0, sgRaw(root, 'coverage', '--gate', 'catalog').stdout);

  // status routes to /sg-plan (design stage) while module designs remain
  for (const st of ['inventory', 'modules', 'modules_approved']) sg(root, 'state', 'set', `design.${st}`, 'done');
  for (const ph of ['init.product', 'init.documents', 'init.code', 'init.site', 'init.templates', 'outline.hypothesis', 'outline.skeleton', 'outline.skeleton_approved']) sg(root, 'state', 'set', ph, 'skipped');
  {
    const n = JSON.parse(sg(root, 'next', '--json'));
    assert.equal(n.command, '/sg-plan', 'M-002 is still drafting');
    assert.equal(n.stage, 'design');
  }

  // site: design section + coverage appendix
  sg(root, 'site', 'init');
  sg(root, 'site', 'sync');
  const docs = path.join(root, 'docs-site', 'src', 'content', 'docs');
  assert.ok(fs.existsSync(path.join(docs, 'design', 'm-001-orders.md')));
  assert.ok(!fs.existsSync(path.join(docs, 'design', 'm-002-users.md')), 'drafts are not published');
  assert.match(fs.readFileSync(path.join(docs, 'appendix', 'coverage.md'), 'utf8'), /詳細設計での記載/);
});

test('next routes human-pending work to the /sg-run judgement mode', () => {
  const done = (keys) => Object.fromEntries(keys.map((k) => [k, 'done']));
  const s = {
    steps: {
      init: done(['product', 'documents', 'code', 'site', 'templates']),
      outline: done(['hypothesis', 'skeleton', 'skeleton_approved']),
      design: done(['inventory', 'modules', 'modules_approved']),
      survey: done(['extract', 'merge', 'coverage_review', 'catalog_approved', 'pages', 'pages_approved']),
    },
    modules: {},
    scaffolded: 2,
    stuck: [],
    features: { identified: 0, planned: 0, approved: 0, 'needs-info': 0, blocked: 1, done: 1 },
    deferredOpen: 1,
  };
  const n = recommend(s);
  assert.equal(n.command, '/sg-run');
  assert.equal(n.args, '--resolve');
  // anything buildable comes first; judgement mode is only entered when nothing can be generated
  assert.equal(recommend({ ...s, features: { ...s.features, approved: 1 } }).args, undefined);
});

test('next picks drift / design / survey for /sg-plan, and plan → approve → build for /sg-run', () => {
  const st = (keys, v = 'done') => Object.fromEntries(keys.map((k) => [k, v]));
  const init = st(['product', 'documents', 'code', 'site', 'templates']);
  const base = { modules: {}, scaffolded: 1, stuck: [], deferredOpen: 0, features: {} };
  const outline = st(['hypothesis', 'skeleton', 'skeleton_approved']);
  const at = (steps, extra = {}) => recommend({ ...base, steps: { init, outline, ...steps }, ...extra });

  // the skeleton of the spec comes first: hypothesis from the documents → 大項目・中項目 → approval
  let n = recommend({ ...base, steps: { init, outline: { hypothesis: 'pending' } } });
  assert.deepEqual([n.command, n.stage, n.step], ['/sg-plan', 'outline', 'hypothesis']);
  n = recommend({ ...base, steps: { init, outline: { hypothesis: 'skipped', skeleton: 'done', skeleton_approved: 'pending' } } });
  assert.deepEqual([n.stage, n.step], ['outline', 'skeleton_approved'], 'the human approves the skeleton before any code is read');

  n = at({ design: { inventory: 'pending' } });
  assert.deepEqual([n.command, n.stage, n.step], ['/sg-plan', 'design', 'inventory']);
  assert.equal(n.resume, false, 'a new step waits for the human');
  n = at({ design: { inventory: 'in-progress' } });
  assert.equal(n.resume, true, 'a step started in an earlier session continues without asking');
  n = at({ design: { inventory: 'done', modules: 'pending' } });
  assert.deepEqual([n.stage, n.step], ['design', 'modules']);
  n = at({ design: st(['inventory', 'modules', 'modules_approved']), survey: { extract: 'pending' } }, { modules: { approved: 1, drafting: 0, reviewing: 0, revising: 0 } });
  assert.deepEqual([n.command, n.stage, n.step], ['/sg-plan', 'design', 'run'], 'module designs still to write');
  assert.equal(n.resume, false, 'the first wave waits for the human');
  n = at({ design: st(['inventory', 'modules', 'modules_approved']), survey: { extract: 'pending' } }, { modules: { approved: 1, drafting: 0, reviewing: 0, revising: 0, done: 2 } });
  assert.equal(n.resume, true, 'later waves continue');
  n = at({ design: st(['inventory', 'modules', 'modules_approved'], 'skipped'), survey: { extract: 'done', merge: 'pending' } });
  assert.deepEqual([n.command, n.stage, n.step], ['/sg-plan', 'survey', 'merge'], 'design skipped → survey');
  const closed = { design: st(['inventory', 'modules', 'modules_approved']), survey: st(['extract', 'merge', 'coverage_review', 'catalog_approved', 'pages', 'pages_approved']) };
  n = at(closed, { features: { identified: 2 } });
  assert.deepEqual([n.command, n.args, n.stage], ['/sg-run', undefined, 'build'], 'a feature without a plan starts with planning inside /sg-run');
  n = at(closed, { features: { planned: 1, identified: 2 } });
  assert.deepEqual([n.command, n.args, n.stage], ['/sg-run', undefined, 'build']);
  n = at(closed, { features: { done: 3 } });
  assert.equal(n.stage, 'publish');
});

/** A spec repo with 2 done modules, F-001 done (cites orders), F-002 approved (cites users), F-003 untouched; all steps closed. */
function driftProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-drift-'));
  const app = path.join(root, 'app');
  writeTree(app, {
    'orders/routes.js': "router.get('/orders', list);\n",
    'users/users.js': "router.get('/users', listUsers);\n",
    'db/schema.sql': 'CREATE TABLE orders (id int);\n',
  });
  sg(root, 'install', '--yes');
  sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', 'app');
  const ws = path.join(root, 'sg-workspace');
  const snap = path.join(ws, 'sources', 'code', 'snapshot.json');
  sg(root, 'code', 'inventory');

  fs.writeFileSync(path.join(ws, 'design', 'modules.yaml'), 'modules:\n  - id: M-001\n    title: Orders\n    slug: orders\n    paths: ["orders/**", "db/**"]\n  - id: M-002\n    title: Users\n    slug: users\n    paths: ["users/**"]\n');
  sg(root, 'design', 'scaffold');
  for (const m of ['M-001', 'M-002']) sg(root, 'design', 'status', m, 'done', '--force');
  fs.writeFileSync(path.join(ws, 'survey', 'features.yaml'), 'features:\n  - id: F-001\n    title: Orders\n  - id: F-002\n    title: Users\n  - id: F-003\n    title: Schema\n');
  sg(root, 'feature', 'scaffold');
  const fdir = (id) => fs.readdirSync(path.join(ws, 'features')).map((d) => path.join(ws, 'features', d)).find((d) => path.basename(d).startsWith(id));
  fs.appendFileSync(path.join(fdir('F-001'), 'plan.md'), '\n## 3. 読むべきコード\n\n- `ev:code:orders/routes.js#L1`\n');
  fs.appendFileSync(path.join(fdir('F-002'), 'plan.md'), '\n## 3. 読むべきコード\n\n- `ev:code:users/users.js`\n');
  sg(root, 'feature', 'status', 'F-001', 'done', '--force');
  sg(root, 'feature', 'status', 'F-002', 'approved', '--force');
  for (const st of ['init.product', 'init.documents', 'init.code', 'init.site', 'init.templates']) sg(root, 'state', 'set', st, 'skipped');
  for (const st of ['outline.hypothesis', 'outline.skeleton', 'outline.skeleton_approved', 'design.inventory', 'design.modules', 'design.modules_approved', 'survey.extract', 'survey.merge', 'survey.coverage_review', 'survey.catalog_approved', 'survey.pages', 'survey.pages_approved']) sg(root, 'state', 'set', st, 'done');

  return { root, app, ws, snap, fdir };
}

test('drift: baseline at first inventory → detect changes → reopen only affected work → baseline moves', () => {
  const { root, app, ws, snap, fdir } = driftProject();
  assert.ok(fs.existsSync(snap), 'first inventory records the baseline');
  assert.equal(JSON.parse(sg(root, 'drift', '--json')).total, 0);
  assert.notEqual(JSON.parse(sg(root, 'next', '--json')).stage, 'drift');

  // change: a new route in orders, a new code file outside every module, users touched
  fs.appendFileSync(path.join(app, 'orders', 'routes.js'), "router.post('/orders/:id/cancel', cancel);\n");
  writeTree(app, { 'billing/pay.js': "router.post('/pay', pay);\n" });
  fs.appendFileSync(path.join(app, 'users', 'users.js'), '// refactor\n');
  const n = JSON.parse(sg(root, 'next', '--json'));
  assert.deepEqual([n.command, n.stage], ['/sg-plan', 'drift']);
  assert.match(sg(root, 'status'), /changed:3 file/);

  const d = JSON.parse(sg(root, 'drift', '--json'));
  assert.deepEqual([d.added, d.changed, d.removed], [1, 2, 0]);
  assert.deepEqual(d.modules.map((m) => m.id).sort(), ['M-001', 'M-002']);
  assert.deepEqual(d.unassigned, ['SRC-001/billing/pay.js']);
  assert.deepEqual(d.features.map((f) => `${f.id}:${f.status}`).sort(), ['F-001:done', 'F-002:approved'], 'F-003 cites nothing that changed');
  assert.equal(d.added_entries.length, 2, 'cancel + pay');
  assert.equal(d.catalog_stale, true);

  const out = JSON.parse(sg(root, 'drift', 'apply', '--json'));
  assert.deepEqual(out.reopened_modules.sort(), ['M-001', 'M-002']);
  assert.deepEqual(out.reopened_features, ['F-001']);
  assert.deepEqual(out.replanned, ['F-002']);
  assert.deepEqual(out.reopened_steps, ['design.modules', 'design.modules_approved', 'survey.coverage_review', 'survey.catalog_approved', 'survey.pages', 'survey.pages_approved']);
  assert.equal(out.followup.inline, false, 'a re-partition goes stage by stage');
  assert.match(out.followup.reason, /partition/);
  const shown = JSON.parse(sg(root, 'feature', 'show', 'F-001', '--json'));
  assert.equal(shown.status, 'revising');
  assert.equal(shown.iteration, 0, 'a drift reopen starts a new review cycle');
  assert.match(fs.readFileSync(path.join(fdir('F-001'), 'drift.md'), 'utf8'), /orders\/routes\.js/);
  assert.ok(!fs.existsSync(path.join(fdir('F-003'), 'drift.md')));
  assert.match(fs.readFileSync(path.join(ws, 'design', 'M-001-orders', 'packet.md'), 'utf8'), /cancel/, 'packets refreshed from the new inventory');

  // baseline moved: no drift; /sg-plan resumes at the reopened design step
  assert.equal(JSON.parse(sg(root, 'drift', '--json')).total, 0);
  const after = JSON.parse(sg(root, 'next', '--json'));
  assert.deepEqual([after.stage, after.step], ['design', 'modules']);

  // drift.md goes away once the item is done again
  sg(root, 'feature', 'status', 'F-001', 'done', '--force');
  assert.ok(!fs.existsSync(path.join(fdir('F-001'), 'drift.md')));

  // a workspace analysed before baselines existed: adopt the current code
  fs.rmSync(snap);
  assert.equal(JSON.parse(sg(root, 'next', '--json')).stage, 'drift');
  assert.match(sg(root, 'drift'), /drift accept/);
  sg(root, 'drift', 'accept');
  assert.ok(fs.existsSync(snap));
  assert.notEqual(JSON.parse(sg(root, 'next', '--json')).stage, 'drift');
});

test('drift follow-up: inline only while the reopened work is small and needs no re-partition', () => {
  const p = { config: { build: { parallel: 3 }, drift: { inline: true, inline_max_documents: 5, inline_max_modules: 0 } } };
  const done = (o = {}) => ({ sources: [], modules: [], steps: [], replanned: [], features: [], ...o });
  assert.deepEqual(followupOf(p, done()).work, [], 'nothing reopened: straight to /sg-run');
  assert.equal(followupOf(p, done()).inline, false);
  assert.equal(followupOf(p, done({ modules: ['M-001', 'M-002', 'M-003'] })).inline, true, 'one wave');
  assert.match(followupOf(p, done({ modules: ['M-001', 'M-002', 'M-003', 'M-004'] })).reason, /4 module designs/);
  assert.match(followupOf(p, done({ sources: Array.from({ length: 6 }, (_, i) => `SRC-${i}`) })).reason, /6 documents/);
  assert.equal(followupOf({ config: { ...p.config, drift: { inline: false } } }, done({ modules: ['M-001'] })).inline, false);
});

test('drift apply --only: reopen just the picked items and steps; validate the list first', () => {
  const { root, app, ws, fdir } = driftProject();
  fs.appendFileSync(path.join(app, 'orders', 'routes.js'), "router.post('/orders/:id/cancel', cancel);\n");
  writeTree(app, { 'billing/pay.js': "router.post('/pay', pay);\n" });
  fs.appendFileSync(path.join(app, 'users', 'users.js'), '// refactor\n');

  // a typo or an item the drift does not touch is rejected before anything is written
  assert.match(sgRaw(root, 'drift', 'apply', '--only', 'F-003').stderr, /not affected by this drift/);
  assert.match(sgRaw(root, 'drift', 'apply', '--only', 'F-999').stderr, /not affected by this drift/);
  assert.match(sgRaw(root, 'drift', 'apply', '--only').stderr, /needs a list/);
  assert.equal(JSON.parse(sg(root, 'drift', '--json')).total, 3, 'nothing applied, baseline unchanged');

  const out = JSON.parse(sg(root, 'drift', 'apply', '--only', 'm-1,F-001,catalog', '--json'));
  assert.deepEqual(out.reopened_modules, ['M-001']);
  assert.deepEqual(out.reopened_features, ['F-001']);
  assert.deepEqual(out.replanned, []);
  assert.deepEqual(out.reopened_steps, ['survey.coverage_review', 'survey.catalog_approved', 'survey.pages', 'survey.pages_approved']);
  assert.deepEqual(out.skipped.sort(), ['F-002', 'M-002', 'modules']);
  assert.deepEqual([out.followup.inline, out.followup.work], [true, ['module designs 1', 'catalog']], 'small: followed up in the drift session');
  assert.deepEqual(out.followup.then_run.revising, ['F-001']);
  assert.equal(JSON.parse(sg(root, 'feature', 'show', 'F-002')).status, 'approved', 'not picked: kept as is');
  assert.ok(!fs.existsSync(path.join(fdir('F-002'), 'drift.md')));
  assert.ok(!fs.existsSync(path.join(ws, 'design', 'M-002-users', 'drift.md')));
  assert.equal(JSON.parse(sg(root, 'state', 'get', 'steps.design.modules')), 'done', 'modules not picked');
  assert.equal(JSON.parse(sg(root, 'drift', '--json')).total, 0, 'the baseline moves past the unpicked part too');
});

test('scope.yaml: an entry with kinds excludes only those units, never the files', () => {
  const scope = {
    exclude: [
      { paths: ['tools/**'], kinds: ['cli'], reason: 'dev tools' },
      { kinds: ['job'], reason: 'batch is out of scope' },
      { paths: ['gen/**'], reason: 'generated' },
      { units: ['U-1234abcd'], reason: 'health check' },
    ],
  };
  const at = (file, kind, id) => ({ root: 'SRC-001', file, ...(kind ? { kind } : {}), ...(id ? { id } : {}) });
  assert.ok(exclusionFor(scope, at('tools/seed.js', 'cli')), 'cli unit under tools/ is excluded');
  assert.equal(exclusionFor(scope, at('tools/seed.js', 'route')), null, 'other kinds under tools/ are not');
  assert.equal(exclusionFor(scope, at('tools/seed.js')), null, 'the file itself is not excluded');
  assert.equal(exclusionFor(scope, at('app/cli.js', 'cli')), null, 'cli outside tools/ is not');
  assert.ok(exclusionFor(scope, at('app/nightly.js', 'job')), 'kinds without paths: that kind everywhere');
  assert.equal(exclusionFor(scope, at('app/nightly.js')), null);
  assert.ok(exclusionFor(scope, at('gen/api.js')), 'paths without kinds: files');
  assert.ok(exclusionFor(scope, at('gen/api.js', 'route')), 'paths without kinds: and their units');
  assert.ok(exclusionFor(scope, at('app/health.js', 'route', 'U-1234abcd')));

  // drift follows the same rule: a change under tools/ counts, one under gen/ does not
  const snap = (files) => ({ roots: { 'SRC-001': Object.fromEntries(files.map(([f, h]) => [f, { size: 1, mtime: 1, hash: h }])) } });
  const d = diffSnapshots(snap([['tools/seed.js', 'a'], ['gen/api.js', 'a']]), snap([['tools/seed.js', 'b'], ['gen/api.js', 'b']]), scope);
  assert.deepEqual(d.changed.map((x) => x.file), ['tools/seed.js']);
});

test('coverage --gate design explains a kinds entry that no longer hides files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-kinds-'));
  writeTree(path.join(root, 'app'), {
    'orders/routes.js': "router.get('/orders', list);\n",
    'tools/seed.js': "program.command('seed');\n",
  });
  sg(root, 'install', '--yes');
  sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', 'app');
  sg(root, 'code', 'inventory');
  fs.writeFileSync(path.join(root, 'sg-workspace', 'design', 'modules.yaml'), 'modules:\n  - id: M-001\n    title: Orders\n    paths: ["orders/**"]\n');
  const scope = path.join(root, 'sg-workspace', 'sources', 'code', 'scope.yaml');
  fs.writeFileSync(scope, 'exclude:\n  - paths: ["tools/**"]\n    kinds: [cli]\n    reason: dev tools\n');
  const bad = sgRaw(root, 'coverage', '--gate', 'design');
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /1 of them match a scope\.yaml entry with `kinds`/);
  fs.writeFileSync(scope, 'exclude:\n  - paths: ["tools/**"]\n    reason: dev tools\n');
  assert.equal(sgRaw(root, 'coverage', '--gate', 'design').status, 0);
});

test('line ranges: touchesRange / shiftLine / parseUnifiedDiff', () => {
  const h = parseUnifiedDiff(['diff --git a/x.js b/x.js', '--- a/x.js', '+++ b/x.js', '@@ -2,0 +3,2 @@', '+a', '+b', '@@ -10 +12 @@', '-old', '+new', '@@ -20,3 +21,0 @@'].join('\n')).get('x.js');
  assert.deepEqual(h.map((x) => [x.oldStart, x.oldCount, x.newStart, x.newCount]), [[2, 0, 3, 2], [10, 1, 12, 1], [20, 3, 21, 0]]);
  assert.equal(touchesRange(h, 1, 2), false, 'insertion right after the range does not touch it');
  assert.equal(touchesRange(h, 2, 3), true, 'insertion inside the range');
  assert.equal(touchesRange(h, 5, 9), false);
  assert.equal(touchesRange(h, 9, 10), true, 'changed line');
  assert.equal(touchesRange(h, 22, 30), true, 'deleted lines');
  assert.equal(shiftLine(h, 1), 1);
  assert.equal(shiftLine(h, 5), 7, '+2 inserted above');
  assert.equal(shiftLine(h, 15), 17);
  assert.equal(shiftLine(h, 30), 29, '+2 -3');
});

test('drift with git: only citations whose lines changed reopen; moved citations are renumbered', (t) => {
  if (spawnSync('git', ['--version']).status !== 0) return t.skip('git not available');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-gitdrift-'));
  const app = path.join(root, 'app');
  writeTree(app, {
    'orders/routes.js': "router.get('/orders', list);\n// helpers\nrouter.post('/orders/:id/cancel', cancel);\nfunction list() {}\nfunction cancel() {}\n",
  });
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...a], { cwd: app, encoding: 'utf8' });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  sg(root, 'install', '--yes');
  sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', 'app');
  sg(root, 'code', 'inventory');
  const ws = path.join(root, 'sg-workspace');
  assert.ok(JSON.parse(fs.readFileSync(path.join(ws, 'sources', 'code', 'snapshot.json'), 'utf8')).git['SRC-001'].head, 'baseline records HEAD');
  fs.writeFileSync(path.join(ws, 'survey', 'features.yaml'), 'features:\n  - id: F-001\n    title: List\n    evidence: [ev:code:orders/routes.js#L1]\n  - id: F-002\n    title: Cancel\n    evidence: [ev:code:orders/routes.js#L3]\n  - id: F-003\n    title: Whole file\n');
  sg(root, 'feature', 'scaffold');
  const fdir = (id) => fs.readdirSync(path.join(ws, 'features')).map((d) => path.join(ws, 'features', d)).find((d) => path.basename(d).startsWith(id));
  fs.appendFileSync(path.join(fdir('F-001'), 'plan.md'), '\n## 3. 読むべきコード\n\n- `ev:code:orders/routes.js#L1`\n');
  fs.appendFileSync(path.join(fdir('F-002'), 'plan.md'), '\n## 3. 読むべきコード\n\n- `ev:code:orders/routes.js#L3-L5`\n');
  fs.appendFileSync(path.join(fdir('F-003'), 'plan.md'), '\n## 3. 読むべきコード\n\n- `ev:code:orders/routes.js`\n');
  for (const id of ['F-001', 'F-002', 'F-003']) sg(root, 'feature', 'status', id, 'done', '--force');

  // change line 1 and insert a line above the cancel route (uncommitted: diff is against the baseline HEAD)
  fs.writeFileSync(path.join(app, 'orders', 'routes.js'), "router.get('/orders', listAll);\n// helpers\n// cancel is idempotent\nrouter.post('/orders/:id/cancel', cancel);\nfunction list() {}\nfunction cancel() {}\n");
  const d = JSON.parse(sg(root, 'drift', '--json'));
  assert.deepEqual(d.level, { 'SRC-001': 'line' });
  assert.deepEqual(d.features.map((f) => f.id).sort(), ['F-001', 'F-003'], 'F-002: its lines only moved; F-003 cites the whole file');
  assert.equal(d.shifted_refs, 2, 'F-002 plan.md + features.yaml');

  const out = JSON.parse(sg(root, 'drift', 'apply', '--json'));
  assert.deepEqual(out.reopened_features.sort(), ['F-001', 'F-003']);
  assert.equal(out.renumbered_citations, 2, 'plan.md of F-002 and features.yaml');
  assert.match(fs.readFileSync(path.join(fdir('F-002'), 'plan.md'), 'utf8'), /`ev:code:orders\/routes\.js#L4-L6`/);
  assert.match(fs.readFileSync(path.join(ws, 'survey', 'features.yaml'), 'utf8'), /ev:code:orders\/routes\.js#L4\]/);
  assert.match(fs.readFileSync(path.join(ws, 'survey', 'features.yaml'), 'utf8'), /ev:code:orders\/routes\.js#L1\]/, 'changed line keeps its number');
  assert.equal(JSON.parse(sg(root, 'feature', 'show', 'F-002')).status, 'done');
  assert.match(fs.readFileSync(path.join(fdir('F-001'), 'drift.md'), 'utf8'), /L1 変更/);

  // the new baseline records the uncommitted file, so the next drift on it falls back to file level
  const base = JSON.parse(fs.readFileSync(path.join(ws, 'sources', 'code', 'snapshot.json'), 'utf8'));
  assert.deepEqual(base.git['SRC-001'].dirty, ['orders/routes.js']);
  fs.appendFileSync(path.join(app, 'orders', 'routes.js'), '// tail\n');
  assert.deepEqual(JSON.parse(sg(root, 'drift', '--json')).features.map((f) => f.id).sort(), ['F-001', 'F-002', 'F-003']);
});

test('document drift: a changed document is re-read; features citing it reopen; the catalog is reviewed again', () => {
  const { root, app, ws, fdir } = driftProject();
  // two documents, read (digested → baseline) and confirmed
  writeTree(path.join(ws, 'inbox', 'design-docs'), { 'orders.md': '# Orders\ncancel within 24h\n', 'users.md': '# Users\n' });
  const add = (title, file) => sg(root, 'source', 'add', '--type', 'design-doc', '--title', title, '--location', `sg-workspace/inbox/design-docs/${file}`).trim().split('\n').at(-1);
  const orders = add('Orders spec', 'orders.md');
  const users = add('Users spec', 'users.md');
  for (const id of [orders, users]) {
    sg(root, 'source', 'set', id, '--status', 'digested');
    sg(root, 'source', 'set', id, '--status', 'confirmed');
  }
  assert.ok(JSON.parse(fs.readFileSync(path.join(ws, 'sources', 'docs-snapshot.json'), 'utf8')).sources[orders], 'digest records the baseline');
  fs.appendFileSync(path.join(fdir('F-002'), 'plan.md'), `\n## 4. 参照する資料\n\n- \`ev:src:${orders}#cancel\`\n`);
  fs.writeFileSync(path.join(ws, 'survey', 'features.yaml'), fs.readFileSync(path.join(ws, 'survey', 'features.yaml'), 'utf8'));
  assert.notEqual(JSON.parse(sg(root, 'next', '--json')).stage, 'drift');

  fs.writeFileSync(path.join(ws, 'inbox', 'design-docs', 'orders.md'), '# Orders\ncancel within 48h\n');
  const n = JSON.parse(sg(root, 'next', '--json'));
  assert.equal(n.stage, 'drift');
  assert.match(n.reason, /資料が 1 件/);

  const d = JSON.parse(sg(root, 'drift', '--json'));
  assert.equal(d.total, 0, 'no code change');
  assert.deepEqual(d.documents.changed.map((x) => x.id), [orders]);
  assert.deepEqual(d.features.map((f) => `${f.id}:${f.sources.join('+')}`), [`F-002:${orders}`]);
  assert.equal(d.catalog_stale, true);

  assert.match(sgRaw(root, 'drift', 'apply', '--only', users).stderr, /not affected/);
  const out = JSON.parse(sg(root, 'drift', 'apply', '--json'));
  assert.deepEqual(out.reread_sources, [orders]);
  assert.deepEqual([out.followup.inline, out.followup.documents], [true, [orders]]);
  assert.deepEqual(out.replanned, ['F-002']);
  assert.deepEqual(out.reopened_steps, ['init.documents', 'survey.coverage_review', 'survey.catalog_approved', 'survey.pages', 'survey.pages_approved']);
  assert.equal(JSON.parse(sg(root, 'source', 'show', orders)).status, 'registered');
  assert.match(fs.readFileSync(path.join(fdir('F-002'), 'drift.md'), 'utf8'), new RegExp(`\\| ${orders} \\| design-doc \\| Orders spec`));
  assert.match(fs.readFileSync(path.join(ws, 'survey', 'drift.md'), 'utf8'), /Orders spec/);
  assert.deepEqual([JSON.parse(sg(root, 'next', '--json')).command, JSON.parse(sg(root, 'next', '--json')).step], ['/sg-init', 'documents'], 'the document is re-read first');

  // re-reading records the new baseline; approving the catalog again clears the survey note
  sg(root, 'source', 'set', orders, '--status', 'digested');
  assert.equal(JSON.parse(sg(root, 'drift', '--json')).documents.changed.length, 0);
  sg(root, 'state', 'set', 'init.documents', 'done');
  sg(root, 'state', 'set', 'survey.catalog_approved', 'done');
  assert.ok(!fs.existsSync(path.join(ws, 'survey', 'drift.md')));

  // documents read before baselines existed are adopted by accept
  fs.rmSync(path.join(ws, 'sources', 'docs-snapshot.json'));
  assert.equal(JSON.parse(sg(root, 'drift', '--json')).documents.untracked.length, 2);
  assert.equal(JSON.parse(sg(root, 'next', '--json')).stage, 'drift');
  sg(root, 'drift', 'accept');
  assert.equal(JSON.parse(sg(root, 'drift', '--json')).documents.untracked.length, 0);
});

/** driftProject with an outline (A-01 orders / A-02 users) whose nodes cite two documents, all approved. */
function outlineDriftProject() {
  const pr = driftProject();
  const { root, ws } = pr;
  writeTree(path.join(ws, 'inbox', 'design-docs'), { 'orders.md': '# Orders\ncancel within 24h\n', 'users.md': '# Users\n' });
  const add = (title, file) => sg(root, 'source', 'add', '--type', 'design-doc', '--title', title, '--location', `sg-workspace/inbox/design-docs/${file}`).trim().split('\n').at(-1);
  const orders = add('Orders spec', 'orders.md');
  const users = add('Users spec', 'users.md');
  for (const id of [orders, users]) {
    sg(root, 'source', 'set', id, '--status', 'digested');
    sg(root, 'source', 'set', id, '--status', 'confirmed');
  }
  fs.writeFileSync(path.join(ws, 'outline', 'outline.yaml'), [
    'areas:',
    '  - id: A-01',
    '    title: 注文',
    '    summary: 注文',
    `    evidence: [ev:src:${orders}#orders]`,
    '    groups:',
    `      - { id: A-01-01, title: 注文受付, summary: 注文する, evidence: [ev:src:${orders}#cancel] }`,
    '      - { id: A-01-02, title: スキーマ, summary: データ }',
    '  - id: A-02',
    '    title: 会員',
    '    summary: 会員',
    `    evidence: [ev:src:${users}]`,
    '    groups:',
    '      - { id: A-02-01, title: 会員一覧, summary: 一覧 }',
  ].join('\n'));
  const cat = path.join(ws, 'survey', 'features.yaml');
  fs.writeFileSync(cat, 'features:\n  - { id: F-001, title: Orders, outline: A-01-01 }\n  - { id: F-002, title: Users, outline: A-02-01 }\n  - { id: F-003, title: Schema, outline: A-01-02 }\n');
  sg(root, 'outline', 'approve');
  return { ...pr, orders, users, cat, outline: path.join(ws, 'outline', 'outline.yaml') };
}

test('outline drift: a changed document the skeleton cites reopens the skeleton review before the catalog', () => {
  const { root, ws, orders, users, outline } = outlineDriftProject();
  assert.equal(JSON.parse(sg(root, 'next', '--json')).stage, 'build');
  assert.equal(JSON.parse(sg(root, 'status', '--json')).outline_health.review, false);

  fs.writeFileSync(path.join(ws, 'inbox', 'design-docs', 'orders.md'), '# Orders\ncancel within 48h\nreturns\n');
  const d = JSON.parse(sg(root, 'drift', '--json'));
  assert.deepEqual(d.outline.map((x) => `${x.id}:${x.sources.join('+')}`), [`A-01:${orders}`, `A-01-01:${orders}`], 'only the nodes citing the changed document');
  assert.match(sg(root, 'drift'), /outline\s+2 node\(s\) cite a changed document/);

  // --only: the outline can be left out (the baseline moves past it), or picked alone
  const out = JSON.parse(sg(root, 'drift', 'apply', '--json'));
  assert.deepEqual(out.reopened_steps, ['init.documents', 'outline.hypothesis', 'outline.skeleton_approved', 'survey.coverage_review', 'survey.catalog_approved', 'survey.pages', 'survey.pages_approved']);
  assert.equal(out.followup.inline, false, 'the skeleton needs its own review session');
  assert.equal(out.followup.outline, true);
  assert.match(out.followup.reason, /outline/);
  const note = fs.readFileSync(path.join(ws, 'outline', 'drift.md'), 'utf8');
  assert.match(note, new RegExp(`\\| A-01-01 \\| 中項目 \\| 注文受付 \\| ${orders} \\|`));
  assert.ok(!note.includes(users));

  // documents are re-read first, then the outline stage (hypothesis), before the catalog
  sg(root, 'source', 'set', orders, '--status', 'digested');
  sg(root, 'state', 'set', 'init.documents', 'done');
  let n = JSON.parse(sg(root, 'next', '--json'));
  assert.deepEqual([n.stage, n.step], ['outline', 'hypothesis']);
  sg(root, 'state', 'set', 'outline.hypothesis', 'done');
  assert.match(sg(root, 'status', '--plan'), /\| 骨子 \| 骨子の承認 \| ◀ 骨子の承認 \|/);

  // the reviewed skeleton gains a 中項目 the catalog has not filled yet: approvable as a skeleton, not as a catalog
  fs.writeFileSync(outline, fs.readFileSync(outline, 'utf8').replace('      - { id: A-01-02,', '      - { id: A-01-03, title: 返品, summary: 返品する, origin: docs }\n      - { id: A-01-02,'));
  assert.match(sgRaw(root, 'outline', 'approve').stderr, /A-01-03 返品: no feature/);
  assert.equal(sgRaw(root, 'outline', 'approve', '--skeleton').status, 0);
  sg(root, 'state', 'set', 'outline.skeleton_approved', 'done');
  assert.ok(!fs.existsSync(path.join(ws, 'outline', 'drift.md')), 'the note goes once the skeleton is approved again');
  n = JSON.parse(sg(root, 'next', '--json'));
  assert.deepEqual([n.stage, n.step], ['survey', 'coverage_review']);
});

test('outline drift: --only picks or leaves the skeleton review', () => {
  const { root, ws, orders, users } = outlineDriftProject();
  assert.match(sgRaw(root, 'drift', 'apply', '--only', 'outline').stderr, /--only outline: nothing to reopen/);
  fs.writeFileSync(path.join(ws, 'inbox', 'design-docs', 'users.md'), '# Users\nadmins too\n');
  const out = JSON.parse(sg(root, 'drift', 'apply', '--only', `${users},catalog`, '--json'));
  assert.ok(!out.reopened_steps.some((x) => x.startsWith('outline.')));
  assert.ok(out.skipped.includes('outline'));
  assert.ok(!fs.existsSync(path.join(ws, 'outline', 'drift.md')));
  assert.ok(orders);
});

test('outline health: after the catalog approval, structure DWs and unapproved changes call for a review beside /sg-run; placement errors stop it', () => {
  const { root, cat, outline } = outlineDriftProject();
  // a structure finding from a spec writer: /sg-run keeps building, the review is offered beside it
  sg(root, 'defer', 'add', '--type', 'structure', '--title', 'F-003 belongs to its own 大項目', '--feature', 'F-003', '--by', 'sg-spec-writer');
  let n = JSON.parse(sg(root, 'next', '--json'));
  assert.equal(n.command, '/sg-run');
  assert.deepEqual([n.also.command, n.also.args, n.also.stage, n.also.step], ['/sg-plan', 'outline review', 'outline', 'review']);
  assert.match(n.also.reason, /structure DW）1 件/);
  assert.match(sg(root, 'status', '--plan'), /\| 骨子 \| 骨子の見直し（指摘 1） \| ◀ 骨子の見直し（指摘 1） \|/);

  // an edit without approval counts too
  fs.writeFileSync(outline, fs.readFileSync(outline, 'utf8').replace('title: 会員一覧', 'title: 会員の一覧'));
  assert.equal(JSON.parse(sg(root, 'status', '--json')).outline_health.changes, 1);

  // a feature outside the skeleton holds up the build
  fs.writeFileSync(cat, fs.readFileSync(cat, 'utf8').replace('outline: A-01-02', 'outline: A-09-01'));
  n = JSON.parse(sg(root, 'next', '--json'));
  assert.deepEqual([n.command, n.args], ['/sg-plan', 'outline review']);
  assert.match(n.reason, /検査エラー 2 件/);
  fs.writeFileSync(cat, fs.readFileSync(cat, 'utf8').replace('outline: A-09-01', 'outline: A-01-02'));

  // an outline.yaml that does not parse is a check error too, not a crash of status / next
  const good = fs.readFileSync(outline, 'utf8');
  fs.writeFileSync(outline, 'areas: [\n  - bad: : :\n');
  n = JSON.parse(sg(root, 'next', '--json'));
  assert.deepEqual([n.command, n.args], ['/sg-plan', 'outline review']);
  assert.match(JSON.parse(sg(root, 'status', '--json')).outline_health.error, /^outline\.yaml: /);
  fs.writeFileSync(outline, good);

  // nothing left to build: the review comes before the overviews and the open decisions
  for (const id of ['F-002', 'F-003']) sg(root, 'feature', 'status', id, 'needs-info', '--force');
  n = JSON.parse(sg(root, 'next', '--json'));
  assert.deepEqual([n.command, n.args], ['/sg-plan', 'outline review']);

  // decided and approved: healthy again
  sg(root, 'defer', 'resolve', 'DW-001', '--resolution', 'kept in A-01');
  sg(root, 'outline', 'approve');
  assert.equal(JSON.parse(sg(root, 'status', '--json')).outline_health.review, false);
  assert.notEqual(JSON.parse(sg(root, 'next', '--json')).args, 'outline review');
});

test('loop: headless runs while there is something to build, then stops for human work', () => {
  const { root, fdir } = driftProject();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-fake-claude-'));
  const fake = path.join(dir, 'claude');
  fs.writeFileSync(
    fake,
    `#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
const [flag, prompt] = process.argv.slice(2);
if (flag !== '-p' || !prompt.includes('--headless')) { console.log(JSON.stringify({ is_error: true, result: 'bad prompt' })); process.exit(1); }
if (!process.env.FAKE_NOOP) {
  const sg = (...a) => execFileSync('node', [${JSON.stringify(BIN)}, ...a], { encoding: 'utf8' });
  for (const f of JSON.parse(sg('feature', 'claim', '--limit', '1', '--json')).claimed) sg('feature', 'status', f.id, 'done', '--force');
}
console.log(JSON.stringify({ type: 'result', is_error: false, total_cost_usd: 0.5, session_id: 's-1', result: 'wave done' }));
`,
  );
  fs.chmodSync(fake, 0o755);
  const loop = (env = {}, ...a) => spawnSync('node', [BIN, 'loop', '--claude', fake, '--json', ...a], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });

  // dry run: shows the command, launches nothing
  const dry = spawnSync('node', [BIN, 'loop', '--claude', fake, '--parallel', '2', '--dry-run'], { cwd: root, encoding: 'utf8' });
  assert.match(dry.stdout, /would run: .*claude -p "\/sg-run 2 --headless" --output-format json/);
  assert.ok(!fs.existsSync(path.join(root, 'sg-workspace', 'sessions', 'loop.jsonl')));

  // a run that changes nothing stops the loop with a failure
  const stuck = loop({ FAKE_NOOP: '1' });
  assert.equal(stuck.status, 1);
  assert.match(JSON.parse(stuck.stdout).stop, /changed nothing/);

  // F-002 is approved; F-003's plan waits for approval (next says /sg-run) — that must not stop the loop.
  // One run builds F-002; then nothing is buildable → stop, pointing at the approval
  sg(root, 'feature', 'status', 'F-003', 'planned', '--force');
  assert.equal(JSON.parse(sg(root, 'next', '--json')).stage, 'build');
  const r = loop();
  assert.equal(r.status, 0, r.stderr);
  const sum = JSON.parse(r.stdout);
  assert.match(r.stderr, /\[loop\] run 1: \/sg-run 3 --headless/);
  assert.equal(sum.runs, 1);
  assert.equal(sum.cost_usd, 0.5);
  assert.match(sum.stop, /nothing left to build headless — next: \/sg-run \(/);
  assert.equal(JSON.parse(sg(root, 'feature', 'show', 'F-002')).status, 'done');
  const recs = fs.readFileSync(path.join(root, 'sg-workspace', 'sessions', 'loop.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(recs.length, 2, 'the no-progress run and the real one');
  assert.deepEqual(recs[1].changes, ['F-002 approved#0→done#0']);
  assert.match(fs.readFileSync(path.join(root, 'sg-workspace', 'sessions', 'log.md'), 'utf8'), /loop: runs=1/);
  assert.ok(!fs.existsSync(path.join(root, 'sg-workspace', '.locks', 'loop.pid')), 'lock released');

  // limits: nothing is launched past max runs (F-002 back in progress; lease 0 = nobody else is on it)
  const custom = path.join(root, '.spec-gen', 'custom', 'config.yaml');
  fs.writeFileSync(custom, 'build:\n  lease_minutes: 0\n');
  sg(root, 'feature', 'status', 'F-002', 'revising', '--force');
  const capped = loop({}, '--max-runs', '0');
  assert.match(JSON.parse(capped.stdout).stop, /max runs/, capped.stderr);

  // a reopened feature can be built at once; one that someone else is on (claimed within the lease) is not taken: nothing to build
  fs.writeFileSync(custom, 'build:\n  lease_minutes: 30\n');
  assert.match(JSON.parse(loop({}, '--max-runs', '0').stdout).stop, /max runs/, 'just reopened: waiting, not in progress');
  sg(root, 'feature', 'claim', 'F-002');
  assert.match(JSON.parse(loop().stdout).stop, /1 feature\(s\) in progress in another session/);

  // pending drift comes first even though something is buildable
  writeTree(path.join(root, 'app'), { 'orders/routes.js': "router.get('/orders', changed);\n" });
  const first = loop();
  assert.equal(first.status, 0);
  assert.match(JSON.parse(first.stdout).stop, /human work comes first — next: \/sg-plan/);
});

test('token estimates and read-only shell permissions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-tok-'));
  sg(root, 'install', '--yes', '--dir', root);
  const settings = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8'));
  assert.ok(settings.permissions.allow.includes('Bash(grep *)'), 'standard level allows read-only shell');
  assert.ok(!settings.permissions.allow.some((r) => /Bash\((rm|mv|sed|curl)\b/.test(r)), 'nothing destructive');
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-tok-'));
  sg(root2, 'install', '--yes', '--dir', root2, '--permissions', 'minimal');
  const s2 = JSON.parse(fs.readFileSync(path.join(root2, '.claude', 'settings.json'), 'utf8'));
  assert.ok(!s2.permissions.allow.includes('Bash(grep *)'));
  assert.equal(estimateTokens('abcdefgh'), 2);
  assert.equal(estimateTokens('日本語'), 2);
  assert.equal(fmtTokens(12_400), '約 12k');
});

test('page similarity: pairing is best-first and one capture matches one document image', () => {
  assert.equal(hamming('0101', '0111'), 1);
  assert.equal(similarity('0000', '0000'), 1);
  assert.equal(verdict(0.95, 0.01), 'close');
  assert.equal(verdict(0.95, 0.5), 'differs', 'same look but a very different shape is not "close"');
  const bits = (n) => n.toString(2).padStart(64, '0');
  const docs = [{ name: 'a.png', hash: bits(255), w: 100, h: 100 }, { name: 'b.png', hash: bits(65535), w: 100, h: 100 }];
  const shots = [{ name: 's1.png', hash: bits(65535), w: 100, h: 100 }];
  const r = pairImages(docs, shots);
  assert.equal(r.pairs.length, 1);
  assert.equal(r.pairs[0].doc, 'b.png');
  assert.deepEqual(r.unmatched_docs, ['a.png']);
});

test('pages: pages.yaml → scaffold → check (surface-specific sections, screenshots) → site with images and backlinks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-pages-'));
  fs.mkdirSync(path.join(root, 'app'));
  fs.writeFileSync(path.join(root, 'app', 'cancel.py'), '@app.route("/cancel")\ndef cancel(o):\n    return 1\n');
  sg(root, 'install', '--yes', '--name', 'T');
  sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', 'app');
  const ws = path.join(root, 'sg-workspace');
  fs.writeFileSync(path.join(ws, 'survey', 'features.yaml'), 'features:\n  - id: F-001\n    title: Cancel\n    slug: cancel\n    priority: P1\n  - id: F-002\n    title: Export\n    slug: export\n    priority: P2\n');
  sg(root, 'feature', 'scaffold');

  // errors: unknown feature, a feature on no page
  fs.writeFileSync(path.join(ws, 'survey', 'pages.yaml'), 'pages:\n  - id: P-001\n    title: Cancel screen\n    slug: cancel\n    surface: screen\n    route: /cancel\n    summary: cancel an order\n    features: [F-009]\n');
  const bad = sgRaw(root, 'page', 'check');
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /F-009 is not in features.yaml/);
  assert.match(bad.stdout, /F-002 is on no page/);

  fs.writeFileSync(
    path.join(ws, 'survey', 'pages.yaml'),
    'pages:\n  - id: P-001\n    title: Cancel screen\n    slug: cancel\n    surface: screen\n    route: /cancel\n    summary: cancel an order\n    features: [F-001]\n  - id: P-002\n    title: Export API\n    slug: export-api\n    surface: api\n    route: /api/export\n    external_spec: code\n    summary: export orders\n    features: [F-002]\n',
  );
  sg(root, 'page', 'scaffold');
  const dir1 = path.join(ws, 'pages', 'P-001-cancel');
  const dir2 = path.join(ws, 'pages', 'P-002-export-api');
  assert.ok(fs.existsSync(path.join(dir1, 'page.md')) && fs.existsSync(path.join(dir2, 'page.md')));
  // screen page without any screenshot fails the page check (require_screenshots)
  assert.match(sgRaw(root, 'page', 'check').stdout, /P-001: screen page has no screenshot/);

  // a screen page: needs screenshots / elements / flows; claims carry labels and evidence
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  fs.mkdirSync(path.join(dir1, 'shots'), { recursive: true });
  fs.writeFileSync(path.join(dir1, 'shots', 'initial.png'), png);
  const claim = '- 【確定】 the cancel route exists `ev:code:cancel.py#L1-L2`\n';
  const sec = (id, extra, body) => `<!-- sg:section id="${id}"${extra} -->\n## ${id}\n\n${body}\n`;
  const doc = (inner) => `---\npage: P-001\n---\n\n${inner}`;
  const screen = [sec('overview', ' required', 'Cancel an order.'), sec('screenshots', '', '![initial](shots/initial.png)'), sec('elements', ' claims', claim + '- 【確定】 initial state `ev:run:shot:initial.png`'), sec('flows', ' claims', claim), sec('features', ' required', '- F-001')].join('\n');
  fs.writeFileSync(path.join(dir1, 'page.md'), doc(screen));
  assert.equal(sgRaw(root, 'check', 'P-001').status, 0, sgRaw(root, 'check', 'P-001').stdout);
  fs.writeFileSync(path.join(dir1, 'page.md'), doc(screen.replace('shots/initial.png', 'shots/missing.png')));
  assert.match(sgRaw(root, 'check', 'P-001').stdout, /shots\/missing\.png does not exist/);
  fs.writeFileSync(path.join(dir1, 'page.md'), doc(screen.replace('overview', 'overview').replace(/<!-- sg:section id="flows"[\s\S]*?(?=<!-- sg:section id="features")/, '')));
  assert.match(sgRaw(root, 'check', 'P-001').stdout, /missing required section "flows"/);
  fs.writeFileSync(path.join(dir1, 'page.md'), doc(screen));

  // an interface page needs the interface section instead
  const api = [sec('overview', ' required', 'Export orders as CSV.'), sec('features', ' required', '- F-002')].join('\n');
  fs.writeFileSync(path.join(dir2, 'page.md'), `---\npage: P-002\n---\n\n${api}`);
  assert.match(sgRaw(root, 'check', 'P-002').stdout, /missing required section "interface"/);

  // the unit-coverage rule: the /cancel route belongs to a page through F-001's evidence or the page's units
  assert.match(sgRaw(root, 'page', 'check').stdout + sg(root, 'page', 'list'), /P-001/);

  // capture without Playwright / base URL explains itself
  const cap = sgRaw(root, 'page', 'capture', 'P-001', '--base-url', 'http://localhost:1');
  assert.notEqual(cap.status, 0);
  assert.match(cap.stderr + cap.stdout, /Playwright|playwright/);

  // site: pages first, images copied, links to features
  fs.writeFileSync(path.join(dir2, 'page.md'), `---\npage: P-002\n---\n\n${api.replace('<!-- sg:section id="features"', sec('interface', ' claims', claim) + '\n<!-- sg:section id="features"')}`);
  sg(root, 'site', 'init');
  sg(root, 'site', 'sync');
  const docs = path.join(root, 'docs-site', 'src', 'content', 'docs');
  const pageMd = fs.readFileSync(path.join(docs, 'pages', 'p-001-cancel.md'), 'utf8');
  assert.match(pageMd, /!\[initial\]\(\/sg-pages\/P-001-cancel\/initial\.png\)/);
  assert.match(pageMd, /機能仕様へのリンク[\s\S]*\/features\/f-001-cancel\//);
  assert.ok(fs.existsSync(path.join(root, 'docs-site', 'public', 'sg-pages', 'P-001-cancel', 'initial.png')));
  assert.match(fs.readFileSync(path.join(docs, 'pages', 'index.md'), 'utf8'), /Cancel screen/);
  const site = JSON.parse(fs.readFileSync(path.join(root, 'docs-site', 'sg-site.json'), 'utf8'));
  assert.equal(site.sidebar.findIndex((x) => x.label === '画面・インターフェース') < site.sidebar.findIndex((x) => x.label === '機能仕様'), true);
});

test('bash guard: prompt-prone shell is sent back inside sg-* subagents only; install registers the hook once', () => {
  for (const ok of [
    'npx spec-gen check F-001 2>&1 | head -30',
    'grep -rnE "a|b$" /repo/src 2>/dev/null',
    "npx spec-gen defer add --type question --title 'a > b for $x; sed' --by sg-planner",
    'ls /repo\ncat /repo/a.txt # for $x',
    'find /repo -name "*.ts"',
  ]) assert.equal(inspectCommand(ok), null, ok);
  for (const bad of [
    'for f in a b; do cat $f; done', 'cat "$f"', 'ls $(pwd)', 'echo `pwd`', 'cd /r && sed -n 1,5p a', 'ls | xargs cat', 'cat > a.md <<EOF\nx\nEOF',
    'echo x >> a', 'ls &> out', 'ls > /dev/nullx', 'python3 -c "1"', 'FOO=1 node x.js', '/usr/bin/awk 1 a', 'find . -delete', '(for f in *; do ls; done)',
  ]) assert.match(inspectCommand(bad) ?? '', /spec-gen: not run/, bad);

  const hook = (input) => spawnSync(process.execPath, [BIN, 'hook', 'bash'], { input, encoding: 'utf8' });
  const call = (agent_type) => JSON.stringify({ agent_type, tool_input: { command: 'sed -n 1p a' } });
  assert.equal(JSON.parse(hook(call('sg-planner')).stdout).hookSpecificOutput.permissionDecision, 'deny');
  for (const input of [call(undefined), call('general-purpose'), 'not json']) {
    const r = hook(input);
    assert.deepEqual([r.status, r.stdout], [0, ''], input);
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-guard-'));
  fs.mkdirSync(path.join(root, '.claude'));
  const file = path.join(root, '.claude', 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'mine' }] }] } }));
  sg(root, 'install', '--yes', '--dir', root);
  sg(root, 'install', '--yes', '--dir', root);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).hooks.PreToolUse.map((h) => h.matcher), ['Edit', 'Bash']);

  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-src-'));
  sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', outside);
  const local = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.local.json'), 'utf8')).permissions;
  assert.deepEqual(local.additionalDirectories, [outside]);
  assert.ok(local.deny.some((r) => r.startsWith('Edit(//')));
});

test('planTable lists remaining planning work and marks where /sg-plan starts', () => {
  const done = { product: 'done', documents: 'done', code: 'done', site: 'done', templates: 'done' };
  const design = { inventory: 'done', modules: 'done', modules_approved: 'pending' };
  const outline = { hypothesis: 'done', skeleton: 'done', skeleton_approved: 'done' };
  const features = Object.fromEntries(FEATURE_STATUSES.map((k) => [k, 0]));
  const base = { steps: { init: done, outline, design, survey: {} }, features, modules: { total: 0, ...features }, scaffolded: 0, stuck: [], deferredOpen: 0, drift: null };

  const rows = planTable(base).split('\n');
  assert.equal(rows.length, 4);
  assert.match(rows[2], /^\| 詳細設計 \| 分割の承認 → 設計書の作成 \| ◀ 分割の承認 \|$/);
  assert.match(rows[3], /^\| 機能一覧 \| 機能の抽出 → .* \|  \|$/);

  // per-feature plans belong to /sg-run: nothing left for /sg-plan once the catalog is approved
  const all = (phase) => Object.fromEntries(Object.keys(phase).map((k) => [k, 'done']));
  const survey = all({ extract: 1, merge: 1, coverage_review: 1, catalog_approved: 1, pages: 1, pages_approved: 1 });
  const planned = { ...base, steps: { init: done, outline, design: all(design), survey }, scaffolded: 3, features: { ...features, identified: 1, planned: 2 } };
  assert.equal(planTable(planned), '/sg-plan の残り作業はありません。');

  // pages left beside the build: /sg-plan starts there, marked with ◀
  const besideBuild = { ...planned, steps: { ...planned.steps, survey: { ...survey, pages: 'pending', pages_approved: 'pending' } } };
  assert.match(planTable(besideBuild), /\| 機能一覧 \| ページ整理 → ページの承認 \| ◀ ページ整理 \|/);
});

test('pages never block /sg-run or the loop: next shows them as also, and as the main step once nothing is buildable', () => {
  const st = (keys, v = 'done') => Object.fromEntries(keys.map((k) => [k, v]));
  const steps = {
    init: st(['product', 'documents', 'code', 'site', 'templates']),
    outline: st(['hypothesis', 'skeleton', 'skeleton_approved']),
    design: st(['inventory', 'modules', 'modules_approved']),
    survey: { ...st(['extract', 'merge', 'coverage_review', 'catalog_approved']), pages: 'pending', pages_approved: 'pending' },
  };
  const base = { steps, modules: {}, scaffolded: 2, stuck: [], deferredOpen: 1, features: { identified: 2 } };

  let n = recommend(base);
  assert.deepEqual([n.command, n.stage], ['/sg-run', 'build'], 'unplanned features are built while pages are open');
  assert.deepEqual([n.also.command, n.also.args, n.also.step], ['/sg-plan', 'survey pages', 'pages']);

  n = recommend({ ...base, features: { done: 2 } });
  assert.deepEqual([n.command, n.stage, n.step], ['/sg-plan', 'survey', 'pages'], 'nothing to build: pages before --resolve and publish');
  n = recommend({ ...base, steps: { ...steps, survey: { ...steps.survey, pages: 'done' } }, features: { approved: 1 } });
  assert.equal(n.also.step, 'pages_approved');

  // the catalog itself still blocks: pages are only beside the build once it is approved
  n = recommend({ ...base, steps: { ...steps, survey: { ...steps.survey, catalog_approved: 'pending' } } });
  assert.deepEqual([n.command, n.stage, n.step], ['/sg-plan', 'survey', 'catalog_approved']);
  assert.equal(n.also, undefined);

  // skipped pages: no also, straight to /sg-run
  n = recommend({ ...base, steps: { ...steps, survey: { ...steps.survey, pages: 'skipped', pages_approved: 'skipped' } } });
  assert.equal(n.also, undefined);

  // approving the catalog advances the phase to build even though pages are open
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-side-'));
  sg(root, 'install', '--yes', '--name', 'T');
  for (const [ph, keys] of Object.entries({ init: Object.keys(steps.init), outline: Object.keys(steps.outline), design: Object.keys(steps.design), survey: ['extract', 'merge', 'coverage_review', 'catalog_approved'] })) {
    for (const k of keys) sg(root, 'state', 'set', `${ph}.${k}`, ph === 'design' ? 'skipped' : 'done', ...(ph === 'design' ? ['--force'] : []));
  }
  assert.equal(JSON.parse(sg(root, 'state', 'get')).phase, 'build');
});

test('plan approval: auto by default; small clean plans need no plan review; the rest wait for a human', () => {
  assert.equal(DEFAULT_CONFIG.plan.approval, 'auto');
  assert.equal(DEFAULT_CONFIG.plan.review, 'auto');
  const root = buildFixture(3);
  for (const id of ['F-001', 'F-002', 'F-003']) sg(root, 'feature', 'status', id, 'planned');
  const plan = (id) => path.join(root, 'sg-workspace', 'features', fs.readdirSync(path.join(root, 'sg-workspace', 'features')).find((d) => d.startsWith(id)), 'plan.md');
  const fill = (id, extra = '') =>
    fs.writeFileSync(plan(id), fs.readFileSync(plan(id), 'utf8').replace('- `ev:code:...`', '- `ev:code:cancel.py#L1-L4` 本体').replace('- `ev:src:SRC-xxx#...`', '- なし') + extra);
  fill('F-001'); // small: one file, no module → no review needed
  fill('F-002', '\n関連: M-001, M-002\n'); // two modules → needs a plan review
  // F-003 stays a template (check fails)
  const rows = JSON.parse(sg(root, 'review', 'plans', '--json'));
  assert.deepEqual(rows.map((r) => [r.id, r.review_needed]), [['F-001', false], ['F-002', true], ['F-003', true]]);
  const out = JSON.parse(sg(root, 'review', 'plans', '--approve-clean', '--json'));
  assert.deepEqual(out.approved, ['F-001']);
  assert.deepEqual(out.left.map((l) => l.id), ['F-002', 'F-003'], 'plan review missing / check errors → a human');
  assert.match(sg(root, 'review', 'plans', '--sheet'), /\| F-002 F2 \|[\s\S]*なし（未実施）/);

  // plan.review: true reviews every plan
  fs.writeFileSync(path.join(root, '.spec-gen', 'custom', 'config.yaml'), 'plan:\n  review: true\n');
  sg(root, 'feature', 'status', 'F-001', 'planned');
  assert.equal(JSON.parse(sg(root, 'review', 'plans', '--json')).find((r) => r.id === 'F-001').review_needed, true);
});

test('check --plan estimates the reading list in tokens; over budget is OVERSIZE and never auto-approved', () => {
  const root = buildFixture(1);
  sg(root, 'feature', 'status', 'F-001', 'planned');
  const dir = path.join(root, 'sg-workspace', 'features', fs.readdirSync(path.join(root, 'sg-workspace', 'features')).find((d) => d.startsWith('F-001')));
  const plan = fs.readFileSync(path.join(dir, 'plan.md'), 'utf8');
  const filled = plan.replace('- `ev:code:...`', '- `ev:code:cancel.py#L1-L2`\n- `ev:code:cancel.py`');
  fs.writeFileSync(path.join(dir, 'plan.md'), filled);
  const r = JSON.parse(sgRaw(root, 'check', 'F-001', '--plan', '--json').stdout);
  assert.ok(r.stats.read_tokens > 0, 'tokens are estimated from the files');
  const cfg = path.join(root, '.spec-gen', 'custom', 'config.yaml');
  fs.writeFileSync(cfg, `${fs.existsSync(cfg) ? fs.readFileSync(cfg, 'utf8') : ''}\nplan:\n  max_read_tokens: 5\n`);
  const over = JSON.parse(sgRaw(root, 'check', 'F-001', '--plan', '--json').stdout);
  assert.ok(over.warnings.some((w) => /tokens/.test(w)), 'warns and proposes a split');
  const rows = JSON.parse(sg(root, 'review', 'plans', '--json'));
  assert.equal(rows[0].oversize, true);
  assert.deepEqual(JSON.parse(sg(root, 'review', 'plans', '--approve-clean', '--json')).approved, []);
});

test('catalog: large extracts are merged in shards; document rows follow their ev:src anchors; merge finds what to settle', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-catalog-'));
  sg(root, 'install', '--yes', '--name', 'T');
  const ws = path.join(root, 'sg-workspace');
  const ex = path.join(ws, 'survey', 'extracts');
  const extract = (lens, rows) =>
    `---\nlens: ${lens}\n---\n\n# 機能抽出: ${lens}\n\n| # | 機能名（見つけた名前） | 概要 | カテゴリ案 | 根拠（ev:src / ev:code） | 備考 |\n|---|---|---|---|---|---|\n${rows.map((r, i) => `| ${i + 1} | ${r} |`).join('\n')}\n`;
  writeTree(ex, {
    'code-a.md': extract('code-a', ['注文取消 | 出荷前の取消 | 注文 | `ev:code:orders/cancel.py#L1` U-00000001 `ev:src:SRC-001#cancel` | ']),
    'code-b.md': extract('code-b', ['返金 | 取消後の返金 | 決済 | `ev:code:pay/refund.py#L1` U-00000002 `ev:src:SRC-001#refund` | ']),
    'functional-spec.md': extract('functional-spec', [
      '注文の取消 | 利用者が取り消す | 注文 | `ev:src:SRC-001#cancel` | ',
      '返金処理 | 返金する | 決済 | `ev:src:SRC-001#refund` | ',
      'ポイント移行 | 旧ポイントの移行 | 会員 | `ev:src:SRC-001#legacy-points` | ',
    ]),
    'README.md': 'skip log\n',
  });

  // small extracts: one integrator
  assert.equal(JSON.parse(sg(root, 'catalog', 'plan', '--json')).mode, 'single');

  fs.writeFileSync(path.join(root, '.spec-gen', 'custom', 'config.yaml'), 'survey:\n  merge_max_tokens: 1\n');
  const plan = JSON.parse(sg(root, 'catalog', 'plan', '--json'));
  assert.equal(plan.mode, 'sharded');
  assert.deepEqual(plan.shards.map((s) => [s.id, s.kind, s.doc_rows]), [['part-01', 'code', 1], ['part-02', 'code', 1], ['docs-01', 'docs', 1]]);
  const parts = path.join(ws, 'survey', 'catalog-parts');
  assert.match(fs.readFileSync(path.join(parts, 'part-01.input.md'), 'utf8'), /注文の取消/, 'the row citing #cancel goes with code-a');
  assert.doesNotMatch(fs.readFileSync(path.join(parts, 'part-01.input.md'), 'utf8'), /返金処理/);
  assert.match(fs.readFileSync(path.join(parts, 'docs-01.input.md'), 'utf8'), /ポイント移行/, 'rows no code shard cites: docs shard');

  fs.writeFileSync(path.join(parts, 'part-01.yaml'), 'features:\n  - title: 注文取消\n    category: 注文\n    basis: both\n    units: [U-00000001]\n    evidence: [ev:src:SRC-001#cancel]\n');
  fs.writeFileSync(path.join(parts, 'part-02.yaml'), 'features:\n  - title: 返金\n    category: 決済\n    basis: both\n    units: [U-00000002]\n    evidence: [ev:src:SRC-001#refund]\n  - title: 注文 取消\n    units: [U-00000001]\n');
  assert.match(sgRaw(root, 'catalog', 'merge').stderr, /not written yet: docs-01/);
  fs.writeFileSync(path.join(parts, 'docs-01.yaml'), 'features: []\n');

  const m = JSON.parse(sg(root, 'catalog', 'merge', '--json'));
  assert.equal(m.features, 3);
  assert.deepEqual(m.duplicates, [{ a: 'F-001', b: 'F-003', why: ['同じ入口 U-00000001', '同じ名前「注文取消」'] }]);
  assert.equal(m.unmatched_doc_rows, 1);
  const cand = fs.readFileSync(path.join(ws, 'survey', 'merge-candidates.md'), 'utf8');
  assert.match(cand, /\| F-001 \| F-003 \|/);
  assert.match(cand, /ポイント移行/);
  const cat = fs.readFileSync(path.join(ws, 'survey', 'features.yaml'), 'utf8');
  assert.match(cat, /id: F-002[\s\S]*title: 返金/);

  // once the catalog exists the merge is incremental, and scaffolded features are never re-merged
  assert.match(JSON.parse(sg(root, 'catalog', 'plan', '--json')).reason, /incrementally/);
  sg(root, 'feature', 'scaffold');
  assert.match(sgRaw(root, 'catalog', 'merge').stderr, /already scaffolded/);
});

test('install update: config.yaml keeps only the interview answers, so new defaults reach old workspaces', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-upd-'));
  sg(root, 'install', '--yes', '--dir', root, '--name', 'Old');
  const cfg = path.join(root, '.spec-gen', 'config.yaml');
  // An older version wrote every default here, including the old manual approval.
  fs.writeFileSync(cfg, 'project:\n  name: Old\ncommunication_language: en\ndocument_language: en\npaths:\n  workspace: ws2\n  site: site\npermissions:\n  level: minimal\nbuild:\n  parallel: 2\nplan:\n  approval: manual\n');
  sg(root, 'install', '--yes', '--dir', root);
  const text = fs.readFileSync(cfg, 'utf8');
  assert.match(text, /approval: auto/);
  assert.doesNotMatch(text, /approval: manual/);
  assert.match(text, /name: Old/);
  assert.match(text, /workspace: ws2/);
  assert.match(text, /level: minimal/);
  assert.match(text, /parallel: 2/);
  assert.match(text, /communication_language: en/);
});

test('reviewers: by priority, passes carried over within a cycle (evidence always reruns), evidence only after drift', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-rev-'));
  fs.mkdirSync(path.join(root, 'app'));
  fs.writeFileSync(path.join(root, 'app', 'cancel.py'), 'def cancel(o):\n    return 1\n');
  sg(root, 'install', '--yes');
  sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', 'app');
  fs.writeFileSync(path.join(root, 'sg-workspace', 'survey', 'features.yaml'),
    'features:\n  - id: F-001\n    title: A\n    slug: a\n    priority: P1\n  - id: F-002\n    title: B\n    slug: b\n    priority: P3\n');
  sg(root, 'feature', 'scaffold');
  const status = (id, s) => sg(root, 'feature', 'status', id, s);
  const summary = (id) => JSON.parse(sg(root, 'review', 'summary', id, '--json'));
  const write = (dir, r, it, verdict) => fs.writeFileSync(path.join(dir, 'reviews', `${r}-it${it}.md`),
    `---\nreviewer: ${r}\niteration: ${it}\nverdict: ${verdict}\nfindings: { critical: 0, major: ${verdict === 'pass' ? 0 : 1}, minor: 0 }\n---\n`);
  for (const id of ['F-001', 'F-002']) {
    status(id, 'planned');
    status(id, 'approved');
    sg(root, 'feature', 'claim', id);
  }
  const d1 = path.join(root, 'sg-workspace', 'features', 'F-001-a');
  const d2 = path.join(root, 'sg-workspace', 'features', 'F-002-b');
  for (const d of [d1, d2]) fs.writeFileSync(path.join(d, 'spec.md'), '---\n---\n\n- 【確定】 x `ev:code:cancel.py#L2`\n');

  status('F-001', 'reviewing');
  status('F-002', 'reviewing');
  assert.deepEqual(summary('F-001').missing, ['evidence', 'completeness', 'consistency']);
  assert.deepEqual(summary('F-002').missing, ['evidence', 'completeness'], 'P3 skips consistency');
  assert.equal(summary('F-002').basis, 'plan', 'scaffold wrote the P3 reviewers into the plan');

  // iteration 1: completeness fails, the others pass → iteration 2 reruns completeness and evidence only
  write(d1, 'evidence', 1, 'pass');
  write(d1, 'completeness', 1, 'fail');
  write(d1, 'consistency', 1, 'pass');
  assert.equal(summary('F-001').outcome, 'changes-requested');
  status('F-001', 'revising');
  status('F-001', 'reviewing');
  let s = summary('F-001');
  assert.deepEqual(s.missing, ['evidence', 'completeness']);
  assert.equal(s.reviews.find((r) => r.reviewer === 'consistency').carried_from, 1);
  write(d1, 'evidence', 2, 'pass');
  write(d1, 'completeness', 2, 'pass');
  assert.equal(summary('F-001').outcome, 'approved');
  status('F-001', 'done');

  // reopened by drift: a new cycle reviewed by evidence only
  fs.writeFileSync(path.join(d1, 'drift.md'), '# drift\n');
  status('F-001', 'revising');
  status('F-001', 'reviewing');
  s = summary('F-001');
  assert.equal(s.basis, 'drift');
  assert.deepEqual(s.missing, ['evidence']);
  write(d1, 'evidence', 1, 'pass');
  assert.equal(summary('F-001').outcome, 'approved');
  status('F-001', 'done');
  assert.ok(!fs.existsSync(path.join(d1, 'drift.md')));
});

test('self-check: docs may only name shipped skills and existing CLI commands', async () => {
  const { referenceProblems } = await import('../src/commands/doctor.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-ref-'));
  fs.mkdirSync(path.join(root, 'docs'));
  fs.writeFileSync(path.join(root, 'README.md'), 'Run /sg-run, then /sg-nope. Files live in `.claude/skills/sg-run/` and Edit(/sg-workspace/**); /sg-xxx is any skill.\n');
  fs.writeFileSync(path.join(root, 'docs', 'a.md'), '`npx spec-gen next --json` and `spec-gen frobnicate` and npx spec-gen status\n');
  assert.deepEqual(referenceProblems(['sg-run'], root).sort(), [
    'README.md: unknown skill /sg-nope',
    'docs/a.md: unknown CLI command spec-gen frobnicate',
  ]);
});

test('self-check: the APM package follows package.json', async () => {
  const { apmProblems } = await import('../src/commands/doctor.js');
  assert.deepEqual(apmProblems(), []);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-apm-'));
  const repo = path.join(path.dirname(BIN), '..');
  fs.cpSync(path.join(repo, '.apm'), path.join(root, '.apm'), { recursive: true });
  fs.copyFileSync(path.join(repo, 'apm.yml'), path.join(root, 'apm.yml'));
  fs.writeFileSync(path.join(root, 'package.json'), '{"version":"99.0.0"}');
  const problems = apmProblems(root);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /apm\.yml: version/);
  assert.match(problems[1], /every version must be 99\.0\.0/);
});

// ---------------------------------------------------------------- outline (骨子) → fill → roll-up

test('check: diagram sections need a Mermaid diagram (required always, optional unless 該当なし)', async () => {
  const { checkDiagrams } = await import('../src/commands/check.js');
  const tpl = parseSections('<!-- sg:section id="flow" required diagram -->\n## f\n<!-- sg:section id="states" diagram claims -->\n## s\n');
  assert.equal(tpl[0].diagram, true);
  const run = (doc) => {
    const errors = [];
    checkDiagrams(tpl, parseSections(doc), { errors, stats: {} });
    return errors;
  };
  const flow = (body) => `<!-- sg:section id="flow" required diagram -->\n## f\n${body}\n`;
  const states = (body) => `<!-- sg:section id="states" diagram claims -->\n## s\n${body}\n`;
  assert.match(run(flow('利用者が申請する') + states('- 該当なし（状態を持たない）'))[0], /"flow" needs a Mermaid diagram/);
  assert.deepEqual(run(flow(MERMAID) + states('- 該当なし（状態を持たない）')), []);
  assert.match(run(flow(MERMAID) + states('- 【確定】 申請 → 承認 `ev:code:a#L1`'))[0], /"states" needs a Mermaid diagram/);
});

test('outline: skeleton → placement gate → diff since approval → summary by 中項目 → plan header', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-outline-'));
  sg(root, 'install', '--yes', '--name', 'T');
  const ws = path.join(root, 'sg-workspace');
  const outline = path.join(ws, 'outline', 'outline.yaml');
  fs.writeFileSync(outline, [
    'areas:',
    '  - id: A-01',
    '    title: 会員',
    '    summary: 会員の登録と認証',
    '    groups:',
    '      - { id: A-01-01, title: 会員登録, summary: 登録と退会 }',
    '      - { id: A-01-02, title: ログイン, summary: ログインとログアウト }',
    '  - id: A-02',
    '    title: 注文',
    '    summary: 注文の受付から取消まで',
    '    groups:',
    '      - { id: A-02-01, title: 注文受付, summary: 注文する }',
  ].join('\n'));
  assert.equal(sgRaw(root, 'outline', 'check').status, 0, sgRaw(root, 'outline', 'check').stdout);
  sg(root, 'outline', 'approve');

  // the catalog fills the skeleton: unplaced features and empty 中項目 fail the gate
  const cat = path.join(ws, 'survey', 'features.yaml');
  fs.writeFileSync(cat, 'features:\n  - { id: F-001, title: 登録, outline: A-01-01 }\n  - { id: F-002, title: 注文, outline: A-02-01 }\n  - { id: F-003, title: 管理画面 }\n');
  let r = JSON.parse(sgRaw(root, 'outline', 'check', '--json').stdout);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /F-003 .*no 中項目/.test(e)));
  assert.ok(r.errors.some((e) => /A-01-02 ログイン: no feature/.test(e)));
  assert.equal(sgRaw(root, 'outline', 'approve').status, 1, 'an inconsistent outline cannot be approved');

  // the code reshapes the skeleton: a new 中項目 from code, the undocumented-in-code one dropped with a reason
  fs.writeFileSync(outline, fs.readFileSync(outline, 'utf8')
    .replace('{ id: A-01-02, title: ログイン, summary: ログインとログアウト }', '{ id: A-01-02, title: ログイン, summary: ログインとログアウト, out_of_scope: true, note: SSO に移行済み }')
    .replace('      - { id: A-02-01, title: 注文受付, summary: 注文する }', '      - { id: A-02-01, title: 注文受付, summary: 注文する }\n      - { id: A-02-02, title: 管理, summary: 管理者の操作, origin: code }'));
  fs.writeFileSync(cat, fs.readFileSync(cat, 'utf8').replace('title: 管理画面 }', 'title: 管理画面, outline: A-02-02 }'));
  r = JSON.parse(sgRaw(root, 'outline', 'check', '--json').stdout);
  assert.equal(r.ok, true, r.errors.join('\n'));
  const d = JSON.parse(sg(root, 'outline', 'diff', '--json'));
  assert.deepEqual(d.added.map((x) => x.id), ['A-02-02']);
  assert.deepEqual(d.removed.map((x) => [x.id, x.note]), [['A-01-02', 'SSO に移行済み']]);
  const s = sg(root, 'outline', 'summary');
  assert.match(s, /flowchart TB/);
  assert.match(s, /追加 A-02-02 管理（由来: code）/);
  assert.match(sg(root, 'outline', 'diagram', 'A-02'), /F-003/);

  // the catalog summary and the plans speak in the outline's terms
  const fsum = sg(root, 'feature', 'summary');
  assert.match(fsum, /\| 大項目 > 中項目 \|/);
  assert.match(fsum, /A-02 注文 > A-02-02 管理/);
  sg(root, 'feature', 'scaffold');
  const plan = fs.readFileSync(path.join(ws, 'features', fs.readdirSync(path.join(ws, 'features')).find((x) => x.startsWith('F-003')), 'plan.md'), 'utf8');
  assert.match(plan, /位置づけ（骨子の大項目 > 中項目）: A-02 注文 > A-02-02 管理/);
  assert.deepEqual(JSON.parse(sg(root, 'feature', 'list', '--json')).map((f) => f.category), ['会員', '注文', '注文']);
  assert.match(validateCatalog({ features: [{ id: 'F-001', title: 'x', outline: 'A-01' }] })[0], /must name a 中項目/);
});

test('roll-up: a 大項目 overview is due once its features are done; review + stamp; stale when a child changes; then the system', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-rollup-'));
  sg(root, 'install', '--yes', '--name', 'T');
  const ws = path.join(root, 'sg-workspace');
  fs.writeFileSync(path.join(ws, 'outline', 'outline.yaml'), 'areas:\n  - id: A-01\n    title: 注文\n    slug: order\n    summary: 注文\n    groups:\n      - { id: A-01-01, title: 注文受付, summary: 注文する }\n  - id: A-02\n    title: 会員\n    summary: 会員\n    groups:\n      - { id: A-02-01, title: 登録, summary: 登録 }\n');
  fs.writeFileSync(path.join(ws, 'survey', 'features.yaml'), 'features:\n  - { id: F-001, title: 注文, outline: A-01-01 }\n  - { id: F-002, title: 登録, outline: A-02-01 }\n');
  sg(root, 'feature', 'scaffold');
  for (const st of ['init.product', 'init.documents', 'init.code', 'init.site', 'init.templates', 'outline.hypothesis', 'outline.skeleton', 'outline.skeleton_approved', 'design.modules', 'design.modules_approved', 'survey.extract', 'survey.merge', 'survey.coverage_review', 'survey.catalog_approved', 'survey.pages', 'survey.pages_approved']) sg(root, 'state', 'set', st, 'skipped');
  sg(root, 'state', 'set', 'design.inventory', 'skipped');
  const fdir = (id) => path.join(ws, 'features', fs.readdirSync(path.join(ws, 'features')).find((x) => x.startsWith(id)));
  fs.writeFileSync(path.join(fdir('F-001'), 'spec.md'), '---\nfeature: F-001\n---\n<!-- sg:section id="overview" required -->\n## 1\n注文を受け付ける\n');
  sg(root, 'feature', 'status', 'F-001', 'done', '--force');

  let st = JSON.parse(sg(root, 'outline', 'status', '--json'));
  assert.deepEqual(st.areas.map((a) => [a.id, a.state]), [['A-01', 'ready'], ['A-02', 'waiting']]);
  assert.deepEqual(st.pending, ['A-01']);
  // building comes first; once nothing is buildable the overview is next
  sg(root, 'feature', 'status', 'F-002', 'planned', '--force');
  assert.equal(JSON.parse(sg(root, 'next', '--json')).args, undefined);
  sg(root, 'feature', 'status', 'F-002', 'needs-info', '--force');
  let n = JSON.parse(sg(root, 'next', '--json'));
  assert.deepEqual([n.command, n.args, n.mode], ['/sg-run', '--overview', 'overview']);

  // the packet carries the children's summaries; the check wants diagrams and every child by ID
  sg(root, 'outline', 'packet', 'A-01');
  const dir = path.join(ws, 'outline', 'A-01-order');
  assert.match(fs.readFileSync(path.join(dir, 'packet.md'), 'utf8'), /注文を受け付ける/);
  const ov = path.join(dir, 'overview.md');
  const sections = parseSections(fs.readFileSync(path.join(root, '.spec-gen', 'templates', 'area-overview.md'), 'utf8')).filter((x) => x.required);
  const body = (withIds) => `---\narea: A-01\n---\n${sections.map((x) => `<!-- sg:section id="${x.id}" required${x.diagram ? ' diagram' : ''} -->\n## ${x.id}\n\n${x.diagram ? MERMAID : ''}${withIds ? 'A-01-01 注文受付: F-001 注文' : '注文を扱う'}\n`).join('\n')}`;
  fs.writeFileSync(ov, body(false));
  const bad = JSON.parse(sgRaw(root, 'outline', 'check', 'A-01', '--json').stdout);
  assert.ok(bad.errors.some((e) => /F-001 .*not mentioned/.test(e)));
  fs.writeFileSync(ov, body(true));
  assert.equal(sgRaw(root, 'outline', 'check', 'A-01').status, 0, sgRaw(root, 'outline', 'check', 'A-01').stdout);
  assert.equal(sgRaw(root, 'outline', 'stamp', 'A-01').status, 1, 'no review yet');
  fs.writeFileSync(path.join(dir, 'review.md'), '---\nverdict: pass\n---\n');
  sg(root, 'outline', 'stamp', 'A-01');
  st = JSON.parse(sg(root, 'outline', 'status', '--json'));
  assert.equal(st.areas[0].state, 'current');

  // a child spec changes → the overview is stale again
  fs.appendFileSync(path.join(fdir('F-001'), 'spec.md'), '取消もできる\n');
  st = JSON.parse(sg(root, 'outline', 'status', '--json'));
  assert.equal(st.areas[0].state, 'stale');
  assert.equal(st.root.state, 'waiting', 'the system overview waits for every 大項目');

  // site: specs under 大項目 → 中項目, the 大項目 page from the overview, the feature page knows its place
  sg(root, 'site', 'init');
  sg(root, 'site', 'sync');
  const docs = path.join(root, 'docs-site', 'src', 'content', 'docs');
  const site = JSON.parse(fs.readFileSync(path.join(root, 'docs-site', 'sg-site.json'), 'utf8'));
  const featuresSection = site.sidebar.find((x) => x.label === '機能仕様');
  assert.deepEqual(featuresSection.items.slice(1).map((x) => x.label), ['A-01 注文', 'A-02 会員']);
  assert.equal(featuresSection.items[1].items[1].label, 'A-01-01 注文受付');
  assert.match(fs.readFileSync(path.join(docs, 'features', 'a-01-order.md'), 'utf8'), /F-001 注文/);
  assert.match(fs.readFileSync(path.join(docs, 'features', 'a-02-a-02.md'), 'utf8'), /概要書はまだありません[\s\S]*flowchart TB/);
  assert.match(fs.readFileSync(path.join(docs, 'features', path.basename(fdir('F-001')).toLowerCase() + '.md'), 'utf8'), /位置づけ: \[A-01 注文\]/);
  assert.match(fs.readFileSync(path.join(docs, 'features', 'index.md'), 'utf8'), /flowchart TB/);
});

test('design export: fixed-column tables become design.json and design/index.json', async () => {
  const { sectionItems } = await import('../src/lib/designdata.js');
  const items = sectionItems('| ユニット | 種別 | 入口 | 処理の概要 | 中項目 | 確度・根拠 |\n|---|---|---|---|---|---|\n| U-1234abcd | route | `GET /orders` | 一覧 | A-01-01 | 【確定】 `ev:code:orders.js#L1` |\n', DEFAULT_CONFIG.labels);
  assert.equal(items.length, 1);
  assert.equal(items[0].row['入口'], '`GET /orders`');
  assert.deepEqual([items[0].label, items[0].units, items[0].outline, items[0].refs], ['confirmed', ['U-1234abcd'], ['A-01-01'], ['ev:code:orders.js#L1']]);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-export-'));
  sg(root, 'install', '--yes', '--name', 'T');
  const ws = path.join(root, 'sg-workspace');
  fs.writeFileSync(path.join(ws, 'design', 'modules.yaml'), 'modules:\n  - { id: M-001, title: Orders, slug: orders, paths: ["orders/**"], outline: [A-01-01] }\n  - { id: M-002, title: Users, slug: users, paths: ["users/**"] }\n');
  sg(root, 'design', 'scaffold');
  const mdir = path.join(ws, 'design', fs.readdirSync(path.join(ws, 'design')).find((x) => x.startsWith('M-001')));
  assert.match(fs.readFileSync(path.join(mdir, 'packet.md'), 'utf8'), /関係する中項目（modules.yaml の outline）: A-01-01/);
  fs.writeFileSync(path.join(mdir, 'design.md'), [
    '---', 'module: M-001', '---',
    '<!-- sg:section id="overview" required -->', '## 1', '注文を扱う。', '',
    '<!-- sg:section id="data" required claims -->', '## 5',
    '| データ | 種別 | 操作 (C/R/U/D) | 主な項目・制約 | 確度・根拠 |', '|---|---|---|---|---|',
    '| `orders` | テーブル | CRU | id | 【確定】 `ev:code:db.sql#L1` |', '',
    '<!-- sg:section id="dependencies" required claims -->', '## 7',
    '| 依存先 | 種別 | 用途 | 確度・根拠 |', '|---|---|---|---|',
    '| M-002 | モジュール | 会員の参照 | 【推定】 `ev:code:orders.js#L3` |', '',
  ].join('\n'));
  sg(root, 'design', 'export');
  const idx = JSON.parse(fs.readFileSync(path.join(ws, 'design', 'index.json'), 'utf8'));
  assert.deepEqual(idx.modules.map((m) => [m.id, m.outline, m.summary]), [['M-001', ['A-01-01'], '注文を扱う。']]);
  assert.equal(idx.tables.orders[0].module, 'M-001');
  assert.deepEqual(idx.dependencies.map((e) => [e.from, e.to]), [['M-001', 'M-002']]);
  assert.ok(fs.existsSync(path.join(mdir, 'design.json')));
});

test('reopened features are taken at once, by one session only', async () => {
  const root = buildFixture(1);
  sg(root, 'feature', 'claim');
  assert.equal(JSON.parse(sg(root, 'feature', 'claim', 'F-001', '--json')).skipped[0].active, true, 'in progress elsewhere');
  sg(root, 'feature', 'status', 'F-001', 'done', '--force');
  sg(root, 'feature', 'status', 'F-001', 'revising', '--note', 'DEC-001');
  const ready = () => JSON.parse(sg(root, 'feature', 'ready', '--for', 'resume', '--skip-active', '--json')).map((f) => f.id);
  assert.deepEqual(ready(), ['F-001'], 'a decision reopened it: nobody is on it');

  const { execFile } = await import('node:child_process');
  const claim = () => new Promise((res) => execFile('node', [BIN, 'feature', 'claim', 'F-001', '--json'], { cwd: root, encoding: 'utf8' }, (_e, so) => res(JSON.parse(so))));
  const r = await Promise.all([claim(), claim(), claim()]);
  assert.deepEqual(r.flatMap((x) => x.claimed.map((f) => [f.id, f.resumed])), [['F-001', 'revising']]);
  assert.deepEqual(ready(), []);

  // the claim ends with the next status change: an ordinary revision is active, a second reopening waits again
  sg(root, 'feature', 'status', 'F-001', 'reviewing');
  sg(root, 'feature', 'status', 'F-001', 'revising');
  assert.deepEqual(ready(), []);
  sg(root, 'feature', 'status', 'F-001', 'done', '--force');
  sg(root, 'feature', 'status', 'F-001', 'revising');
  assert.deepEqual(ready(), ['F-001']);
});

test('overview packets list open DWs that the specs cite, even when the DW names no feature', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-packet-'));
  sg(root, 'install', '--yes', '--name', 'T');
  const ws = path.join(root, 'sg-workspace');
  fs.writeFileSync(path.join(ws, 'outline', 'outline.yaml'), 'areas:\n  - id: A-01\n    title: Orders\n    slug: orders\n    groups:\n      - { id: A-01-01, title: Ordering }\n  - id: A-02\n    title: Members\n    slug: members\n    groups:\n      - { id: A-02-01, title: Login }\n');
  fs.writeFileSync(path.join(ws, 'survey', 'features.yaml'), 'features:\n  - { id: F-001, title: Order, slug: order, outline: A-01-01 }\n  - { id: F-002, title: Log in, slug: login, outline: A-02-01 }\n');
  sg(root, 'feature', 'scaffold');
  for (const t of ['limit 3 or 5?', 'old question', 'uncited']) sg(root, 'defer', 'add', '--title', t);
  sg(root, 'defer', 'resolve', 'DW-002', '--resolution', 'ok');
  fs.writeFileSync(path.join(ws, 'features', 'F-001-order', 'spec.md'), '---\nfeature: F-001\n---\n- DW-001, DW-002\n');
  const packet = (id, ...f) => {
    sg(root, 'outline', 'packet', id);
    return fs.readFileSync(path.join(ws, 'outline', ...f), 'utf8');
  };
  assert.match(packet('A-01', 'A-01-orders', 'packet.md'), /- DW-001 \[question\] limit 3 or 5\?（F-001）\n$/);
  assert.match(packet('A-02', 'A-02-members', 'packet.md'), /DW）\n\n- なし\n$/);
  const all = packet('root', 'overview-packet.md');
  assert.match(all, /- DW-001 .*（F-001）\n- DW-003 \[question\] uncited\n$/);
});

test('check: table rows need as many cells as their header', async () => {
  const { checkTables } = await import('../src/commands/check.js');
  const run = (body) => {
    const errors = [];
    checkTables(body, 3, errors);
    return errors;
  };
  const head = '| a | b | c |\n|---|:-:|--:|\n';
  assert.deepEqual(run(`${head}| 1 | | 3 |\n| \`x \\| y\` | 2 | 3\n\n| one | two |\n|---|---|\n| 1 | 2 |\n`), []);
  assert.deepEqual(run(`\`\`\`\n${head}| 1 |\n\`\`\`\n<!-- ${head}| 1 | -->\n| not a table\n| 1 | 2 |\n`), []);
  const bad = run(`text\n${head}| 1 | 2 |\n| \`x | y\` | 2 | 3 |\n`);
  assert.equal(bad.length, 2);
  assert.match(bad[0], /^L7: table row has 2 cell\(s\), its header has 3/);
  assert.match(bad[1], /^L8: table row has 4/);
});
