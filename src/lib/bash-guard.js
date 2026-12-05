// Deterministic check of Bash commands issued by sg-* subagents.
// Shell constructs that Claude Code cannot auto-approve would stall parallel / headless runs on a
// permission prompt, so they are sent back with the tool to use instead.
// This only ever DENIES: anything it misses still goes through the normal permission flow.

const READ = 'use the Read tool (offset / limit for a line range; one call per file, several calls in one message)';
const SIMPLE = 'run simple commands one at a time with literal absolute paths';
const EDIT = 'read with Read, create files with Write, change them with Edit; never execute code';
const NO_RUN = 'never execute code; read it with the Read tool';

const BANNED_COMMANDS = {
  for: SIMPLE,
  while: SIMPLE,
  until: SIMPLE,
  eval: SIMPLE,
  xargs: SIMPLE,
  bash: SIMPLE,
  sh: SIMPLE,
  sed: `${READ}; to change a file use the Edit tool`,
  awk: `${READ}; search with grep -n`,
  python: EDIT,
  python3: EDIT,
  node: NO_RUN,
  deno: NO_RUN,
  bun: NO_RUN,
  ruby: NO_RUN,
  perl: NO_RUN,
};

/**
 * Split a command into simple commands (lists of words), honouring quotes and comments.
 * Returns { problem } as soon as an unquoted expansion, here-document or file redirect appears.
 */
function scan(command) {
  const segments = [[]];
  let word = null;
  let quote = null;
  const push = () => {
    if (word !== null) segments.at(-1).push(word);
    word = null;
  };
  const add = (c) => {
    word = (word ?? '') + c;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    const next = command[i + 1] ?? '';
    if (quote === "'") {
      if (c === "'") quote = null;
      else add(c);
      continue;
    }
    if (c === '\\') {
      if (next !== '\n') add(next);
      i++;
      continue;
    }
    if (c === '`' || (c === '$' && /[A-Za-z0-9_{(?#@*!$]/.test(next))) {
      return { problem: ['shell variables / command substitution', `${SIMPLE}; put text containing $ or backticks in single quotes`] };
    }
    if (quote === '"') {
      if (c === '"') quote = null;
      else add(c);
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      add('');
    } else if (c === '#' && word === null) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++;
    } else if (c === '<' && next === '<') {
      return { problem: ['a here-document', 'create files with the Write tool'] };
    } else if (c === '>' || (c === '&' && next === '>')) {
      // allowed: 2>&1, >&2, >/dev/null, 2>/dev/null, &>/dev/null
      const m = /^&?>{1,2}\s*(&\d|\/dev\/null(?![\w./-]))/.exec(command.slice(i));
      if (!m) return { problem: ['a redirect into a file', 'create files with the Write tool, change them with Edit'] };
      if (/^\d$/.test(word ?? '')) word = null;
      push();
      i += m[0].length - 1;
    } else if (c === ' ' || c === '\t') {
      push();
    } else if (';|&\n()'.includes(c)) {
      push();
      segments.push([]);
    } else {
      add(c);
    }
  }
  push();
  return { segments };
}

const PREFIX = /^([A-Za-z_]\w*=.*|\{|!|then|do|else|time)$/;

/** @returns {string|null} why the command is sent back, or null to leave it to the permission flow. */
export function inspectCommand(command) {
  const { problem, segments } = scan(String(command ?? ''));
  const reason = ([what, instead]) =>
    `spec-gen: not run, because ${what} would stop this run on a permission prompt. Instead: ${instead}. (.spec-gen/rules/shell.md)`;
  if (problem) return reason(problem);
  for (const words of segments) {
    const start = words.findIndex((w) => !PREFIX.test(w));
    if (start < 0) continue;
    const rest = words.slice(start);
    const name = rest[0].split('/').pop();
    if (Object.hasOwn(BANNED_COMMANDS, name)) return reason([`\`${name}\``, BANNED_COMMANDS[name]]);
    if (name === 'find' && rest.some((w) => /^-(exec|execdir|delete|ok|okdir|fprint\w*|fls)$/.test(w))) {
      return reason(['`find -exec / -delete`', 'list files with find or Glob, then use Read']);
    }
  }
  return null;
}
