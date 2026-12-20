import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { claimKind, meaningfulLines, parseSections } from '../src/commands/check.js';
import { langCode } from '../src/commands/site.js';
import { localeProblems } from '../src/commands/doctor.js';
import { LABELS, localeOf } from '../src/lib/locale.js';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'spec-gen.js');
const sg = (cwd, ...args) => execFileSync('node', [BIN, ...args], { cwd, encoding: 'utf8' });
const sgRaw = (cwd, ...args) => spawnSync('node', [BIN, ...args], { cwd, encoding: 'utf8' });
const read = (...f) => fs.readFileSync(path.join(...f), 'utf8');
const JAPANESE = /[\u3000-\u30ff\u4e00-\u9fff\uff01-\uffef]/;
const MERMAID = '```mermaid\nflowchart TB\n    A --> B\n```\n\n';

function japaneseIn(root, dir = root, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) japaneseIn(root, f, out);
    else read(f).split('\n').forEach((l, i) => JAPANESE.test(l) && out.push(`${path.relative(root, f)}:${i + 1} ${l.trim().slice(0, 100)}`));
  }
  return out;
}

test('locale: Japanese gets the Japanese set, every other language the English one', () => {
  assert.deepEqual(['日本語', 'Japanese', 'ja', 'ja-JP'].map(localeOf), ['ja', 'ja', 'ja', 'ja']);
  assert.deepEqual(['English', 'French', 'Javanese', '中文', undefined].map(localeOf), ['en', 'en', 'en', 'en', 'en']);
  assert.deepEqual(['日本語', 'English', 'French', 'pt-BR', 'German (Switzerland)'].map(langCode), ['ja', 'en', 'fr', 'pt-BR', 'de']);
});

test('labels: the built-in labels of every language count besides the configured ones', () => {
  assert.equal(claimKind('- [Confirmed] x', LABELS.en), 'confirmed');
  assert.equal(claimKind('- 【推定】 x', LABELS.en), 'inferred');
  assert.equal(claimKind('- [Unknown] x', LABELS.ja), 'gap');
  assert.equal(claimKind('- <ok> x', { confirmed: '<ok>', inferred: '<maybe>', gap: '<?>' }), 'confirmed');
  assert.equal(claimKind('- x', LABELS.en), null);
});

test('guidance left from a template is no content, in either language; ordinary brackets are', () => {
  assert.deepEqual(meaningfulLines('（この機能が何をするか）\n- （条件）\n(TODO: what it does (in short))\n- (TODO: conditions)\n'), []);
  assert.deepEqual(meaningfulLines('- (optional) sends a mail\n(see F-001)'), ['- (optional) sends a mail', '(see F-001)']);
});

test('self-check: the English set has the structure of the Japanese one and leaves no Japanese', () => {
  assert.deepEqual(localeProblems('en'), []);
});

test('end-to-end in English: nothing Japanese in installed files, workspace, site or status', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-en-'));
  const code = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-en-code-'));
  fs.mkdirSync(path.join(code, 'orders'));
  fs.mkdirSync(path.join(code, 'misc'));
  fs.writeFileSync(path.join(code, 'orders', 'cancel.py'), '@app.route("/orders/cancel")\ndef cancel(o):\n    if o.shipped:\n        raise ValueError()\n    o.status = "cancelled"\n');
  fs.writeFileSync(path.join(code, 'misc', 'x.py'), '@app.route("/x")\ndef x():\n    pass\n');
  sg(root, 'install', '--yes', '--name', 'Shop', '--lang', 'English');
  const ws = path.join(root, 'sg-workspace');
  assert.deepEqual(YAML.parse(read(root, '.spec-gen', 'config.yaml')).labels, LABELS.en);
  assert.match(sg(root, 'next'), /init phase, next: interview about the product/);

  sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', code);
  sg(root, 'code', 'scan', code, '--id', 'SRC-001');
  sg(root, 'code', 'inventory');
  fs.writeFileSync(path.join(ws, 'outline', 'outline.yaml'), 'areas:\n  - id: A-01\n    title: Orders\n    slug: orders\n    summary: Orders\n    groups:\n      - { id: A-01-01, title: Cancelling, summary: Cancel, includes: all, excludes: none }\n  - id: A-02\n    title: Members\n    summary: Members\n    groups:\n      - { id: A-02-01, title: Login, summary: Login }\n');
  sg(root, 'outline', 'approve');
  fs.writeFileSync(path.join(ws, 'design', 'modules.yaml'), 'modules:\n  - { id: M-001, title: Orders, slug: orders, paths: ["orders/**"], outline: [A-01-01] }\n');
  sg(root, 'design', 'scaffold');
  fs.writeFileSync(path.join(ws, 'survey', 'features.yaml'), 'features:\n  - { id: F-001, title: Cancel an order, slug: cancel, outline: A-01-01, basis: both }\n  - { id: F-002, title: Log in, slug: login, outline: A-02-01, basis: docs-only }\n');
  sg(root, 'feature', 'scaffold');
  sg(root, 'coverage');

  // the template as it is fails; filled in with English labels it passes
  const dir = path.join(ws, 'features', 'F-001-cancel');
  const tpl = read(root, '.spec-gen', 'templates', 'feature-spec.md');
  fs.writeFileSync(path.join(dir, 'spec.md'), tpl.replaceAll('{{feature.id}}', 'F-001').replace(/\{\{[^}]+\}\}/g, 'x'));
  const raw = sgRaw(root, 'check', 'F-001');
  assert.equal(raw.status, 1);
  assert.match(raw.stdout, /template guidance left[^\n]*N\/A \(reason\)/);
  const spec = (label) => `---\nfeature: F-001\n---\n\n${parseSections(tpl).filter((s) => s.required)
    .map((s) => `<!-- sg:section id="${s.id}" required${s.claims ? ' claims' : ''} -->\n## ${s.id}\n\n${s.diagram ? MERMAID : ''}- ${label} shipped orders cannot be cancelled \`ev:code:orders/cancel.py#L3-L4\`\n`).join('\n')}`;
  fs.writeFileSync(path.join(dir, 'spec.md'), spec('[Confirmed]'));
  assert.equal(sgRaw(root, 'check', 'F-001', '--bundle').status, 0, sgRaw(root, 'check', 'F-001').stdout);

  sg(root, 'feature', 'status', 'F-002', 'planned');
  sg(root, 'feature', 'status', 'F-001', 'done', '--force');
  sg(root, 'outline', 'packet', 'A-01');
  sg(root, 'outline', 'packet', 'root');
  sg(root, 'defer', 'add', '--title', 'refund?', '--feature', 'F-001');
  sg(root, 'site', 'init');
  sg(root, 'site', 'sync', '--include-drafts');
  const docs = path.join(root, 'docs-site', 'src', 'content', 'docs');
  assert.match(read(docs, 'features', 'f-001-cancel.md'), /> Position: \[A-01 Orders\]/);
  assert.match(read(docs, 'guide', 'how-to-read.md'), /\*\*\[Confirmed\]\*\*/);
  const site = JSON.parse(read(root, 'docs-site', 'sg-site.json'));
  assert.equal(site.lang, 'en');
  assert.deepEqual(site.sidebar.map((s) => s.label), ['Introduction', 'Product overview', 'Screens and interfaces', 'Module designs (system structure)', 'Feature specs', 'Appendix']);

  // changed code: the drift notes
  sg(root, 'drift', 'accept');
  fs.appendFileSync(path.join(code, 'orders', 'cancel.py'), '\n@app.route("/orders/new")\ndef new():\n    pass\n');
  fs.writeFileSync(path.join(code, 'orders', 'cancel.py'), read(code, 'orders', 'cancel.py').replace('"cancelled"', '"canceled"'));
  sg(root, 'drift', 'apply');
  const notes = fs.readdirSync(ws, { recursive: true }).filter((f) => path.basename(f) === 'drift.md');
  assert.ok(notes.length >= 2, `drift notes: ${notes.join(', ')}`);

  for (const args of [['status'], ['status', '--plan'], ['next'], ['feature', 'summary'], ['outline', 'summary'], ['outline', 'check'], ['review', 'plans', '--sheet'], ['coverage'], ['drift'], ['check', 'F-001'], ['help']]) {
    const r = sgRaw(root, ...args);
    assert.ok(!JAPANESE.test(r.stdout + r.stderr), `${args.join(' ')}:\n${r.stdout}${r.stderr}`);
  }
  assert.deepEqual(japaneseIn(root), []);
});

test('an English workspace of an older version keeps its Japanese-labelled specs valid after the update', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-enold-'));
  fs.mkdirSync(path.join(root, 'app'));
  fs.writeFileSync(path.join(root, 'app', 'a.py'), 'x = 1\n');
  sg(root, 'install', '--yes', '--name', 'T');
  const cfg = path.join(root, '.spec-gen', 'config.yaml');
  fs.writeFileSync(cfg, read(cfg).replaceAll('日本語', 'English')); // what --lang English left behind before v0.8
  sg(root, 'source', 'add', '--type', 'code', '--title', 'app', '--location', 'app');
  fs.writeFileSync(path.join(root, 'sg-workspace', 'survey', 'features.yaml'), 'features:\n  - { id: F-001, title: A, slug: a }\n');
  sg(root, 'feature', 'scaffold');
  const sections = parseSections(read(root, '.spec-gen', 'templates', 'feature-spec.md')).filter((s) => s.required);
  fs.writeFileSync(path.join(root, 'sg-workspace', 'features', 'F-001-a', 'spec.md'), `---\nfeature: F-001\n---\n\n${sections
    .map((s) => `<!-- sg:section id="${s.id}" required${s.claims ? ' claims' : ''} -->\n## ${s.id}\n\n${s.diagram ? MERMAID : ''}- 【確定】 x is 1 \`ev:code:a.py#L1\`\n`).join('\n')}`);
  sg(root, 'install', '--yes');
  assert.match(read(root, '.spec-gen', 'templates', 'feature-spec.md'), /## 1\. Overview/);
  assert.equal(sgRaw(root, 'check', 'F-001').status, 0, sgRaw(root, 'check', 'F-001').stdout);
});

test('languages in custom/config.yaml decide what is installed; documents and conversation may differ', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-mix-'));
  fs.mkdirSync(path.join(root, '.spec-gen', 'custom'), { recursive: true });
  fs.writeFileSync(path.join(root, '.spec-gen', 'custom', 'config.yaml'), 'document_language: English\n');
  sg(root, 'install', '--yes', '--name', 'T');
  assert.match(read(root, '.spec-gen', 'templates', 'feature-spec.md'), /## 1\. Overview/);
  assert.match(read(root, '.spec-gen', 'rules', 'evidence.md'), /\| \[Confirmed\] \|/);
  assert.match(read(root, '.claude', 'skills', 'sg-help', 'SKILL.md'), /^description: spec-gen の現在地/m);
  assert.match(sg(root, 'next'), /製品概要のヒアリング/);
});
