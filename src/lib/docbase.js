import fs from 'node:fs';
import path from 'node:path';
import { exists, listFiles, readJson, sha256File, writeJson } from './fsutil.js';
import { loadRegistry } from './project.js';

// Document baseline: the content of each document source at the moment sg-source-reader read it
// (`source set --status digested`), as per-file hashes in sources/docs-snapshot.json.
// Files and folders are hashed where they are; a website is tracked through its local snapshot
// (`source fetch` → sources/converted/<ID>/), so a site change is noticed after it is fetched again.
// Code sources have their own baseline (snapshot.json); the product brief is written by spec-gen itself.

export const DOC_TYPES = ['website', 'public-doc', 'design-doc', 'supplement'];
const READ = ['digested', 'confirmed'];

export const docsBaselinePath = (p) => path.join(p.ws, 'sources', 'docs-snapshot.json');
export const loadDocsBaseline = (p) => (exists(docsBaselinePath(p)) ? readJson(docsBaselinePath(p)) : { sources: {} });

/** What to hash for a source on this machine: a file or folder, a website's snapshot, or null. */
export function docTarget(p, s, sourcePath) {
  if (!DOC_TYPES.includes(s.type)) return null;
  if (s.type === 'website' || /^https?:\/\//.test(s.location)) {
    const dir = path.join(p.ws, 'sources', 'converted', s.id);
    return exists(dir) ? dir : null;
  }
  return sourcePath(p, s);
}

/** Per-file hashes of a file (key '') or a folder; hashes are reused when size and mtime match. */
export function hashDoc(abs, prev = {}) {
  const st = fs.statSync(abs);
  const rels = st.isDirectory() ? listFiles(abs, { ignore: (_rel, ent) => ent.isDirectory() && ent.name.startsWith('.') }) : [''];
  const files = {};
  for (const rel of rels) {
    const f = rel ? path.join(abs, rel) : abs;
    const s = rel ? fs.statSync(f) : st;
    const old = prev[rel];
    const same = old && old.size === s.size && old.mtime === Math.floor(s.mtimeMs);
    files[rel] = { size: s.size, mtime: Math.floor(s.mtimeMs), hash: same ? old.hash : sha256File(f).slice(0, 16) };
  }
  return files;
}

export function sameDoc(a, b) {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => b[k] && b[k].hash === a[k].hash);
}

/**
 * Document sources that were read (digested / confirmed) and can be tracked here, with their state:
 * changed (content differs from the baseline), missing (not on this machine), untracked (read, but no
 * baseline yet — e.g. digested by an older version), or ok.
 */
export function docStates(p, sourcePath) {
  const base = loadDocsBaseline(p).sources ?? {};
  const out = [];
  for (const s of loadRegistry(p).sources) {
    if (!DOC_TYPES.includes(s.type) || !READ.includes(s.status)) continue;
    const target = docTarget(p, s, sourcePath);
    if (!target) continue; // a website never fetched: digested through WebFetch, not trackable
    const b = base[s.id];
    if (!exists(target)) {
      out.push({ s, target, state: 'missing' });
      continue;
    }
    const current = hashDoc(target, b?.files);
    out.push({ s, target, current, state: !b ? 'untracked' : sameDoc(b.files, current) ? 'ok' : 'changed', since: b?.at });
  }
  return out;
}

/** Record the current content of the given sources as their baseline (caller holds the lock). */
export function recordDocs(p, entries) {
  const all = loadDocsBaseline(p);
  all.sources ??= {};
  const at = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  for (const { id, files } of entries) all.sources[id] = { at, files };
  writeJson(docsBaselinePath(p), all);
}
