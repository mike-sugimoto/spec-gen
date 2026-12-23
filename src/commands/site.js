import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { satisfiesMin, siteNodeRequirement } from '../lib/env.js';
import { ASSETS, loadCatalog, loadDeferred, loadProject, loadRegistry, resolveTemplate, SgError } from '../lib/project.js';
import { exists, listFiles, readJson, readText, sha256Text, writeJson, writeText, writeBinary } from '../lib/fsutil.js';
import { isOwnedSiteFile, SHIPPED_BEFORE_RECORD, SITE_FILES_RECORD } from '../lib/site-files.js';
import { parseFrontmatter, stringifyFrontmatter } from '../lib/frontmatter.js';
import { allFeatures } from '../lib/features.js';
import { loadPages, pageDir, shotsOf } from '../lib/pages.js';
import { active, areaDiagram, areaOverviewFile, areaSlug, featuresByGroup, loadOutline, outlineIndex, systemDiagram } from '../lib/outline.js';
import { exportDesigns, moduleDiagram } from '../lib/designdata.js';
import { docLocale, localeOf, localizedFiles, tr } from '../lib/locale.js';

export async function run(_cmd, { positionals, flags }) {
  const p = loadProject();
  const [sub] = positionals;
  if (sub === 'init') return init(p, flags);
  if (sub === 'sync') return sync(p, flags);
  if (sub === 'update') return update(p);
  throw new SgError('usage: spec-gen site init | site sync [--include-drafts] | site update');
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
  for (const { rel, file } of localizedFiles(ASSETS, 'site', docLocale())) {
    const to = path.join(p.site, rel);
    if (exists(to) && !flags.force) continue;
    writeText(to, render(readText(file), v));
    written++;
  }
  recordOwnedFiles(p);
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

const siteHash = (text) => sha256Text(text.replace(/\r\n/g, '\n'));

/** The owned site files as this version ships them. */
const ownedFiles = (p) =>
  localizedFiles(ASSETS, 'site', docLocale())
    .filter(({ rel }) => isOwnedSiteFile(rel))
    .map(({ rel, file }) => ({ rel, content: render(readText(file), vars(p)) }));

/** Record the owned files that are exactly as this version ships them (a file the user kept differently stays unrecorded). */
function recordOwnedFiles(p) {
  const record = readJson(path.join(p.site, SITE_FILES_RECORD), { files: {} });
  for (const { rel, content } of ownedFiles(p)) {
    const to = path.join(p.site, rel);
    if (exists(to) && siteHash(readText(to)) === siteHash(content)) record.files[rel] = siteHash(content);
  }
  writeJson(path.join(p.site, SITE_FILES_RECORD), record);
}

/**
 * Bring the site's spec-gen-owned files (astro.config.mjs, package.json, themes, …) to this version.
 * A file is replaced only when it is as spec-gen last wrote it (its recorded hash, or for a site from before
 * the record, any shipped version); a file the user changed is kept and the new version saved beside it as *.sg-new.
 */
export function refreshSite(p) {
  const result = { written: [], conflicts: [] };
  if (!exists(path.join(p.site, 'astro.config.mjs'))) return result;
  const recordPath = path.join(p.site, SITE_FILES_RECORD);
  const record = readJson(recordPath, { files: {} });
  for (const { rel, content } of ownedFiles(p)) {
    const to = path.join(p.site, rel);
    const next = siteHash(content);
    if (exists(to)) {
      const current = siteHash(readText(to));
      if (current === next) {
        record.files[rel] = next;
        continue;
      }
      const unedited = record.files[rel] ? current === record.files[rel] : (SHIPPED_BEFORE_RECORD[rel] ?? []).includes(current);
      if (!unedited) {
        // the user's edit of a file spec-gen has not changed since: nothing to merge
        const shipped = SHIPPED_BEFORE_RECORD[rel] ?? [];
        if ((record.files[rel] ?? (shipped.length === 1 ? shipped[0] : null)) === next) continue;
        writeText(`${to}.sg-new`, content);
        result.conflicts.push(rel);
        continue;
      }
    }
    writeText(to, content);
    record.files[rel] = next;
    result.written.push(rel);
  }
  writeJson(recordPath, record);
  return result;
}

/** What `site update` and `install` print after refreshSite. */
export function reportSiteRefresh(p, { written, conflicts }) {
  const dir = p.rel(p.site);
  if (written.length) console.log(`  docs site updated: ${written.map((r) => `${dir}/${r}`).join(', ')}`);
  if (conflicts.length) {
    console.log(`  docs site files modified by you (new version saved as *.sg-new, please merge):`);
    for (const r of conflicts) console.log(`    - ${dir}/${r}`);
  }
  if (written.includes('package.json')) console.log(`  → run \`cd ${dir} && npm install\`, then \`npx spec-gen site sync\``);
  else if (written.length) console.log('  → run `npx spec-gen site sync`');
  const customFile = path.join(p.installDir, 'custom', 'config.yaml');
  const custom = exists(customFile) ? YAML.parse(readText(customFile))?.site?.theme : undefined;
  if (written.length && custom && custom !== 'notes') {
    console.log(`  note: .spec-gen/custom/config.yaml sets site.theme: ${custom}. The default look is now "notes"; remove that line (or set notes) to use it.`);
  }
}

function update(p) {
  const r = refreshSite(p);
  if (!exists(path.join(p.site, 'astro.config.mjs'))) throw new SgError('site not initialized. Run `spec-gen site init` first.');
  if (!r.written.length && !r.conflicts.length) console.log(`docs site files are up to date (${p.rel(p.site)}/)`);
  reportSiteRefresh(p, r);
  return 0;
}

/** BCP 47 code for <html lang>: Japanese, a code given as the language itself ("fr", "pt-BR"), or a known name. */
const LANG_CODES = { english: 'en', french: 'fr', german: 'de', spanish: 'es', portuguese: 'pt', italian: 'it', korean: 'ko', chinese: 'zh' };
export function langCode(language) {
  const l = String(language ?? '').trim();
  if (localeOf(l) === 'ja') return 'ja';
  if (/^[a-z]{2}(-[a-z]+)?$/i.test(l)) return l;
  return LANG_CODES[l.toLowerCase().match(/^[a-z]+/)?.[0]] ?? 'en';
}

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
      emit('pages/index.md', section.index_title ?? tr('ページ一覧', 'Pages'), pageIndex(pages, siteBase));
      for (const pg of pages) emit(pg.rel, pg.title, pg.body);
      items.push({ slug: 'pages' });
      items.push(...pages.map((pg) => ({ slug: pg.slug })));
    }
    if (section.generate === 'features' || section.generate === 'modules') {
      const kind = section.generate === 'modules' ? 'module' : 'feature';
      const base = kind === 'module' ? 'design' : 'features';
      const outline = kind === 'feature' && section.group_by === 'outline' ? loadOutline(p) : null;
      // group_by: outline without an outline.yaml falls back to the categories
      const groupBy = section.group_by === 'outline' ? 'category' : section.group_by;
      const { pages, groups } = featurePages(p, includeDrafts, groupBy, kind, pageLinks, siteBase, outline);
      let intro = '';
      if (kind === 'module') intro = designIntro(p, siteBase);
      if (outline) intro = `${systemDiagram(outline, outline.title ?? p.config.project.name, featuresByGroup(loadCatalog(p)))}\n\n`;
      emit(`${base}/index.md`, section.index_title ?? (kind === 'module' ? tr('モジュール一覧', 'Modules') : tr('機能一覧', 'Features')), intro + featureIndex(pages, kind, !!outline));
      for (const pg of pages) {
        emit(pg.rel, pg.title, pg.body, pg.draft ? { sidebar: { badge: { text: 'draft', variant: 'caution' } } } : {});
      }
      if (kind === 'feature') featureCount = pages.length;
      items.push({ slug: base });
      if (outline) {
        for (const area of outlineSidebar(p, outline, pages, includeDrafts, siteBase, emit)) items.push(area);
      } else {
        for (const [label, list] of groups) {
          if (label === null) items.push(...list.map((pg) => ({ slug: pg.slug })));
          else items.push({ label, collapsed: false, items: list.map((pg) => ({ slug: pg.slug })) });
        }
      }
    }
    for (const page of section.pages ?? []) {
      const rel = `${page.slug}.md`;
      let body;
      if (page.generate === 'sources') body = sourcesTable(p);
      else if (page.generate === 'coverage') body = coveragePage(p);
      else if (page.generate === 'deferred') body = deferredTable(p);
      else if (page.from && exists(path.join(p.ws, page.from))) body = stripHead(readText(path.join(p.ws, page.from)), page.title);
      else body = tr(`:::note\nこのページの元資料（\`${p.config.paths.workspace}/${page.from ?? '?'}\`）はまだありません。\n:::`, `:::note\nThe source of this page (\`${p.config.paths.workspace}/${page.from ?? '?'}\`) does not exist yet.\n:::`);
      emit(rel, page.title, linkEvidence(p, body));
      if (page.slug !== 'index') items.push({ slug: page.slug });
    }
    if (items.length) sidebar.push({ label: section.label, items });
  }
  if (!generated.includes('index.md')) {
    emit('index.md', structure.title ?? p.config.project.name, tr(`${p.config.project.name} の仕様書です。左のメニューから参照してください。`, `Specification of ${p.config.project.name}. Use the menu on the left.`));
  }

  // theme
  const theme = p.config.site.theme ?? 'notes';
  const themeOut = path.join(p.site, 'src', 'styles', 'theme.css');
  // base styles (diagram sizing etc.) always come from the installed package so existing sites get fixes on sync
  const base = readText(path.join(ASSETS, 'site', 'themes', '_base.css'));
  // the site's own copy wins; a built-in theme added after `site init` comes from the package
  const themeFile = [path.join(p.site, 'themes', `${theme}.css`), path.join(ASSETS, 'site', 'themes', `${theme}.css`)].find(exists);
  let themeCss = '';
  if (themeFile) themeCss = readText(themeFile);
  else if (theme === 'default') themeCss = '/* theme: default — Starlight standard look. Selected by site.theme */\n';
  else console.log(`warning: theme "${theme}" not found in ${p.rel(path.join(p.site, 'themes'))}/`);
  if (themeFile || theme === 'default') writeText(themeOut, `${base}\n${themeCss}`);
  const opts = themeOptions(themeCss);

  writeJson(path.join(p.site, 'sg-site.json'), {
    title: structure.title ?? tr(`${p.config.project.name} 仕様書`, `${p.config.project.name} Specification`),
    site: p.config.site.site_url ?? '',
    base: p.config.site.base ?? '/',
    lang: langCode(p.config.document_language),
    localeLabel: p.config.document_language,
    fonts: opts.fonts ?? '',
    diagrams: opts.diagrams === 'drawio' ? 'drawio' : 'auto',
    colorScheme: ['dark', 'light'].includes(opts['color-scheme']) ? opts['color-scheme'] : 'auto',
    sidebar,
  });
  writeJson(genList, { files: generated.sort() });
  console.log(`synced ${generated.length} page(s) (${featureCount} feature spec(s)${includeDrafts ? ', drafts included' : ''}) → ${p.rel(docsDir)}/`);
  return 0;
}

/**
 * Settings a theme asks of astro.config.mjs, written as `@sg <key> <value>` lines in its CSS comments:
 * `fonts` (a stylesheet URL loaded in <head>) and `diagrams` (`drawio` = neutral Mermaid theme with
 * orthogonal ELK edges, coloured by the theme's CSS; otherwise Mermaid's own light/dark themes) and
 * `color-scheme` (`dark` / `light` = the mode a first-time visitor sees; otherwise the device setting).
 */
export function themeOptions(css) {
  const opts = {};
  for (const m of String(css).matchAll(/^\s*(?:\/\*)?\s*@sg\s+(fonts|diagrams|color-scheme)\s+(\S+)/gm)) opts[m[1]] = m[2].replace(/\*\/$/, '');
  return opts;
}

function featurePages(p, includeDrafts, groupBy, kind = 'feature', pageLinks = new Map(), siteBase = '/', outline = null) {
  const feats = allFeatures(p, kind).filter((f) => f.hasSpec && (f.status === 'done' || includeDrafts));
  const idx = outlineIndex(outline);
  const pages = feats.map((f) => {
    const { body } = parseFrontmatter(readText(f.spec));
    const slug = `${kind === 'module' ? 'design' : 'features'}/${f.name.toLowerCase()}`;
    const draft = f.status !== 'done';
    const what = kind === 'module' ? tr('詳細設計書', 'module design') : tr('機能仕様', 'feature spec');
    const banner = draft ? tr(`:::caution[ドラフト（${f.status}）]\nこの${what}はレビュー完了前の下書きです。\n:::\n\n`, `:::caution[Draft (${f.status})]\nThis ${what} is a draft; its review is not finished.\n:::\n\n`) : '';
    // where the feature sits in the outline, linked to its 大項目 page
    const hit = f.outline ? idx.get(f.outline) : null;
    const crumb = hit?.kind === 'group'
      ? `> ${tr('位置づけ', 'Position')}: [${hit.area.id} ${hit.area.title}](${siteBase}features/${areaSlug(hit.area).toLowerCase()}/) > ${hit.node.id} ${hit.node.title}\n\n`
      : '';
    return {
      id: f.id,
      slug,
      rel: `${slug}.md`,
      title: `${f.id} ${f.title}`,
      outline: f.outline ?? null,
      category: f.category ?? null,
      status: f.status,
      draft,
      body: crumb + banner + linkEvidence(p, stripHead(body, f.title)) + usedOnPages(pageLinks.get(f.id), siteBase),
    };
  });
  const groups = new Map();
  for (const pg of pages) {
    const key = groupBy === 'category' ? pg.category ?? tr('その他', 'Other') : null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(pg);
  }
  return { pages, groups };
}

function featureIndex(pages, kind = 'feature', byOutline = false) {
  const what = kind === 'module' ? tr('詳細設計書', 'module design') : tr('機能仕様', 'feature spec');
  if (!pages.length) return tr(`:::note\n公開できる${what}はまだありません（status が done のものだけが公開されます）。\n:::`, `:::note\nNo ${what} can be published yet (only those with status done are published).\n:::`);
  const rows = pages.map((pg) => `| [${pg.id}](./${pg.slug.split('/').pop()}/) | ${pg.title.replace(`${pg.id} `, '')} | ${(byOutline ? pg.outline : pg.category) ?? ''} | ${pg.status} |`);
  return [`| ID | ${kind === 'module' ? tr('モジュール', 'Module') : tr('機能名', 'Feature')} | ${byOutline ? tr('中項目', 'Group') : tr('カテゴリ', 'Category')} | ${tr('状態', 'Status')} |`, '|---|---|---|---|', ...rows].join('\n');
}

/**
 * Functional specs under the outline: one page per 大項目 (its reviewed overview, or a generated stub with the structure
 * diagram until the overview is written), then its 中項目 with their features. Returns the sidebar entries.
 */
function outlineSidebar(p, outline, pages, includeDrafts, siteBase, emit) {
  const byGroup = new Map();
  for (const pg of pages) if (pg.outline) (byGroup.get(pg.outline) ?? byGroup.set(pg.outline, []).get(pg.outline)).push(pg);
  const catalogByGroup = featuresByGroup(loadCatalog(p));
  const pageById = new Map(pages.map((pg) => [pg.id, pg]));
  const out = [];
  for (const a of outline.areas.filter(active)) {
    const slug = `features/${areaSlug(a).toLowerCase()}`;
    const file = areaOverviewFile(p, a);
    const written = exists(file) ? parseFrontmatter(readText(file)) : null;
    let body;
    if (written && (written.data.stamp || includeDrafts)) {
      body = (written.data.stamp ? '' : tr(':::caution[ドラフト]\nこの概要書はレビュー完了前の下書きです。\n:::\n\n', ':::caution[Draft]\nThis overview is a draft; its review is not finished.\n:::\n\n')) + linkEvidence(p, stripHead(written.body, a.title));
    } else {
      const groups = a.groups.filter(active).map((g) => {
        const list = (catalogByGroup.get(g.id) ?? []).map((f) => {
          const pg = pageById.get(f.id);
          return `- ${pg ? `[${f.id} ${f.title}](${siteBase}${pg.slug}/)` : `${f.id} ${f.title}${tr('（作成中）', ' (in progress)')}`}`;
        });
        return `### ${g.id} ${g.title}\n\n${g.summary ?? ''}\n\n${list.join('\n') || tr('- （機能なし）', '- (no features)')}`;
      });
      body = `:::note\n${tr('この大項目の概要書はまだありません。骨子と機能の一覧を示します。', 'The overview of this area is not written yet. Its skeleton and features are listed below.')}\n:::\n\n${a.summary ?? ''}\n\n${areaDiagram(a, catalogByGroup)}\n\n${groups.join('\n\n')}`;
    }
    emit(`${slug}.md`, `${a.id} ${a.title}`, body);
    const items = [{ slug }];
    for (const g of a.groups.filter(active)) {
      const list = byGroup.get(g.id) ?? [];
      if (list.length) items.push({ label: `${g.id} ${g.title}`, collapsed: true, items: list.map((pg) => ({ slug: pg.slug })) });
    }
    out.push({ label: `${a.id} ${a.title}`, collapsed: false, items });
  }
  const unplaced = pages.filter((pg) => !pg.outline);
  if (unplaced.length) out.push({ label: tr('その他', 'Other'), collapsed: true, items: unplaced.map((pg) => ({ slug: pg.slug })) });
  return out;
}

/** Design index intro: the module dependency diagram and the machine-readable index (also published as JSON). */
function designIntro(p, siteBase) {
  const r = exportDesigns(p);
  if (!r.data.modules.length) return '';
  const out = path.join(p.site, 'public', 'sg-data', 'design-index.json');
  writeJson(out, r.data);
  const url = `${siteBase}sg-data/design-index.json`;
  return `${moduleDiagram(r.data)}\n\n${tr(`AI エージェントやツール向けに、全モジュールの入口・インターフェース・データ・依存関係を [JSON](${url}) でも公開しています。`, `For AI agents and tools, the entry points, interfaces, data and dependencies of all modules are also published as [JSON](${url}).`)}\n\n`;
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
  return `\n\n## ${tr('この機能を使うページ', 'Pages that use this feature')}\n\n${list.map((x) => `- [${x.id} ${x.title}](${siteBase}${x.slug}/)`).join('\n')}\n`;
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
      return f ? `- [${f.id} ${f.title}](${siteBase}${featureSlug(f)}/)${f.status === 'done' ? '' : tr('（作成中）', ' (in progress)')}` : `- ${id}`;
    });
    if (links.length) body += `\n\n## ${tr('機能仕様へのリンク', 'Feature specs')}\n\n${links.join('\n')}\n`;
    out.push({ id: pg.id, slug, rel: `${slug}.md`, title: `${pg.id} ${pg.title}`, surface: pg.surface, route: pg.route, features: pg.features ?? [], thumb: shots[0] ? `${imgBase}${shots[0]}` : null, summary: pg.summary ?? '', body });
  }
  return out;
}

const surfaceLabel = (s) => ({ screen: tr('画面', 'Screen'), api: 'API', command: tr('コマンド', 'Command') })[s] ?? s;

function pageIndex(pages, siteBase) {
  if (!pages.length) return tr(':::note\n公開できるページはまだありません。\n:::', ':::note\nNo pages can be published yet.\n:::');
  const rows = pages.map((pg) => {
    const thumb = pg.thumb ? `<img src="${pg.thumb}" alt="${pg.title.replace(/"/g, '&quot;')}" width="160" />` : '';
    return `| ${thumb} | [${pg.title}](${siteBase}${pg.slug}/) | ${surfaceLabel(pg.surface)} | ${pg.summary.replace(/\|/g, '\\|')} | ${pg.features.length} |`;
  });
  return [tr('画面（またはシステムの入口）ごとにまとめています。各ページから、その画面で使う機能の仕様へ進めます。', 'One page per screen (or other entry to the system). Each page links to the specs of the features used there.'), '', tr('| 画面 | ページ | 種別 | 概要 | 機能数 |', '| Screen | Page | Type | Summary | Features |'), '|---|---|---|---|---:|', ...rows].join('\n');
}

/** Appendix page: the latest `spec-gen coverage` report (without the long unit lists). */
function coveragePage(p) {
  const f = path.join(p.ws, 'survey', 'coverage', 'code-units.md');
  if (!exists(f)) return tr(':::note\nまだ集計されていません（`npx spec-gen coverage`）。\n:::', ':::note\nNot calculated yet (`npx spec-gen coverage`).\n:::');
  return readText(f).replace(/^# [^\n]*\n/, '');
}

function sourcesTable(p) {
  const rows = loadRegistry(p).sources.filter((s) => s.status !== 'excluded');
  if (!rows.length) return tr('（登録された資料はありません）', '(No documents are registered)');
  return [tr('| ID | 種別 | 資料名 | 所在 |', '| ID | Type | Document | Location |'), '|---|---|---|---|', ...rows.map((s) => `| ${s.id} | ${s.type} | ${s.title} | \`${s.location}\` |`)].join('\n');
}

function deferredTable(p) {
  const items = loadDeferred(p).items;
  if (!items.length) return tr('（未解決事項はありません）', '(No open items)');
  return [
    tr('| ID | 種別 | 内容 | 関連機能 | 状態 | 解決内容 |', '| ID | Type | Item | Features | Status | Resolution |'),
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

