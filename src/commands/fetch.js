import fs from 'node:fs';
import path from 'node:path';
import { loadRegistry, PKG_ROOT, SgError } from '../lib/project.js';
import { ensureDir, readJson, today, withLock, writeText, writeYaml } from '../lib/fsutil.js';
import { extractLinks, htmlToMarkdown, parseRobots } from '../lib/html.js';
import { HEADER } from './source.js';

// `spec-gen source fetch <SRC-ID>`: snapshot a website source into the workspace.
// WebFetch returns a model-processed summary, which is weak evidence; a local snapshot
// keeps the original wording, survives site changes and can be re-read by any reviewer.

const SKIP_EXT = /\.(png|jpe?g|gif|webp|svg|ico|css|js|mjs|map|woff2?|ttf|eot|zip|gz|tgz|mp4|mp3|webm|exe|dmg|xml|json|rss)$/i;

export async function fetchSource(p, id, flags) {
  if (!id) throw new SgError('usage: spec-gen source fetch <SRC-ID> [--max-pages 30] [--scope <url-prefix>] [--delay ms]');
  const s = loadRegistry(p).sources.find((x) => x.id === String(id).toUpperCase());
  if (!s) throw new SgError(`source ${id} not found`);
  if (!/^https?:\/\//.test(s.location)) throw new SgError(`${s.id} is not a URL source`);

  const start = new URL(s.location);
  start.hash = '';
  // default scope: the start page's directory (https://x/manual/ for https://x/manual/index.html)
  const scope = typeof flags.scope === 'string' ? flags.scope : start.href.replace(/[^/]*$/, '');
  const maxPages = Number(flags.maxPages ?? p.config.sources?.fetch_max_pages ?? 30);
  const delay = Number(flags.delay ?? 300);
  const version = readJson(path.join(PKG_ROOT, 'package.json'), {}).version;
  const headers = { 'user-agent': `spec-gen/${version} (documentation snapshot)`, accept: 'text/html,application/pdf;q=0.9,*/*;q=0.5' };

  const disallow = await robots(start.origin, headers);
  const allowed = (u) => {
    const url = new URL(u);
    return u.startsWith(scope) && !SKIP_EXT.test(url.pathname) && !disallow.some((d) => url.pathname.startsWith(d));
  };
  if (!allowed(start.href)) throw new SgError(`${start.href} is disallowed by robots.txt or outside --scope`);

  const outDir = path.join(p.ws, 'sources', 'converted', s.id);
  fs.rmSync(outDir, { recursive: true, force: true }); // a fresh snapshot each time
  ensureDir(outDir);

  const queue = [start.href];
  const seen = new Set(queue);
  const pages = [];
  const failures = [];
  while (queue.length && pages.length < maxPages) {
    const url = queue.shift();
    if (pages.length || failures.length) await new Promise((r) => setTimeout(r, delay));
    let res;
    try {
      res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    } catch (e) {
      failures.push({ url, error: e.cause?.code ?? e.name ?? String(e) });
      continue;
    }
    if (!res.ok) {
      failures.push({ url, error: `HTTP ${res.status}` });
      continue;
    }
    const n = String(pages.length + 1).padStart(3, '0');
    const slug = slugOf(new URL(res.url));
    const type = res.headers.get('content-type') ?? '';
    if (/application\/pdf/.test(type)) {
      const file = `${n}-${slug}.pdf`;
      fs.writeFileSync(path.join(outDir, file), Buffer.from(await res.arrayBuffer()));
      pages.push({ n, url: res.url, title: '(PDF)', file, chars: null });
      continue;
    }
    if (!/text\/html|application\/xhtml/.test(type)) continue;
    const html = await res.text();
    const { title, markdown } = htmlToMarkdown(html);
    const file = `${n}-${slug}.md`;
    writeText(
      path.join(outDir, file),
      `---\nsource: ${s.id}\nurl: ${res.url}\ntitle: ${JSON.stringify(title)}\nfetched: ${new Date().toISOString()}\n---\n\n${markdown}\n`,
    );
    pages.push({ n, url: res.url, title, file, chars: markdown.length });
    for (const link of extractLinks(html, res.url)) {
      if (!seen.has(link) && allowed(link)) {
        seen.add(link);
        queue.push(link);
      }
    }
  }

  const thin = pages.filter((x) => x.chars !== null && x.chars < 200);
  const index = [
    `# Snapshot: ${s.id} ${s.title}`,
    '',
    `- start: ${start.href}`,
    `- scope: ${scope}`,
    `- fetched: ${new Date().toISOString()} (${pages.length} page(s), ${failures.length} failure(s), ${queue.length} not fetched: limit ${maxPages})`,
    '',
    '| # | title | url | file | chars |',
    '|---|---|---|---|---:|',
    ...pages.map((x) => `| ${x.n} | ${x.title.replace(/\|/g, '\\|')} | ${x.url} | [${x.file}](${x.file}) | ${x.chars ?? ''} |`),
    ...(failures.length ? ['', '## Failures', '', ...failures.map((f) => `- ${f.url} — ${f.error}`)] : []),
    ...(queue.length ? ['', '## Not fetched (page limit)', '', ...queue.slice(0, 200).map((u) => `- ${u}`)] : []),
  ];
  writeText(path.join(outDir, 'index.md'), `${index.join('\n')}\n`);

  await withLock(path.join(p.locks, 'registry'), () => {
    const reg = loadRegistry(p);
    const entry = reg.sources.find((x) => x.id === s.id);
    entry.snapshot = `converted/${s.id}/index.md`;
    entry.snapshot_pages = pages.length;
    entry.updated = today();
    writeYaml(p.registry, reg, HEADER);
  });

  console.log(`fetched ${pages.length} page(s) → ${p.rel(path.join(outDir, 'index.md'))}`);
  if (failures.length) console.log(`  ${failures.length} failure(s) — see index.md (login required? save those pages into inbox/ instead)`);
  if (queue.length) console.log(`  ${queue.length} more page(s) in scope were not fetched (raise --max-pages or narrow --scope)`);
  if (pages.length && thin.length / pages.length > 0.5) {
    console.log('  ! most pages have almost no text — the site is probably rendered by JavaScript. Use WebFetch, or save pages from a browser into inbox/.');
  }
  return pages.length ? 0 : 1;
}

async function robots(origin, headers) {
  try {
    const res = await fetch(`${origin}/robots.txt`, { headers, signal: AbortSignal.timeout(10000) });
    return res.ok ? parseRobots(await res.text()) : [];
  } catch {
    return [];
  }
}

function slugOf(url) {
  const s = (url.pathname + (url.search ? `-${url.search}` : ''))
    .replace(/\.(html?|php|aspx?)$/i, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
    .slice(0, 60);
  return s || 'index';
}
