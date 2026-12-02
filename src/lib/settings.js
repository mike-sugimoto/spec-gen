import path from 'node:path';
import { readJson, withLock, writeJson } from './fsutil.js';

// Claude Code permission rules that spec-gen manages.
// Project rules go to .claude/settings.json (committed, shared by the team).
// Machine-specific rules (absolute paths outside the repository) go to
// .claude/settings.local.json (git-ignored).

/** Rules every spec repository needs so parallel subagents are not stopped by prompts. */
export function baseRules(config) {
  return [
    'Bash(npx spec-gen *)',
    'Bash(spec-gen *)',
    // Edit rules cover every built-in file-writing tool (Write, Edit). Leading "/" = project root.
    `Edit(/${config.paths.workspace}/**)`,
    // document converters used by sg-source-reader (output goes into the workspace)
    'Bash(markitdown *)',
    'Bash(pandoc *)',
    ...(config.permissions?.level === 'minimal' ? [] : READ_ONLY_SHELL),
  ];
}

/**
 * Read-only shell commands used while analysing code. Nothing here writes, deletes or runs project code.
 * (`find` without -exec/-delete and `git` read subcommands only; `cd` just changes the directory.)
 */
export const READ_ONLY_SHELL = [
  'Bash(cd *)', 'Bash(pwd)', 'Bash(ls *)', 'Bash(ls)', 'Bash(tree *)',
  'Bash(find *)', 'Bash(grep *)', 'Bash(rg *)', 'Bash(wc *)', 'Bash(head *)', 'Bash(tail *)', 'Bash(cat *)',
  'Bash(sort *)', 'Bash(uniq *)', 'Bash(file *)', 'Bash(stat *)', 'Bash(du *)',
  'Bash(git log *)', 'Bash(git diff *)', 'Bash(git show *)', 'Bash(git status *)', 'Bash(git ls-files *)', 'Bash(git rev-parse *)', 'Bash(git blame *)',
];

/**
 * Add (and optionally remove) allow rules. Read-modify-write under a lock so that
 * parallel `spec-gen source add` calls never lose a rule.
 */
export async function updateAllowRules(root, lockDir, { add = [], remove = [], local = false }) {
  const file = path.join(root, '.claude', local ? 'settings.local.json' : 'settings.json');
  return withLock(path.join(lockDir, local ? 'settings-local' : 'settings'), () => {
    const s = readJson(file, {});
    s.permissions ??= {};
    s.permissions.allow ??= [];
    const kept = s.permissions.allow.filter((r) => !remove.includes(r));
    const removed = s.permissions.allow.length - kept.length;
    const added = add.filter((r) => !kept.includes(r));
    s.permissions.allow = [...kept, ...added];
    if (added.length || removed) writeJson(file, s);
    return { file, added, removed };
  });
}

/**
 * The permission rule a registered source needs, or null when none is needed.
 * - URL           → WebFetch(domain:<host>)                           (shared)
 * - outside repo  → Read(//<abs>/**) or Read(//<abs-file>)            (local)
 * - inside repo   → none (reading the project is allowed by default)
 */
export function ruleForSource(root, location, kind) {
  if (/^https?:\/\//.test(location)) {
    return { rule: `WebFetch(domain:${new URL(location).hostname})`, local: false };
  }
  const abs = path.resolve(root, location);
  const rel = path.relative(root, abs);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return null;
  // "//" prefix = absolute path in Claude Code permission rules (Windows: //C:/...)
  const posix = abs.split(path.sep).join('/').replace(/^([A-Za-z]):/, '/$1:').replace(/\/$/, '');
  return { rule: `Read(/${posix}${kind === 'dir' ? '/**' : ''})`, local: true };
}
