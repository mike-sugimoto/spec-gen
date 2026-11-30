import { execFileSync } from 'node:child_process';

// Line-level drift needs to know which lines of the baseline changed. When a code root is in a
// git work tree, the baseline records HEAD (and the files that were uncommitted at that moment);
// later `git diff -U0 <head>` gives the changed line ranges. Without git, drift stays file-level.

const git = (cwd, args) =>
  execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 512 * 1024 * 1024,
  });

/**
 * HEAD of the work tree containing `abs`, and the files under `abs` (relative to it) that differ
 * from HEAD right now. null when `abs` is not in a git work tree or git is unavailable.
 */
export function gitState(abs) {
  try {
    const head = git(abs, ['rev-parse', 'HEAD']).trim();
    const prefix = git(abs, ['rev-parse', '--show-prefix']).trim();
    const recs = git(abs, ['status', '--porcelain', '-z', '--untracked-files=no', '--', '.']).split('\0');
    const dirty = new Set();
    for (let i = 0; i < recs.length; i++) {
      const rec = recs[i];
      if (rec.length < 4) continue;
      const add = (p) => p.startsWith(prefix) && dirty.add(p.slice(prefix.length));
      add(rec.slice(3));
      if (/^[RC]/.test(rec)) add(recs[++i] ?? ''); // rename/copy: the next record is the old path
    }
    return { head, dirty: [...dirty].sort() };
  } catch {
    return null;
  }
}

/**
 * Changed line ranges per file (relative to `abs`) between `head` and the working tree:
 * Map<file, [{ oldStart, oldCount, newStart, newCount }]>. null when the commit is gone or git fails.
 * oldCount 0 means lines were inserted after oldStart; newCount 0 means lines were deleted.
 */
export function changedLines(abs, head) {
  try {
    git(abs, ['cat-file', '-e', `${head}^{commit}`]);
    const out = git(abs, ['diff', '-U0', '--no-color', '--no-ext-diff', '--no-renames', '--relative', '--src-prefix=a/', '--dst-prefix=b/', head, '--']);
    return parseUnifiedDiff(out);
  } catch {
    return null;
  }
}

export function parseUnifiedDiff(out) {
  const files = new Map();
  let cur = null;
  const path = (line) => line.slice(6).replace(/\t$/, '');
  for (const line of out.split('\n')) {
    if (line.startsWith('diff --git ')) {
      cur = null;
      continue;
    }
    if (line.startsWith('--- ')) {
      cur = line.startsWith('--- a/') ? path(line) : null;
      if (cur) files.set(cur, []);
      continue;
    }
    if (line.startsWith('+++ ')) {
      if (!cur && line.startsWith('+++ b/')) files.set((cur = path(line)), []); // added file
      continue;
    }
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (m && cur) {
      files.get(cur).push({ oldStart: +m[1], oldCount: m[2] === undefined ? 1 : +m[2], newStart: +m[3], newCount: m[4] === undefined ? 1 : +m[4] });
    }
  }
  return files;
}

/** Does any hunk change the old lines a..b (an insertion strictly inside the range counts)? */
export function touchesRange(hunks, a, b) {
  return hunks.some((h) => (h.oldCount > 0 ? h.oldStart <= b && h.oldStart + h.oldCount - 1 >= a : h.oldStart >= a && h.oldStart < b));
}

/** Where an unchanged old line ends up in the new file. */
export function shiftLine(hunks, line) {
  let delta = 0;
  for (const h of hunks) {
    const before = h.oldCount > 0 ? h.oldStart + h.oldCount - 1 < line : h.oldStart < line;
    if (before) delta += h.newCount - h.oldCount;
  }
  return line + delta;
}
