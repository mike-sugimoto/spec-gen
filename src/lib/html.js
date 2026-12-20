import { tr } from './locale.js';

// Dependency-free HTML → Markdown-ish text, good enough for an agent to read and cite.
// The goal is fidelity of the words (evidence), not pretty Markdown.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–', yen: '¥' };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const inline = (t) => decodeEntities(t.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

export function htmlToMarkdown(html) {
  const title = inline(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  let h = html.replace(/<!--[\s\S]*?-->/g, '');
  h = h.replace(/<(script|style|noscript|svg|template|iframe|object)\b[\s\S]*?<\/\1>/gi, '');
  // prefer the main content; otherwise drop site chrome
  const main = h.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? h.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1];
  if (main) h = main;
  else {
    h = h.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? h;
    h = h.replace(/<(nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi, '');
  }
  const pres = [];
  h = h.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, c) => {
    pres.push(decodeEntities(c.replace(/<[^>]+>/g, '')));
    return `\n\u0000PRE${pres.length - 1}\u0000\n`;
  });
  h = h.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, t) => `\n\n${'#'.repeat(Number(n))} ${inline(t)}\n\n`);
  h = h.replace(/<li\b[^>]*>/gi, '\n- ');
  h = h.replace(/<tr\b[^>]*>/gi, '\n| ');
  h = h.replace(/<\/(td|th)>/gi, ' | ');
  h = h.replace(/<br\s*\/?>/gi, '\n');
  h = h.replace(/<\/?(p|div|section|ul|ol|table|thead|tbody|tfoot|tr|dl|dt|dd|blockquote|figure|figcaption|form|fieldset|details|summary)\b[^>]*>/gi, '\n');
  h = h.replace(/<img\b[^>]*?\balt\s*=\s*"([^"]*)"[^>]*>/gi, (_, a) => (a.trim() ? `[${tr('画像', 'image')}: ${a.trim()}]` : ''));
  h = h.replace(/<[^>]+>/g, '');
  h = decodeEntities(h);
  h = h
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  h = h.replace(/\u0000PRE(\d+)\u0000/g, (_, i) => `\`\`\`\n${pres[Number(i)].replace(/\n+$/, '')}\n\`\`\``);
  return { title, markdown: h };
}

/** Absolute http(s) links of a page, without fragments. */
export function extractLinks(html, baseUrl) {
  const out = new Set();
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)) {
    try {
      const u = new URL(decodeEntities(m[1]), baseUrl);
      if (!/^https?:$/.test(u.protocol)) continue;
      u.hash = '';
      out.add(u.href);
    } catch {
      /* not a URL */
    }
  }
  return [...out];
}

/** Disallow prefixes for `User-agent: *` (and spec-gen) from a robots.txt body. */
export function parseRobots(text) {
  const rules = [];
  let applies = false;
  let lastWasAgent = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const [, k, v] = m;
    if (k.toLowerCase() === 'user-agent') {
      const hit = v === '*' || /spec-gen/i.test(v);
      applies = lastWasAgent ? applies || hit : hit;
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (applies && k.toLowerCase() === 'disallow' && v) rules.push(v);
  }
  return rules;
}
