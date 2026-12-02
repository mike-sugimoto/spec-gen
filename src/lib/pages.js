import fs from 'node:fs';
import path from 'node:path';
import { featureDirs, loadItems } from './project.js';
import { exists, readJson } from './fsutil.js';

// Pages (P-xxx): the entry layer above features. A page is one screen (UI), or one external interface
// (an API group or a command group) when the product has no UI. Features hang off pages (pages.yaml `features:`).
//
//   surface: screen | api | command

export const SURFACES = ['screen', 'api', 'command'];
export const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;

export const loadPages = (p) => loadItems(p, 'page').filter((x) => x && typeof x === 'object');

/** Folder of a page (`pages/P-001-slug`), or null when not scaffolded. */
export const pageDir = (p, id) => featureDirs(p, 'page').find((d) => d.id === id) ?? null;

/** Screenshot files of a page (workspace-relative names inside `shots/`). */
export function shotsOf(p, id) {
  const d = pageDir(p, id);
  if (!d) return [];
  const dir = path.join(d.dir, 'shots');
  if (!exists(dir)) return [];
  return fs.readdirSync(dir).filter((f) => IMAGE_EXT.test(f)).sort();
}

export const shotsMeta = (p, id) => {
  const d = pageDir(p, id);
  return d ? readJson(path.join(d.dir, 'shots.json'), { shots: [] }) : { shots: [] };
};

/** `/orders/:id`, `/orders/{id}`, `/orders/[id]` need a concrete URL to be captured. */
export const needsParams = (route) => /[:{[*]/.test(route ?? '');

// ---------------------------------------------------------------- similarity (pure; pixels come from the browser)

/** Hamming distance of two equal-length bit strings. */
export function hamming(a, b) {
  let d = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) d++;
  return d + Math.abs(a.length - b.length);
}

export const similarity = (a, b) => 1 - hamming(a, b) / Math.max(a.length, b.length, 1);

/** Mean absolute difference (0–1) of two grayscale thumbnails (arrays of 0–255); 0 when unavailable. */
export function meanAbsDiff(a, b) {
  if (!a?.length || a.length !== b?.length) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return Math.round((s / a.length / 255) * 10000) / 10000;
}

export function verdict(sim, aspectDiff) {
  if (sim >= 0.88 && aspectDiff < 0.15) return 'close';
  if (sim >= 0.7) return 'differs';
  return 'unrelated';
}

/**
 * Pair each document image with its most similar capture (greedy, best first; a capture can match one image).
 * docs/shots: [{ name, hash, w, h }]. Returns { pairs, unmatched_docs, unmatched_shots }.
 */
export function pairImages(docs, shots) {
  const cand = [];
  for (const d of docs) {
    for (const s of shots) {
      const sim = similarity(d.hash, s.hash);
      const aspectDiff = Math.abs(d.w / d.h - s.w / s.h) / Math.max(d.w / d.h, s.w / s.h);
      cand.push({ doc: d.name, shot: s.name, similarity: Math.round(sim * 1000) / 1000, aspect_diff: Math.round(aspectDiff * 1000) / 1000, pixel_diff: meanAbsDiff(d.thumb, s.thumb) });
    }
  }
  // best first; the coarse hash often ties (same layout, different text), so the finer thumbnail difference breaks ties
  cand.sort((a, b) => b.similarity - a.similarity || a.pixel_diff - b.pixel_diff);
  const usedD = new Set();
  const usedS = new Set();
  const pairs = [];
  for (const c of cand) {
    if (usedD.has(c.doc) || usedS.has(c.shot)) continue;
    usedD.add(c.doc);
    usedS.add(c.shot);
    pairs.push({ ...c, verdict: verdict(c.similarity, c.aspect_diff) });
  }
  return {
    pairs,
    unmatched_docs: docs.filter((d) => !usedD.has(d.name)).map((d) => d.name),
    unmatched_shots: shots.filter((s) => !usedS.has(s.name)).map((s) => s.name),
  };
}
