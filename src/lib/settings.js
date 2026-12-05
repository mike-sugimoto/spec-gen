import path from 'node:path';
import { readJson, withLock, writeJson } from './fsutil.js';

// Claude Code permission rules (and the Bash guard hook) that spec-gen manages.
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

export const GUARD_COMMAND = 'node "$CLAUDE_PROJECT_DIR/node_modules/spec-gen/bin/spec-gen.js" hook bash';

/** Register (or remove) the PreToolUse hook running `spec-gen hook bash`. Other hooks are kept. */
export async function setBashGuard(root, lockDir, enabled) {
  const file = path.join(root, '.claude', 'settings.json');
  return withLock(path.join(lockDir, 'settings'), () => {
    const s = readJson(file, {});
    const list = s.hooks?.PreToolUse ?? [];
    const ours = (h) => h.command === GUARD_COMMAND;
    if (list.some((e) => e.hooks?.some(ours)) === enabled) return { changed: false };
    s.hooks ??= {};
    s.hooks.PreToolUse = enabled
      ? [...list, { matcher: 'Bash', hooks: [{ type: 'command', command: GUARD_COMMAND }] }]
      : list.map((e) => ({ ...e, hooks: (e.hooks ?? []).filter((h) => !ours(h)) })).filter((e) => e.hooks.length);
    writeJson(file, s);
    return { changed: true };
  });
}

/**
 * Add (and optionally remove) allow rules. Read-modify-write under a lock so that
 * parallel `spec-gen source add` calls never lose a rule.
 */
export async function updateAllowRules(root, lockDir, { add = [], remove = [], local = false, deny = [], directories = [] }) {
  const file = path.join(root, '.claude', local ? 'settings.local.json' : 'settings.json');
  return withLock(path.join(lockDir, local ? 'settings-local' : 'settings'), () => {
    const s = readJson(file, {});
    s.permissions ??= {};
    s.permissions.allow ??= [];
    const kept = s.permissions.allow.filter((r) => !remove.includes(r));
    const removed = s.permissions.allow.length - kept.length;
    const added = add.filter((r) => !kept.includes(r));
    s.permissions.allow = [...kept, ...added];
    let extended = 0;
    for (const [key, values] of [['deny', deny], ['additionalDirectories', directories]]) {
      const missing = values.filter((v) => !s.permissions[key]?.includes(v));
      if (!missing.length) continue;
      s.permissions[key] = [...(s.permissions[key] ?? []), ...missing];
      extended += missing.length;
    }
    if (added.length || removed || extended) writeJson(file, s);
    return { file, added, removed };
  });
}

/**
 * The permission rule a registered source needs, or null when none is needed.
 * - URL           → WebFetch(domain:<host>)                           (shared)
 * - outside repo  → Read(//<abs>/**) or Read(//<abs-file>)            (local)
 *                   (a directory also becomes an additional working directory with edits denied,
 *                   so shell reads there do not prompt and the source stays read-only)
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
  const rule = { rule: `Read(/${posix}${kind === 'dir' ? '/**' : ''})`, local: true };
  // never for a directory that contains the project itself: denying edits there would block the workspace
  const inner = path.relative(abs, path.resolve(root));
  const containsProject = !inner.startsWith('..') && !path.isAbsolute(inner);
  if (kind === 'dir' && !containsProject) Object.assign(rule, { directory: abs, deny: `Edit(/${posix}/**)` });
  return rule;
}

/** Apply the rules of registered sources (see ruleForSource). Returns the newly allowed rules. */
export async function applySourceRules(root, lockDir, rules) {
  const added = [];
  for (const local of [false, true]) {
    const set = rules.filter((r) => r && r.local === local);
    if (!set.length) continue;
    const r = await updateAllowRules(root, lockDir, {
      add: set.map((x) => x.rule),
      deny: set.map((x) => x.deny).filter(Boolean),
      directories: set.map((x) => x.directory).filter(Boolean),
      local,
    });
    added.push(...r.added);
  }
  return added;
}
