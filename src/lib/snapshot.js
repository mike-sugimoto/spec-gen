import fs from 'node:fs';
import path from 'node:path';
import { exists, listFiles, readJson, sha256File } from './fsutil.js';
import { exclusionFor } from './inventory.js';
import { gitState } from './git.js';

// Code snapshot: a per-file content hash of every code root.
// The baseline snapshot (sources/code/snapshot.json) is "the code our analysis reflects":
// it is written by the first `code inventory` and moved forward only by `drift apply|accept`.
// Comparing it with the current code tells /sg-plan whether design / catalog / plans are stale.

export const snapshotPath = (p) => path.join(p.ws, 'sources', 'code', 'snapshot.json');

export function loadBaseline(p) {
  return exists(snapshotPath(p)) ? readJson(snapshotPath(p)) : null;
}

/**
 * Current snapshot of the given roots. Hashes are reused from `prev` when size and mtime are
 * unchanged, so this is cheap enough for `status`; `hash: false` skips hashing entirely
 * (stat-only, used to decide quickly whether anything may have changed).
 */
export function takeSnapshot(roots, { prev = null, ignoreDir, hash = true } = {}) {
  const out = { taken_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), roots: {} };
  for (const r of roots) {
    if (!exists(r.abs)) continue;
    const before = prev?.roots?.[r.id] ?? {};
    const files = {};
    const rels = listFiles(r.abs, { ignore: (_rel, ent) => ent.isDirectory() && (ignoreDir(ent.name) || ent.name.startsWith('.')) });
    for (const rel of rels) {
      let st;
      try {
        st = fs.statSync(path.join(r.abs, rel));
      } catch {
        continue;
      }
      const old = before[rel];
      const same = old && old.size === st.size && old.mtime === Math.floor(st.mtimeMs);
      files[rel] = {
        size: st.size,
        mtime: Math.floor(st.mtimeMs),
        hash: same ? old.hash : hash ? sha256File(path.join(r.abs, rel)).slice(0, 16) : null,
      };
    }
    out.roots[r.id] = files;
  }
  return out;
}

/**
 * Files added / removed / changed between two snapshots, ignoring files excluded in scope.yaml
 * and roots missing on this machine. A file whose hash is unknown (stat-only snapshot) counts
 * as changed when its size or mtime differs.
 */
export function diffSnapshots(base, cur, scope = { exclude: [] }) {
  const d = { added: [], removed: [], changed: [] };
  const keep = (root, file) => !exclusionFor(scope, { root, file });
  for (const [root, files] of Object.entries(cur.roots)) {
    const old = base.roots?.[root];
    if (!old) {
      for (const file of Object.keys(files)) if (keep(root, file)) d.added.push({ root, file });
      continue;
    }
    for (const [file, f] of Object.entries(files)) {
      if (!keep(root, file)) continue;
      const o = old[file];
      if (!o) d.added.push({ root, file });
      else if (f.hash && o.hash ? f.hash !== o.hash : f.size !== o.size || f.mtime !== o.mtime) d.changed.push({ root, file });
    }
    for (const file of Object.keys(old)) if (!(file in files) && keep(root, file)) d.removed.push({ root, file });
  }
  return d;
}

export const driftCount = (d) => d.added.length + d.removed.length + d.changed.length;

/**
 * Turn a snapshot into a baseline: also record, per code root in a git work tree, HEAD and the
 * files uncommitted at this moment, so the next drift can be judged line by line.
 */
export function asBaseline(snap, roots) {
  const g = {};
  for (const r of roots) {
    const st = exists(r.abs) ? gitState(r.abs) : null;
    if (st) g[r.id] = st;
  }
  return Object.keys(g).length ? { ...snap, git: g } : snap;
}
