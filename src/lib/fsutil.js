import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import YAML from 'yaml';

export const exists = (p) => fs.existsSync(p);

export function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

export function readText(p, fallback = null) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT' && fallback !== null) return fallback;
    throw e;
  }
}

export function writeBinary(p, buf) {
  ensureDir(path.dirname(p));
  fs.writeFileSync(p, buf);
}

export function writeText(p, text) {
  ensureDir(path.dirname(p));
  // write atomically so parallel readers never see a half-written file
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, p);
}

export function readYaml(p, fallback = null) {
  if (!exists(p)) {
    if (fallback !== null) return structuredClone(fallback);
    throw new Error(`file not found: ${p}`);
  }
  const doc = YAML.parse(readText(p));
  return doc ?? (fallback !== null ? structuredClone(fallback) : {});
}

export function writeYaml(p, data, header = '') {
  const body = YAML.stringify(data, { lineWidth: 0 });
  writeText(p, header ? `${header.trimEnd()}\n${body}` : body);
}

export function readJson(p, fallback = null) {
  if (!exists(p) && fallback !== null) return structuredClone(fallback);
  return JSON.parse(readText(p));
}

export function writeJson(p, data) {
  writeText(p, `${JSON.stringify(data, null, 2)}\n`);
}

export function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

export function sha256Text(t) {
  return crypto.createHash('sha256').update(t).digest('hex');
}

/** Recursively list files under dir (relative paths, posix separators). */
export function listFiles(dir, { ignore = () => false } = {}) {
  const out = [];
  const walk = (d, rel) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${ent.name}` : ent.name;
      if (ignore(r, ent)) continue;
      const abs = path.join(d, ent.name);
      if (ent.isDirectory()) walk(abs, r);
      else if (ent.isFile()) out.push(r);
    }
  };
  if (exists(dir)) walk(dir, '');
  return out.sort();
}

/**
 * Cross-process lock using mkdir (atomic on all platforms).
 * Parallel subagents call the CLI at the same time, so every
 * read-modify-write of a shared file goes through this.
 */
export async function withLock(lockPath, fn, { timeoutMs = 15000 } = {}) {
  const start = Date.now();
  ensureDir(path.dirname(lockPath));
  for (;;) {
    try {
      fs.mkdirSync(lockPath);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // stale lock (> 60s) is removed
      try {
        const age = Date.now() - fs.statSync(lockPath).mtimeMs;
        if (age > 60000) fs.rmSync(lockPath, { recursive: true, force: true });
      } catch {
        /* lock vanished between checks */
      }
      if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for lock ${lockPath}`);
      await new Promise((r) => setTimeout(r, 50 + Math.random() * 100));
    }
  }
  try {
    return await fn();
  } finally {
    fs.rmSync(lockPath, { recursive: true, force: true });
  }
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}

export function nowIso() {
  return new Date().toISOString().replace(/\.\d+Z$/, 'Z');
}

export function slugify(text, fallback) {
  const s = String(text ?? '')
    .normalize('NFKD')
    .replace(/[^\x00-\x7F]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || fallback;
}

export function toPosix(p) {
  return p.split(path.sep).join('/');
}
