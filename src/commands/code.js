import fs from 'node:fs';
import path from 'node:path';
import { loadProject, loadRegistry, SgError } from '../lib/project.js';
import { exists, listFiles, nowIso, withLock, writeJson, writeText } from '../lib/fsutil.js';
import { codeRoots, sourcePath } from './source.js';
import { scanRoot } from '../lib/inventory.js';
import { asBaseline, loadBaseline, snapshotPath, takeSnapshot } from '../lib/snapshot.js';
import { UNIT_KINDS } from '../lib/inventory-patterns.js';
import { estimateTokens, fmtTokens } from '../lib/tokens.js';
import { tr } from '../lib/locale.js';

// Language detection by extension. Deliberately broad: spec-gen must not depend on the input language.
const LANG = {
  java: 'Java', kt: 'Kotlin', kts: 'Kotlin', scala: 'Scala', groovy: 'Groovy',
  js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript',
  vue: 'Vue', svelte: 'Svelte', py: 'Python', rb: 'Ruby', php: 'PHP', go: 'Go', rs: 'Rust',
  c: 'C', h: 'C/C++ header', cc: 'C++', cpp: 'C++', cxx: 'C++', hpp: 'C++', hh: 'C++',
  cs: 'C#', vb: 'VB.NET', fs: 'F#', swift: 'Swift', m: 'Objective-C', mm: 'Objective-C++', dart: 'Dart',
  pl: 'Perl', pm: 'Perl', lua: 'Lua', r: 'R', ex: 'Elixir', exs: 'Elixir', erl: 'Erlang', clj: 'Clojure',
  hs: 'Haskell', ml: 'OCaml', cob: 'COBOL', cbl: 'COBOL', cpy: 'COBOL copybook', pli: 'PL/I', jcl: 'JCL',
  f90: 'Fortran', f: 'Fortran', abap: 'ABAP', pas: 'Pascal', sh: 'Shell', bash: 'Shell', ps1: 'PowerShell', bat: 'Batch',
  sql: 'SQL', prc: 'SQL', html: 'HTML', htm: 'HTML', jsp: 'JSP', erb: 'ERB', cshtml: 'Razor', css: 'CSS', scss: 'SCSS',
  xml: 'XML', yaml: 'YAML', yml: 'YAML', json: 'JSON', toml: 'TOML', ini: 'INI', properties: 'Properties',
  proto: 'Protobuf', graphql: 'GraphQL', gql: 'GraphQL', tf: 'Terraform', md: 'Markdown',
};

const IGNORE_DIRS = new Set([
  '.git', '.hg', '.svn', 'node_modules', 'vendor', 'bower_components', '.venv', 'venv', '__pycache__',
  'dist', 'build', 'out', 'target', 'bin', 'obj', '.gradle', '.idea', '.vscode', '.next', '.nuxt',
  'coverage', '.cache', '.terraform', 'Pods', 'DerivedData', '.dart_tool',
]);

const MANIFESTS = {
  'package.json': 'npm', 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'pom.xml': 'Maven',
  'build.gradle': 'Gradle', 'build.gradle.kts': 'Gradle', 'settings.gradle': 'Gradle', 'go.mod': 'Go modules',
  'Cargo.toml': 'Cargo', 'requirements.txt': 'pip', 'pyproject.toml': 'Python project', 'setup.py': 'setuptools',
  Pipfile: 'Pipenv', 'composer.json': 'Composer', Gemfile: 'Bundler', 'mix.exs': 'Mix', 'pubspec.yaml': 'Dart pub',
  'CMakeLists.txt': 'CMake', Makefile: 'Make', 'meson.build': 'Meson', 'Package.swift': 'SwiftPM', 'Podfile': 'CocoaPods',
  Dockerfile: 'Docker', 'docker-compose.yml': 'Docker Compose', 'docker-compose.yaml': 'Docker Compose',
  'serverless.yml': 'Serverless', 'template.yaml': 'AWS SAM', 'app.json': 'App config',
};

// Path keyword heuristics for entry points / interesting areas. Hints only; agents verify.
const HINTS = [
  ['routes', /(^|\/)(routes?|router|urls)(\.|\/|$)/i],
  ['controllers/handlers', /(controller|handler|endpoint|resource|servlet|action)s?(\.|\/|$)/i],
  ['api-specs', /(openapi|swagger|\.proto$|\.graphql$|schema\.gql$|wsdl)/i],
  ['ui/screens', /(^|\/)(pages|views|screens|templates|components|layouts|forms)\//i],
  ['batch/jobs', /(job|batch|cron|scheduler|worker|consumer|listener|task)s?(\.|\/|$)/i],
  ['db/schema', /(migration|migrate|schema|ddl|\.sql$|entity|entities|model|models|repository|dao|mapper)/i],
  ['config', /(^|\/)(config|conf|settings|application)[^/]*\.(ya?ml|json|properties|ini|toml|xml|conf)$/i],
  ['main/entry', /(^|\/)(main|app|index|server|program|bootstrap|startup)\.[a-z]+$/i],
  ['tests', /(^|\/)(tests?|spec|__tests__)\/|(_test|\.test|\.spec|Test)\.[a-z]+$/],
  ['i18n/messages', /(i18n|locale|messages|lang)\//i],
];

export const langOf = (ext) => LANG[ext];
export const ignoreDir = (name) => IGNORE_DIRS.has(name);

export async function run(_cmd, { positionals, flags }) {
  const [sub, target] = positionals;
  if (sub === 'inventory') return inventory(loadProject(), flags);
  if (sub !== 'scan' || !target) throw new SgError('usage: spec-gen code scan <path> [--id SRC-ID] [--max-files n] | code inventory [--json]');
  const p = loadProject();
  const abs = path.resolve(p.root, target);
  if (!exists(abs)) throw new SgError(`path not found: ${target}`);
  let id = flags.id;
  if (!id) {
    const reg = loadRegistry(p);
    id = reg.sources.find((s) => s.type === 'code' && sourcePath(p, s) === abs)?.id ?? 'CODE';
  }
  const maxFiles = Number(flags.maxFiles ?? 200000);
  const files = listFiles(abs, {
    ignore: (rel, ent) => ent.isDirectory() && (IGNORE_DIRS.has(ent.name) || ent.name.startsWith('.')),
  }).slice(0, maxFiles);

  const langs = {};
  const topDirs = {};
  const manifests = [];
  const hints = Object.fromEntries(HINTS.map(([k]) => [k, []]));
  let totalLines = 0;
  let totalTokens = 0;
  for (const rel of files) {
    const base = path.basename(rel);
    if (MANIFESTS[base]) manifests.push({ file: rel, tool: MANIFESTS[base] });
    const ext = base.includes('.') ? base.split('.').pop().toLowerCase() : '';
    const lang = LANG[ext];
    const top = rel.includes('/') ? rel.split('/')[0] : '.';
    topDirs[top] ??= { files: 0, lines: 0, tokens: 0 };
    topDirs[top].files++;
    if (!lang) continue;
    let lines = 0;
    let tokens = 0;
    try {
      const st = fs.statSync(path.join(abs, rel));
      if (st.size < 2_000_000) {
        const text = fs.readFileSync(path.join(abs, rel), 'utf8');
        lines = text.split('\n').length;
        tokens = estimateTokens(text);
      }
    } catch {
      /* unreadable file: count as 0 lines */
    }
    totalLines += lines;
    totalTokens += tokens;
    topDirs[top].lines += lines;
    topDirs[top].tokens += tokens;
    langs[lang] ??= { files: 0, lines: 0, tokens: 0 };
    langs[lang].files++;
    langs[lang].lines += lines;
    langs[lang].tokens += tokens;
    for (const [k, re] of HINTS) if (re.test(rel) && hints[k].length < 300) hints[k].push(rel);
  }
  const result = {
    source: id,
    root: p.rel(abs) || '.',
    scanned_at: nowIso(),
    files: files.length,
    lines: totalLines,
    tokens: totalTokens,
    languages: Object.fromEntries(Object.entries(langs).sort((a, b) => b[1].lines - a[1].lines)),
    top_dirs: Object.fromEntries(Object.entries(topDirs).sort((a, b) => b[1].lines - a[1].lines)),
    manifests,
    hints,
    truncated: files.length >= maxFiles,
  };
  const outDir = path.join(p.ws, 'sources', 'code');
  writeJson(path.join(outDir, `${id}-scan.json`), result);
  writeText(path.join(outDir, `${id}-scan.md`), toMarkdown(result));
  console.log(`scanned ${files.length} files, ${totalLines} lines, ${fmtTokens(totalTokens)} tokens → ${p.rel(path.join(outDir, `${id}-scan.md`))}`);
  return 0;
}

function toMarkdown(r) {
  const L = [`# Code scan: ${r.source}`, '', `- root: \`${r.root}\``, `- scanned: ${r.scanned_at}`, `- files: ${r.files}, lines: ${r.lines}, est. tokens: ${fmtTokens(r.tokens ?? 0)}${r.truncated ? ' (truncated)' : ''}`, tr('> トークン数は文字数からの概算です（±30% 程度）。分割・並列度の目安に使います。', '> Token counts are estimated from the number of characters (about ±30%). Use them to size splits and parallelism.'), ''];
  L.push('## Languages', '', tr('| 言語 | ファイル数 | 行数 | 推定トークン |', '| Language | Files | Lines | Est. tokens |'), '|---|---:|---:|---:|');
  for (const [k, v] of Object.entries(r.languages)) L.push(`| ${k} | ${v.files} | ${v.lines} | ${fmtTokens(v.tokens ?? 0)} |`);
  L.push('', '## Top-level directories', '', tr('| ディレクトリ | ファイル数 | 行数 | 推定トークン |', '| Directory | Files | Lines | Est. tokens |'), '|---|---:|---:|---:|');
  for (const [k, v] of Object.entries(r.top_dirs).slice(0, 40)) L.push(`| \`${k}\` | ${v.files} | ${v.lines} | ${fmtTokens(v.tokens ?? 0)} |`);
  L.push('', '## Build / manifest files', '');
  for (const m of r.manifests.slice(0, 60)) L.push(`- \`${m.file}\` (${m.tool})`);
  L.push('', '## Hints (heuristic — verify before use)', '');
  for (const [k, v] of Object.entries(r.hints)) {
    if (!v.length) continue;
    L.push(`### ${k} (${v.length}${v.length >= 300 ? '+' : ''})`, '');
    for (const f of v.slice(0, 25)) L.push(`- \`${f}\``);
    if (v.length > 25) L.push(`- … ${v.length - 25} more in the JSON`);
    L.push('');
  }
  return `${L.join('\n')}\n`;
}

// ---------------------------------------------------------------- inventory

/** `spec-gen code inventory`: code units of every registered code root → sources/code/inventory.{json,md} */
async function inventory(p, flags) {
  const result = await buildInventory(p);
  const { files, units, counts } = result;
  // the first analysis of the code becomes the drift baseline (later moved only by `drift apply|accept`)
  if (!loadBaseline(p)) {
    writeJson(snapshotPath(p), asBaseline(takeSnapshot(codeRoots(p), { ignoreDir }), codeRoots(p)));
    if (!flags.json) console.log(`baseline snapshot recorded → ${p.rel(snapshotPath(p))}`);
  }
  if (flags.json) console.log(JSON.stringify({ files: files.length, counts }, null, 2));
  else {
    console.log(`inventory: ${files.length} source files, ${units.length} units → ${p.rel(p.inventory.replace(/\.json$/, '.md'))}`);
    for (const [k, v] of Object.entries(UNIT_KINDS)) console.log(`  ${k.padEnd(9)} ${String(counts[k] ?? 0).padStart(5)}  ${v.label}`);
    if (!units.some((u) => UNIT_KINDS[u.kind].entry)) {
      console.log('  ! no entry points found — the framework may not be in the pattern table. Add inventory.patterns in .spec-gen/custom/config.yaml');
    }
  }
  return 0;
}

/** Scan all code roots and write sources/code/inventory.{json,md}. */
export async function buildInventory(p) {
  const roots = codeRoots(p);
  if (!roots.length) throw new SgError('no code source registered (spec-gen source add --type code ...)');
  const missing = roots.filter((r) => !exists(r.abs));
  if (missing.length) throw new SgError(`code source not found on this machine: ${missing.map((r) => r.id).join(', ')} (spec-gen source locate)`);
  const files = [];
  const units = [];
  for (const r of roots) {
    const out = scanRoot(r, p.config, { langOf, ignoreDir });
    files.push(...out.files);
    units.push(...out.units);
  }
  const counts = {};
  for (const u of units) counts[u.kind] = (counts[u.kind] ?? 0) + 1;
  const result = { generated_at: nowIso(), roots: roots.map((r) => ({ id: r.id, path: r.abs })), counts, files, units };
  await withLock(path.join(p.locks, 'inventory'), () => {
    writeJson(p.inventory, result);
    writeText(p.inventory.replace(/\.json$/, '.md'), inventoryMarkdown(result));
  });
  return result;
}

function inventoryMarkdown(r) {
  const L = [`# Code inventory`, '', `- generated: ${r.generated_at}`, `- roots: ${r.roots.map((x) => `${x.id} \`${x.path}\``).join(', ')}`, `- source files: ${r.files.length}`, ''];
  const tokens = fmtTokens(r.files.reduce((a, f) => a + (f.tokens ?? 0), 0));
  L.push(
    tr('> 用語: **ソースファイル** = 解析対象の 1 ファイル / **ユニット** = ファイルの中の検査単位（画面・ルート・ジョブ・テーブルなど）。1 ファイルに複数のユニットがあり得ます。', '> Terms: a **source file** is one analysed file; a **unit** is something checked inside a file (screen, route, job, table, ...). One file can hold several units.'),
    '',
    tr(`${r.files.length} ファイル（${tokens} トークン）→ ${r.units.length} ユニット`, `${r.files.length} files (${tokens} tokens) → ${r.units.length} units`),
    '',
    tr('| ユニットの種別 | 件数 | 内容 | 検査 |', '| Unit kind | Count | What it is | Check |'), '|---|---:|---|---|');
  for (const [k, v] of Object.entries(UNIT_KINDS)) L.push(`| \`${k}\` | ${r.counts[k] ?? 0} | ${tr(v.label, v.label_en)} | ${v.entry ? tr('入口（機能に対応づける）', 'entry point (mapped to a feature)') : tr('データ定義（設計書に記載）', 'data definition (described in a design)')} |`);
  const byKind = Object.keys(UNIT_KINDS).filter((k) => r.counts[k]);
  for (const k of byKind) {
    const list = r.units.filter((u) => u.kind === k);
    L.push('', `## ${k} (${list.length})`, '', tr('| 名前 | 場所（ファイル#行） | ID | 検出パターン |', '| Name | Location (file#line) | ID | Pattern |'), '|---|---|---|---|');
    for (const u of list.slice(0, 500)) L.push(`| \`${u.name.replace(/\|/g, '\\|')}\` | \`${u.root}/${u.file}#L${u.line}\` | ${u.id} | ${u.pattern} |`);
    if (list.length > 500) L.push('', `… ${list.length - 500} more in inventory.json`);
  }
  return `${L.join('\n')}\n`;
}
