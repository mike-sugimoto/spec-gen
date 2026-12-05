import path from 'node:path';
import fs from 'node:fs';
import { loadProject, loadRegistry, nextId, SgError } from '../lib/project.js';
import { exists, readYaml, sha256File, today, withLock, writeYaml } from '../lib/fsutil.js';
import { docTarget, hashDoc, loadDocsBaseline, recordDocs } from '../lib/docbase.js';
import { applySourceRules, ruleForSource } from '../lib/settings.js';

export const SOURCE_TYPES = ['product-brief', 'website', 'public-doc', 'design-doc', 'code', 'supplement'];
export const SOURCE_STATUSES = ['registered', 'digested', 'confirmed', 'excluded'];
const TYPE_DIR = {
  'product-brief': '.',
  website: 'public-docs',
  'public-doc': 'public-docs',
  'design-doc': 'design-docs',
  code: 'code',
  supplement: 'supplements',
};

function digestPath(type, id) {
  if (type === 'product-brief') return 'product-brief.md';
  if (type === 'code') return `code/${id}-scan.md`;
  return `${TYPE_DIR[type]}/${id}.md`;
}

export const HEADER = '# 原本レジストリ (Source Registry). Edit via `spec-gen source add|set`.';

export async function run(_cmd, { positionals, flags }) {
  const p = loadProject();
  const [sub, id] = positionals;
  if (sub === 'list' || !sub) return list(p, flags);
  if (sub === 'show') return show(p, id);
  if (sub === 'locate') return locate(p, id, positionals[2]);
  if (sub === 'fetch') return (await import('./fetch.js')).fetchSource(p, id, flags);
  const result = await withLock(path.join(p.locks, 'registry'), () => {
    if (sub === 'add') return add(p, flags);
    if (sub === 'set') return set(p, id, flags);
    throw new SgError('usage: spec-gen source add|set|list|show|locate|fetch');
  });
  if (result.entry) await allowSource(p, result.entry);
  // the content sg-source-reader just read becomes this document's drift baseline
  // (confirmed without a digested step records one only if none exists yet)
  if (sub === 'set' && (flags.status === 'digested' || flags.status === 'confirmed')) {
    await recordDocBaseline(p, String(id).toUpperCase(), { onlyIfMissing: flags.status === 'confirmed' });
  }
  return result.code;
}

async function recordDocBaseline(p, id, { onlyIfMissing = false } = {}) {
  const s = loadRegistry(p).sources.find((x) => x.id === id);
  const target = s && docTarget(p, s, sourcePath);
  if (!target || !exists(target)) return;
  await withLock(path.join(p.locks, 'docs-baseline'), () => {
    if (onlyIfMissing && loadDocsBaseline(p).sources?.[id]) return;
    recordDocs(p, [{ id, files: hashDoc(target) }]);
  });
}

/**
 * Let subagents read the source without permission prompts: parallel subagents stall
 * on prompts, and headless runs (`claude -p`) fail outright.
 */
async function allowSource(p, entry) {
  const r = ruleForSource(p.root, sourcePath(p, entry) ?? entry.location, entry.kind);
  if (!r) return;
  const added = await applySourceRules(p.root, p.locks, [r]);
  const file = r.local ? 'settings.local.json' : 'settings.json';
  if (added.length) console.log(`  allowed for subagents: ${r.rule}  (.claude/${file})`);
}

function add(p, flags) {
  const type = flags.type;
  if (!SOURCE_TYPES.includes(type)) throw new SgError(`--type must be one of ${SOURCE_TYPES.join('|')}`);
  if (!flags.title || !flags.location) throw new SgError('--title and --location are required');
  const reg = loadRegistry(p);
  const given = String(flags.location);
  const isUrl = /^https?:\/\//.test(given);
  const abs = isUrl ? null : path.resolve(p.root, given);
  if (!isUrl && !exists(abs)) throw new SgError(`location not found: ${given}`);
  const loc = isUrl ? given : portableLocation(p.root, abs);
  const dup = reg.sources.find((s) => s.type === type && (isUrl ? s.location === loc : sourcePath(p, s) === abs));
  if (dup) {
    console.log(`${dup.id} (already registered)`);
    return { code: 0, entry: dup };
  }
  const id = nextId('SRC', reg.sources.map((s) => s.id));
  const entry = {
    id,
    type,
    title: String(flags.title),
    location: loc,
    kind: isUrl ? 'url' : fs.statSync(abs).isDirectory() ? 'dir' : 'file',
    status: 'registered',
    digest: digestPath(type, id),
    added: today(),
  };
  if (entry.kind === 'file') entry.sha256 = sha256File(abs);
  if (flags.note) entry.note = String(flags.note);
  reg.sources.push(entry);
  writeYaml(p.registry, reg, HEADER);
  console.log(id);
  return { code: 0, entry };
}

function set(p, id, flags) {
  const reg = loadRegistry(p);
  const s = reg.sources.find((x) => x.id === String(id).toUpperCase());
  if (!s) throw new SgError(`source ${id} not found`);
  if (flags.status) {
    if (!SOURCE_STATUSES.includes(flags.status)) throw new SgError(`--status must be one of ${SOURCE_STATUSES.join('|')}`);
    s.status = flags.status;
  }
  for (const k of ['digest', 'title', 'note']) if (typeof flags[k] === 'string') s[k] = flags[k];
  if (typeof flags.location === 'string') {
    const isUrl = /^https?:\/\//.test(flags.location);
    const abs = isUrl ? null : path.resolve(p.root, flags.location);
    if (!isUrl && !exists(abs)) throw new SgError(`location not found: ${flags.location}`);
    s.location = isUrl ? flags.location : portableLocation(p.root, abs);
  }
  s.updated = today();
  writeYaml(p.registry, reg, HEADER);
  console.log(`${s.id} updated`);
  return { code: 0, entry: typeof flags.location === 'string' ? s : null };
}

function list(p, flags) {
  const reg = loadRegistry(p);
  const items = reg.sources.filter((s) => !flags.type || s.type === flags.type);
  if (flags.json) {
    console.log(JSON.stringify(items, null, 2));
    return 0;
  }
  if (!items.length) {
    console.log('(no sources)');
    return 0;
  }
  for (const s of items) {
    const where = sourcePath(p, s);
    const missing = where && !exists(where) ? '  ✖ not found on this machine (spec-gen source locate)' : '';
    const local = localLocations(p)[s.id] ? '  (local path)' : '';
    console.log(`${s.id}  ${s.type.padEnd(13)} ${s.status.padEnd(10)} ${s.title}  <${s.location}>${local}${missing}`);
  }
  return 0;
}

function show(p, id) {
  const reg = loadRegistry(p);
  const s = reg.sources.find((x) => x.id === String(id ?? '').toUpperCase());
  if (!s) throw new SgError(`source ${id} not found`);
  const where = sourcePath(p, s);
  console.log(
    JSON.stringify(
      {
        ...s,
        digestPath: p.rel(path.join(p.ws, 'sources', s.digest)),
        // the path to open on this machine (registry location or the local override)
        ...(where ? { path: where, available: exists(where) } : {}),
      },
      null,
      2,
    ),
  );
  return 0;
}

/**
 * Registry locations are shared through git, so store them repo-relative when that is
 * likely to work on a teammate's machine (inside the repo or a sibling checkout); otherwise
 * keep the absolute path. Machine-specific paths go to locations.local.yaml (`source locate`).
 */
export function portableLocation(root, abs) {
  const rel = path.relative(root, abs).split(path.sep).join('/');
  if (!rel) return '.';
  const ups = rel.split('/').filter((x) => x === '..').length;
  return path.isAbsolute(rel) || ups > 2 ? abs.split(path.sep).join('/') : rel;
}

const localLocationsFile = (p) => path.join(p.ws, 'sources', 'locations.local.yaml');

/** SRC-ID → absolute path on this machine (git-ignored). */
export function localLocations(p) {
  return readYaml(localLocationsFile(p), {}) ?? {};
}

/** Absolute path of a source on this machine, or null for URLs. */
export function sourcePath(p, s) {
  const override = localLocations(p)[s.id];
  if (override) return path.resolve(p.root, override);
  if (/^https?:\/\//.test(s.location)) return null;
  return path.resolve(p.root, s.location);
}

async function locate(p, id, where) {
  if (!id || !where) throw new SgError('usage: spec-gen source locate <SRC-ID> <path-on-this-machine>');
  const s = loadRegistry(p).sources.find((x) => x.id === String(id).toUpperCase());
  if (!s) throw new SgError(`source ${id} not found`);
  if (/^https?:\/\//.test(s.location)) throw new SgError(`${s.id} is a URL; nothing to locate`);
  const abs = path.resolve(where);
  if (!exists(abs)) throw new SgError(`path not found: ${where}`);
  await withLock(path.join(p.locks, 'locations'), () => {
    const all = localLocations(p);
    all[s.id] = abs.split(path.sep).join('/');
    writeYaml(localLocationsFile(p), all, '# Machine-specific source paths (git-ignored). Set with `spec-gen source locate`.');
  });
  console.log(`${s.id} → ${abs} (this machine only)`);
  await allowSource(p, { ...s, location: abs });
  return 0;
}

/** Absolute paths of registered code roots, in registry order. */
export function codeRoots(p) {
  return loadRegistry(p)
    .sources.filter((s) => s.type === 'code' && s.status !== 'excluded' && !/^https?:/.test(s.location))
    .map((s) => ({ id: s.id, abs: sourcePath(p, s) }));
}
