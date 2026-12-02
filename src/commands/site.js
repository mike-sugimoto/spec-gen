import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { satisfiesMin, siteNodeRequirement } from '../lib/env.js';
import { ASSETS, featureDirs, loadDeferred, loadProject, loadRegistry, resolveTemplate, SgError } from '../lib/project.js';
import { exists, listFiles, readJson, readText, writeJson, writeText, writeBinary } from '../lib/fsutil.js';
import { parseFrontmatter, stringifyFrontmatter } from '../lib/frontmatter.js';
import { allFeatures } from '../lib/features.js';
import { loadPages, pageDir, shotsOf } from '../lib/pages.js';

export async function run(_cmd, { positionals, flags }) {
  const p = loadProject();
  const [sub] = positionals;
  if (sub === 'init') return init(p, flags);
  if (sub === 'sync') return sync(p, flags);
  throw new SgError('usage: spec-gen site init | site sync [--include-drafts]');
}

const vars = (p) => ({
  WS: p.config.paths.workspace,
  SITE: p.config.paths.site,
  PROJECT: p.config.project.name,
});
const render = (text, v) => text.replace(/\{\{(WS|SITE|PROJECT)\}\}/g, (_, k) => v[k]);

function init(p, flags) {
  const v = vars(p);
  let written = 0;
  for (const rel of listFiles(path.join(ASSETS, 'site'))) {
    const to = path.join(p.site, rel);
    if (exists(to) && !flags.force) continue;
    writeText(to, render(readText(path.join(ASSETS, 'site', rel)), v));
    written++;
  }
  const wf = path.join(p.root, '.github', 'workflows', 'deploy-docs.yml');
  if (!exists(wf) || flags.force) {
    writeText(wf, render(readText(path.join(ASSETS, 'github', 'deploy-docs.yml')), v));
    written++;
  }
  const need = siteNodeRequirement(p.site);
  if (need.range && !satisfiesMin(process.version, need.range)) {
    console.log(`! Node ${process.version} is too old for the docs site (${need.from} needs ${need.range}). Upgrade Node before \`npm install\` / \`npm run build\`.`);
  }
  console.log(`site scaffolded in ${p.rel(p.site)}/ (${written} files) + .github/workflows/deploy-docs.yml
Next:
  cd ${p.rel(p.site)} && npm install     # creates package-lock.json (needed by the Pages action)
  npx spec-gen site sync               # publish workspace content
  (cd ${p.rel(p.site)} && npm run dev)   # preview`);
  return 0;
}

const langCode = (l) => (/日本|japanese|ja/i.test(l) ? 'ja' : /english|en/i.test(l) ? 'en' : 'ja');

function sync(p, flags) {
  if (!exists(path.join(p.site, 'astro.config.mjs'))) throw new SgError('site not initialized. Run `spec-gen site init` first.');
  const docsDir = path.join(p.site, 'src', 'content', 'docs');
  const genList = path.join(p.site, '.sg-generated.json');
  // remove only files we generated last time (user-added pages survive)
  for (const rel of readJson(genList, { files: [] }).files) fs.rmSync(path.join(docsDir, rel), { force: true });
  const generated = [];
  const emit = (rel, title, body, extra = {}) => {
    writeText(path.join(docsDir, rel), stringifyFrontmatter({ title, ...extra }, `\n${body.trim()}\n`));
    generated.push(rel);
  };

  const structure = YAML.parse(render(readText(resolveTemplate(p, 'root-structure')), vars(p)));
  const includeDrafts = flags.includeDrafts || p.config.site.include_drafts;
  const sidebar = [];
  let featureCount = 0;
  const siteBase = (p.config.site.base ?? '/').replace(/\/?$/, '/');
  const publicPages = path.join(p.site, 'public', 'sg-pages');
  fs.rmSync(publicPages, { recursive: true, force: true }); // regenerated below
  const pageLinks = pageBacklinks(p);

  for (const section of structure.sections ?? []) {
    const items = [];
    if (section.generate === 'pages') {
      const pages = pageSitePages(p, siteBase, publicPages);
      emit('pages/index.md', section.index_title ?? 'ページ一覧', pageIndex(pages, siteBase));
      for (const pg of pages) emit(pg.rel, pg.title, pg.body);
      items.push({ slug: 'pages' });
      items.push(...pages.map((pg) => ({ slug: pg.slug })));
    }
    if (section.generate === 'features' || section.generate === 'modules') {
      const kind = section.generate === 'modules' ? 'module' : 'feature';
      const base = kind === 'module' ? 'design' : 'features';
      const { pages, groups } = featurePages(p, includeDrafts, section.group_by, kind, pageLinks, siteBase);
      emit(`${base}/index.md`, section.index_title ?? (kind === 'module' ? 'モジュール一覧' : '機能一覧'), featureIndex(pages, kind));
      for (const pg of pages) {
        emit(pg.rel, pg.title, pg.body, pg.draft ? { sidebar: { badge: { text: 'draft', variant: 'caution' } } } : {});
      }
      if (kind === 'feature') featureCount = pages.length;
      items.push({ slug: base });
      for (const [label, list] of groups) {
        if (label === null) items.push(...list.map((pg) => ({ slug: pg.slug })));
        else items.push({ label, collapsed: false, items: list.map((pg) => ({ slug: pg.slug })) });
      }
    }
    for (const page of section.pages ?? []) {
      const rel = `${page.slug}.md`;
      let body;
      if (page.generate === 'sources') body = sourcesTable(p);
      else if (page.generate === 'coverage') body = coveragePage(p);
      else if (page.generate === 'deferred') body = deferredTable(p);
      else if (page.from && exists(path.join(p.ws, page.from))) body = stripHead(readText(path.join(p.ws, page.from)), page.title);
      else body = `:::note\nこのページの元資料（\`${p.config.paths.workspace}/${page.from ?? '?'}\`）はまだありません。\n:::`;
      emit(rel, page.title, linkEvidence(p, body));
      if (page.slug !== 'index') items.push({ slug: page.slug });
    }
    if (items.length) sidebar.push({ label: section.label, items });
  }
  if (!generated.includes('index.md')) {
    emit('index.md', structure.title ?? p.config.project.name, `${p.config.project.name} の仕様書です。左のメニューから参照してください。`);
  }

  // theme
  const theme = p.config.site.theme ?? 'default';
  const themeFile = path.join(p.site, 'themes', `${theme}.css`);
  const themeOut = path.join(p.site, 'src', 'styles', 'theme.css');
  // base styles (diagram sizing etc.) always come from the installed package so existing sites get fixes on sync
  const base = readText(path.join(ASSETS, 'site', 'themes', '_base.css'));
  if (exists(themeFile)) writeText(themeOut, `${base}\n${readText(themeFile)}`);
  else if (theme === 'default') writeText(themeOut, `${base}\n/* theme: default — Starlight standard look. Selected by site.theme */\n`);
  else console.log(`warning: theme "${theme}" not found in ${p.rel(path.join(p.site, 'themes'))}/`);

  writeJson(path.join(p.site, 'sg-site.json'), {
    title: structure.title ?? `${p.config.project.name} 仕様書`,
    site: p.config.site.site_url ?? '',
    base: p.config.site.base ?? '/',
    lang: langCode(p.config.document_language),
    localeLabel: p.config.document_language,
    sidebar,
  });
  writeJson(genList, { files: generated.sort() });
  console.log(`synced ${generated.length} page(s) (${featureCount} feature spec(s)${includeDrafts ? ', drafts included' : ''}) → ${p.rel(docsDir)}/`);
  return 0;
}

function featurePages(p, includeDrafts, groupBy, kind = 'feature', pageLinks = new Map(), siteBase = '/') {
  const feats = allFeatures(p, kind).filter((f) => f.hasSpec && (f.status === 'done' || includeDrafts));
  const pages = feats.map((f) => {
    const { body } = parseFrontmatter(readText(featureDirs(p, kind).find((x) => x.id === f.id).spec));
    const slug = `${kind === 'module' ? 'design' : 'features'}/${f.name.toLowerCase()}`;
    const draft = f.status !== 'done';
    const what = kind === 'module' ? '詳細設計書' : '機能仕様';
    const banner = draft ? `:::caution[ドラフト（${f.status}）]\nこの${what}はレビュー完了前の下書きです。\n:::\n\n` : '';
    return {
      id: f.id,
      slug,
      rel: `${slug}.md`,
      title: `${f.id} ${f.title}`,
      category: f.category ?? null,
      status: f.status,
      draft,
      body: banner + linkEvidence(p, stripHead(body, f.title)) + usedOnPages(pageLinks.get(f.id), siteBase),
    };
  });
  const groups = new Map();
  for (const pg of pages) {
    const key = groupBy === 'category' ? pg.category ?? 'その他' : null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(pg);
  }
  return { pages, groups };
}

function featureIndex(pages, kind = 'feature') {
  const what = kind === 'module' ? '詳細設計書' : '機能仕様';
  if (!pages.length) return `:::note\n公開できる${what}はまだありません（status が done のものだけが公開されます）。\n:::`;
  const rows = pages.map((pg) => `| [${pg.id}](./${pg.slug.split('/').pop()}/) | ${pg.title.replace(`${pg.id} `, '')} | ${pg.category ?? ''} | ${pg.status} |`);
  return [`| ID | ${kind === 'module' ? 'モジュール' : '機能名'} | カテゴリ | 状態 |`, '|---|---|---|---|', ...rows].join('\n');
}

// ---------------------------------------------------------------- pages (screens / external interfaces)

const featureSlug = (f) => `features/${f.name.toLowerCase()}`;

/** F-xxx → pages that list it (for the "used on" backlink at the end of a feature spec). */
function pageBacklinks(p) {
  const m = new Map();
  for (const pg of loadPages(p).filter((x) => !x.out_of_scope)) {
    const d = pageDir(p, pg.id);
    if (!d || !exists(d.spec)) continue;
    for (const f of pg.features ?? []) m.set(f, [...(m.get(f) ?? []), { id: pg.id, title: pg.title, slug: `pages/${d.name.toLowerCase()}` }]);
  }
  return m;
}

function usedOnPages(list, siteBase) {
  if (!list?.length) return '';
  return `\n\n## この機能を使うページ\n\n${list.map((x) => `- [${x.id} ${x.title}](${siteBase}${x.slug}/)`).join('\n')}\n`;
}

/** Pages with a written page.md: body with images copied to public/sg-pages and links to the feature specs. */
function pageSitePages(p, siteBase, publicPages) {
  const feats = new Map(allFeatures(p).map((f) => [f.id, f]));
  const out = [];
  for (const pg of loadPages(p).filter((x) => !x.out_of_scope)) {
    const d = pageDir(p, pg.id);
    if (!d || !exists(d.spec)) continue;
    const slug = `pages/${d.name.toLowerCase()}`;
    const shots = shotsOf(p, pg.id);
    for (const s of shots) {
      writeBinary(path.join(publicPages, d.name, s), fs.readFileSync(path.join(d.dir, 'shots', s)));
    }
    const imgBase = `${siteBase}sg-pages/${d.name}/`;
    let body = linkEvidence(p, stripHead(readText(d.spec), pg.title)).replace(/\]\(shots\//g, `](${imgBase}`);
    const links = (pg.features ?? []).map((id) => {
      const f = feats.get(id);
      return f ? `- [${f.id} ${f.title}](${siteBase}${featureSlug(f)}/)${f.status === 'done' ? '' : '（作成中）'}` : `- ${id}`;
    });
    if (links.length) body += `\n\n## 機能仕様へのリンク\n\n${links.join('\n')}\n`;
    out.push({ id: pg.id, slug, rel: `${slug}.md`, title: `${pg.id} ${pg.title}`, surface: pg.surface, route: pg.route, features: pg.features ?? [], thumb: shots[0] ? `${imgBase}${shots[0]}` : null, summary: pg.summary ?? '', body });
  }
  return out;
}

const SURFACE_LABEL = { screen: '画面', api: 'API', command: 'コマンド' };

function pageIndex(pages, siteBase) {
  if (!pages.length) return ':::note\n公開できるページはまだありません。\n:::';
  const rows = pages.map((pg) => {
    const thumb = pg.thumb ? `<img src="${pg.thumb}" alt="${pg.title.replace(/"/g, '&quot;')}" width="160" />` : '';
    return `| ${thumb} | [${pg.title}](${siteBase}${pg.slug}/) | ${SURFACE_LABEL[pg.surface] ?? pg.surface} | ${pg.summary.replace(/\|/g, '\\|')} | ${pg.features.length} |`;
  });
  return ['画面（またはシステムの入口）ごとにまとめています。各ページから、その画面で使う機能の仕様へ進めます。', '', '| 画面 | ページ | 種別 | 概要 | 機能数 |', '|---|---|---|---|---:|', ...rows].join('\n');
}

/** Appendix page: the latest `spec-gen coverage` report (without the long unit lists). */
function coveragePage(p) {
  const f = path.join(p.ws, 'survey', 'coverage', 'code-units.md');
  if (!exists(f)) return ':::note\nまだ集計されていません（`npx spec-gen coverage`）。\n:::';
  return readText(f).replace(/^# [^\n]*\n/, '');
}

function sourcesTable(p) {
  const rows = loadRegistry(p).sources.filter((s) => s.status !== 'excluded');
  if (!rows.length) return '（登録された資料はありません）';
  return ['| ID | 種別 | 資料名 | 所在 |', '|---|---|---|---|', ...rows.map((s) => `| ${s.id} | ${s.type} | ${s.title} | \`${s.location}\` |`)].join('\n');
}

function deferredTable(p) {
  const items = loadDeferred(p).items;
  if (!items.length) return '（未解決事項はありません）';
  return [
    '| ID | 種別 | 内容 | 関連機能 | 状態 | 解決内容 |',
    '|---|---|---|---|---|---|',
    ...items.map((d) => `| ${d.id} | ${d.type} | ${d.title} | ${(d.features ?? []).join(', ')} | ${d.status} | ${d.resolution ?? ''} |`),
  ].join('\n');
}

/** Drop frontmatter and a leading H1 that duplicates the page title (Starlight renders the title). */
function stripHead(text, title) {
  let { body } = parseFrontmatter(text);
  body = body.replace(/^\s*#\s+[^\n]*\n/, (h) => (title && !h.includes(title) && !/^\s*#\s+[FM]-\d+/.test(h) ? h : ''));
  return body;
}

/** `ev:code:path#L1-L2` → link to the code host when site.code_base_url is set. */
function linkEvidence(p, body) {
  const base = p.config.site.code_base_url;
  if (!base) return body;
  return body.replace(/`ev:code:(?:SRC-\d+\/)?([^`#\s]+)(#L\d+(?:-L?\d+)?)?`/g, (_, file, frag = '') => {
    const anchor = frag.replace(/-(\d)/, '-L$1');
    return `[\`${file}${frag}\`](${base.replace(/\/$/, '')}/${file}${anchor})`;
  });
}

