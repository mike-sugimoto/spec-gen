// Minimal glob → RegExp (posix paths): `**` any depth, `*` within a segment, `?` one char, `{a,b}` alternatives.
const cache = new Map();

export function globToRegExp(glob) {
  if (cache.has(glob)) return cache.get(glob);
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        const slash = glob[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end < 0) re += '\\{';
      else {
        re += `(?:${glob.slice(i + 1, end).split(',').map(escape).join('|')})`;
        i = end;
      }
    } else re += escape(c);
  }
  const out = new RegExp(`^${re}$`);
  cache.set(glob, out);
  return out;
}

const escape = (s) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');

/** A module/scope path spec: "glob" or "SRC-001:glob". */
export function matchSpec(spec, root, rel) {
  const m = /^(SRC-\d+):(.*)$/.exec(spec);
  if (m && m[1] !== root) return false;
  return globToRegExp(m ? m[2] : spec).test(rel);
}
