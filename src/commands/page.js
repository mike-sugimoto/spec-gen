import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { findFeature, loadCatalog, loadProject, resolveTemplate, SgError, featureDirs } from '../lib/project.js';
import { ensureDir, exists, readText, sha256Text, slugify, withLock, writeJson, writeText } from '../lib/fsutil.js';
import { exclusionFor, loadInventory, loadScope, parseCodeRefs, refCovers } from '../lib/inventory.js';
import { UNIT_KINDS } from '../lib/inventory-patterns.js';
import { IMAGE_EXT, loadPages, needsParams, pageDir, pairImages, shotsMeta, shotsOf, SURFACES } from '../lib/pages.js';
import { stringifyFrontmatter, parseFrontmatter } from '../lib/frontmatter.js';

// `spec-gen page ...`
//   scaffold                  create pages/P-xxx-slug/page.md for every page in survey/pages.yaml
//   list [--json]             pages with surface, features, screenshots
//   check [--json]            validate pages.yaml (refs, entry-unit coverage, screenshots, comparison)
//   capture [P-xxx|--all]     screenshot screen pages with Playwright (optional dependency)
//   compare [P-xxx|--all]     pair document images with captures (similarity hint → compare.json for sg-page-reviewer)
export async function run(_cmd, { positionals, flags }) {
  const p = loadProject();
  const [sub, id] = positionals;
  switch (sub) {
    case 'scaffold':
      return withLock(path.join(p.locks, 'pages'), () => scaffold(p));
    case 'list':
    case undefined:
      return list(p, flags);
    case 'check':
      return check(p, flags);
    case 'capture':
      return capture(p, id, flags);
    case 'compare':
      return compare(p, id, flags);
    default:
      throw new SgError('usage: spec-gen page scaffold | list | check | capture [P-xxx|--all] [--base-url u] | compare [P-xxx|--all]');
  }
}

// ---------------------------------------------------------------- validation

/** Problems in survey/pages.yaml itself (no filesystem state beyond the catalog / inventory). */
export function validatePages(p) {
  const errors = [];
  const warnings = [];
  const pages = loadPages(p).filter((x) => !x.out_of_scope);
  const featureIds = new Set(loadCatalog(p).features.filter((f) => !f.out_of_scope).map((f) => f.id));
  const inv = loadInventory(p);
  const unitIds = new Set((inv?.units ?? []).map((u) => u.id));
  const ids = new Set();
  const inPage = new Set();
  for (const pg of pages) {
    const at = pg.id ?? '(no id)';
    if (!/^P-\d{3,}$/.test(String(pg.id))) errors.push(`${at}: id must look like P-001`);
    else if (ids.has(pg.id)) errors.push(`${at}: duplicate id`);
    ids.add(pg.id);
    if (!pg.title) errors.push(`${at}: title is required`);
    if (!SURFACES.includes(pg.surface)) errors.push(`${at}: surface must be one of ${SURFACES.join(' | ')}`);
    if (!pg.summary) warnings.push(`${at}: summary is empty`);
    if (!(pg.features ?? []).length) errors.push(`${at}: lists no feature — every page should lead to at least one feature`);
    for (const f of pg.features ?? []) {
      if (!featureIds.has(f)) errors.push(`${at}: feature ${f} is not in features.yaml`);
      inPage.add(f);
    }
    for (const u of pg.units ?? []) if (inv && !unitIds.has(u)) errors.push(`${at}: unit ${u} is not in the inventory`);
    if (pg.surface === 'screen' && !pg.route && !(pg.capture ?? []).length) warnings.push(`${at}: screen without \`route\` or \`capture\` steps — it cannot be captured automatically`);
    if (pg.surface !== 'screen' && !pg.external_spec) warnings.push(`${at}: ${pg.surface} page without \`external_spec\` (a SRC-id of the spec it is based on, or "code" when derived from the code)`);
    for (const c of pg.capture ?? []) {
      if (!c.name || !/^[\w.-]+$/.test(c.name)) errors.push(`${at}: capture step needs a file-safe \`name\` (letters, digits, - _ .)`);
      if (!c.url && !pg.route) errors.push(`${at}: capture step ${c.name ?? '?'} has no url`);
    }
  }
  for (const f of featureIds) if (!inPage.has(f)) warnings.push(`feature ${f} is on no page — add it to the page it is used from (or its own api / command page)`);
  return { pages, errors, warnings, inPage };
}

/** Entry units (screen / route / api / cli / job ...) that no page covers and scope.yaml does not exclude. */
export function uncoveredEntryUnits(p, pages) {
  const inv = loadInventory(p);
  if (!inv) return null;
  const scope = loadScope(p);
  const refs = pages.flatMap((pg) => parseCodeRefs((pg.evidence ?? []).map((e) => `\`${e}\``).join(' ')));
  const explicit = new Set(pages.flatMap((pg) => pg.units ?? []));
  const features = new Map(loadCatalog(p).features.map((f) => [f.id, f]));
  // a unit is covered through its feature too: a page lists features, features list evidence / units
  for (const pg of pages) {
    for (const fid of pg.features ?? []) {
      const f = features.get(fid);
      if (!f) continue;
      refs.push(...parseCodeRefs((f.evidence ?? []).map((e) => `\`${e}\``).join(' ')));
      for (const u of f.units ?? []) explicit.add(u);
    }
  }
  return inv.units.filter((u) => UNIT_KINDS[u.kind]?.entry && !exclusionFor(scope, u) && !explicit.has(u.id) && !refs.some((r) => refCovers(r, u)));
}

function check(p, flags) {
  const v = validatePages(p);
  const errors = [...v.errors];
  const warnings = [...v.warnings];
  const missing = uncoveredEntryUnits(p, v.pages);
  if (missing === null) warnings.push('no code inventory — entry-unit coverage not checked');
  else if (missing.length) {
    errors.push(`${missing.length} entry unit(s) are reachable from no page (list them in a page's \`units\`, or via its features' evidence; exclude with a reason in scope.yaml): ${missing.slice(0, 8).map((u) => `${u.kind} ${u.name}`).join(', ')}${missing.length > 8 ? ' …' : ''}`);
  }
  const mustShoot = p.config.capture?.require_screenshots !== false;
  for (const pg of v.pages.filter((x) => x.surface === 'screen')) {
    if (!shotsOf(p, pg.id).length) (mustShoot ? errors : warnings).push(`${pg.id}: screen page has no screenshot (spec-gen page capture ${pg.id}, or put images into its shots/ folder)`);
    const d = pageDir(p, pg.id);
    if ((pg.doc_images ?? []).length && !(d && exists(path.join(d.dir, 'compare.json')))) warnings.push(`${pg.id}: has document images but no comparison yet (spec-gen page compare ${pg.id})`);
  }
  const out = { ok: !errors.length, pages: v.pages.length, errors, warnings };
  if (flags.json) console.log(JSON.stringify(out, null, 2));
  else {
    console.log(`pages: ${v.pages.length}  ${out.ok ? '✔ ok' : '✖ problems'}`);
    for (const e of errors) console.log(`  ✖ ${e}`);
    for (const w of warnings.slice(0, 30)) console.log(`  ⚠ ${w}`);
  }
  return out.ok ? 0 : 1;
}

// ---------------------------------------------------------------- scaffold / list

function scaffold(p) {
  const v = validatePages(p);
  if (v.errors.length) {
    for (const e of v.errors) console.log(`✖ ${e}`);
    throw new SgError('survey/pages.yaml has errors — fix them (spec-gen page check), then scaffold');
  }
  const tpl = readText(resolveTemplate(p, 'page-spec'));
  const have = new Set(featureDirs(p, 'page').map((d) => d.id));
  let created = 0;
  for (const pg of v.pages) {
    if (have.has(pg.id)) continue;
    const dir = path.join(p.pages, `${pg.id}-${slugify(pg.slug ?? pg.title) || pg.id.toLowerCase()}`);
    ensureDir(path.join(dir, 'shots'));
    writeText(path.join(dir, 'page.md'), tpl.replaceAll('{{page.id}}', pg.id).replaceAll('{{page.title}}', String(pg.title).replace(/"/g, '\\"')));
    created++;
  }
  console.log(`pages: ${v.pages.length} (${created} folder(s) created under ${p.rel(p.pages)}/)`);
  return 0;
}

function list(p, flags) {
  const rows = loadPages(p).filter((x) => !x.out_of_scope).map((pg) => {
    const d = pageDir(p, pg.id);
    const doc = d && exists(d.spec) ? parseFrontmatter(readText(d.spec)) : null;
    return { id: pg.id, title: pg.title, surface: pg.surface, route: pg.route ?? null, features: pg.features ?? [], shots: shotsOf(p, pg.id).length, scaffolded: !!d, written: !!doc && /<!--\s*sg:section/.test(doc.body) && !/（このページ／インターフェースで|\(TODO: what users do on this page/.test(doc.body) };
  });
  if (flags.json) console.log(JSON.stringify(rows, null, 2));
  else for (const r of rows) console.log(`${r.id}  ${r.surface.padEnd(7)} ${r.title}${r.route ? `  ${r.route}` : ''}  features:${r.features.length} shots:${r.shots}${r.scaffolded ? '' : '  (not scaffolded)'}`);
  return 0;
}

// ---------------------------------------------------------------- Playwright (optional dependency)

const PLAYWRIGHT_HINT = 'Playwright is not installed. In the spec repository: `npm i -D playwright && npx playwright install chromium` (or put images into pages/P-xxx-*/shots/ by hand).';

/** Playwright from the project (or spec-gen's own node_modules). null when unavailable. */
export function loadPlaywright(root) {
  for (const base of [path.join(root, 'package.json'), import.meta.url]) {
    try {
      const req = createRequire(base);
      for (const name of ['playwright', 'playwright-core']) {
        try {
          return req(name);
        } catch {
          /* try next */
        }
      }
    } catch {
      /* try next base */
    }
  }
  return null;
}

function pickPages(p, id, flags) {
  const pages = loadPages(p).filter((x) => !x.out_of_scope);
  if (id && id !== '--all') {
    const norm = findFeature(p, id).id;
    return pages.filter((x) => x.id === norm);
  }
  if (!flags.all && !id) throw new SgError('give a page (P-001) or --all');
  return pages;
}

async function capture(p, id, flags) {
  const targets = pickPages(p, id, flags).filter((x) => x.surface === 'screen');
  if (!targets.length) throw new SgError('no screen page to capture');
  const cfg = p.config.capture ?? {};
  const baseUrl = flags.baseUrl || cfg.base_url;
  if (!baseUrl) throw new SgError('no base URL: set capture.base_url in .spec-gen/custom/config.yaml or pass --base-url http://localhost:3000 (a test environment, not production)');
  const pw = loadPlaywright(p.root);
  if (!pw?.chromium) throw new SgError(PLAYWRIGHT_HINT);
  const stateFile = cfg.storage_state ? path.resolve(p.root, cfg.storage_state) : null;
  if (stateFile && !exists(stateFile)) throw new SgError(`capture.storage_state not found: ${cfg.storage_state} (create it with \`npx playwright codegen --save-storage=${cfg.storage_state} ${baseUrl}\`)`);
  const browser = await pw.chromium.launch({ headless: true });
  let failed = 0;
  try {
    const ctx = await browser.newContext({ viewport: cfg.viewport ?? { width: 1280, height: 800 }, baseURL: baseUrl, ...(stateFile ? { storageState: stateFile } : {}) });
    for (const pg of targets) {
      const d = pageDir(p, pg.id);
      if (!d) {
        console.log(`✖ ${pg.id}: not scaffolded (spec-gen page scaffold)`);
        failed++;
        continue;
      }
      const steps = (pg.capture ?? []).length ? pg.capture : needsParams(pg.route) || !pg.route ? [] : [{ name: 'main', url: pg.route }];
      if (!steps.length) {
        console.log(`· ${pg.id}: route ${pg.route ?? '(none)'} needs concrete \`capture:\` steps (url without :params) — skipped`);
        continue;
      }
      const meta = shotsMeta(p, pg.id);
      const shots = new Map(meta.shots.map((s) => [s.file, s]));
      for (const st of steps) {
        const file = `${st.name}.png`;
        const out = path.join(d.dir, 'shots', file);
        const page = await ctx.newPage();
        try {
          const url = st.url ?? pg.route;
          await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 }).catch(() => page.goto(url, { waitUntil: 'load', timeout: 30000 }));
          for (const a of st.actions ?? []) await doAction(page, a, cfg);
          if (st.wait_for) await page.waitForSelector(st.wait_for, { timeout: 15000 });
          await page.waitForTimeout(st.wait_ms ?? cfg.wait_ms ?? 500);
          ensureDir(path.dirname(out));
          await page.screenshot({ path: out, fullPage: st.full_page ?? cfg.full_page ?? true });
          const png = fs.readFileSync(out);
          shots.set(file, { file, step: st.name, url: page.url(), viewport: cfg.viewport ?? { width: 1280, height: 800 }, taken_at: new Date().toISOString(), sha256: sha256Text(png.toString('base64')) });
          console.log(`✔ ${pg.id} ${file}  ${page.url()}`);
        } catch (e) {
          failed++;
          console.log(`✖ ${pg.id} ${st.name}: ${String(e.message).split('\n')[0]}`);
        } finally {
          await page.close();
        }
      }
      writeJson(path.join(d.dir, 'shots.json'), { page: pg.id, base_url: baseUrl, shots: [...shots.values()] });
    }
  } finally {
    await browser.close();
  }
  return failed ? 1 : 0;
}

async function doAction(page, a, cfg) {
  if (a.click) await page.click(a.click, { timeout: 15000 });
  else if (a.fill) await page.fill(a.fill[0], String(a.fill[1]), { timeout: 15000 });
  else if (a.select) await page.selectOption(a.select[0], String(a.select[1]), { timeout: 15000 });
  else if (a.press) await page.keyboard.press(a.press);
  else if (a.goto) await page.goto(a.goto, { waitUntil: 'load', timeout: 30000 });
  else if (a.wait) await page.waitForTimeout(Number(a.wait));
  else if (a.wait_for) await page.waitForSelector(a.wait_for, { timeout: 15000 });
  else throw new Error(`unknown capture action ${JSON.stringify(a)} (click | fill | select | press | goto | wait | wait_for)`);
  await page.waitForTimeout(Math.min(cfg.wait_ms ?? 500, 500));
}

// ---------------------------------------------------------------- compare with document images

/** 8x8 difference hash + natural size of images, computed in a browser canvas (any format the browser reads). */
async function imageHashes(browser, files) {
  const page = await browser.newPage();
  try {
    const out = [];
    for (const f of files) {
      const mime = /\.jpe?g$/i.test(f.file) ? 'image/jpeg' : /\.webp$/i.test(f.file) ? 'image/webp' : /\.gif$/i.test(f.file) ? 'image/gif' : 'image/png';
      const url = `data:${mime};base64,${fs.readFileSync(f.file).toString('base64')}`;
      const r = await page.evaluate(async (src) => {
        const img = new Image();
        await new Promise((res, rej) => {
          img.onload = res;
          img.onerror = () => rej(new Error('cannot decode image'));
          img.src = src;
        });
        const c = document.createElement('canvas');
        c.width = 9;
        c.height = 8;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, 9, 8);
        const d = ctx.getImageData(0, 0, 9, 8).data;
        const g = (x, y) => 0.299 * d[(y * 9 + x) * 4] + 0.587 * d[(y * 9 + x) * 4 + 1] + 0.114 * d[(y * 9 + x) * 4 + 2];
        let bits = '';
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += g(x, y) > g(x + 1, y) ? '1' : '0';
        const t = document.createElement('canvas');
        t.width = 32;
        t.height = 32;
        const tc = t.getContext('2d');
        tc.drawImage(img, 0, 0, 32, 32);
        const td = tc.getImageData(0, 0, 32, 32).data;
        const thumb = [];
        for (let i = 0; i < td.length; i += 4) thumb.push(Math.round(0.299 * td[i] + 0.587 * td[i + 1] + 0.114 * td[i + 2]));
        return { hash: bits, thumb, w: img.naturalWidth, h: img.naturalHeight };
      }, url);
      out.push({ name: f.name, ...r });
    }
    return out;
  } finally {
    await page.close();
  }
}

async function compare(p, id, flags) {
  const targets = pickPages(p, id, flags).filter((x) => (x.doc_images ?? []).length);
  if (!targets.length) {
    console.log('no page lists `doc_images` — nothing to compare (document images are found by sg-page-mapper from the registered documents)');
    return 0;
  }
  const pw = loadPlaywright(p.root);
  if (!pw?.chromium) throw new SgError(`${PLAYWRIGHT_HINT} (comparison decodes images in the browser)`);
  const browser = await pw.chromium.launch({ headless: true });
  try {
    for (const pg of targets) {
      const d = pageDir(p, pg.id);
      if (!d) continue;
      const docFiles = (pg.doc_images ?? [])
        .map((rel) => ({ name: rel, file: [path.resolve(p.ws, rel), path.resolve(p.root, rel)].find((f) => exists(f)) }))
        .filter((f) => f.file && IMAGE_EXT.test(f.file));
      const missingDocs = (pg.doc_images ?? []).filter((rel) => !docFiles.some((f) => f.name === rel));
      const shotFiles = shotsOf(p, pg.id).map((n) => ({ name: n, file: path.join(d.dir, 'shots', n) }));
      if (!docFiles.length || !shotFiles.length) {
        console.log(`· ${pg.id}: ${!docFiles.length ? 'document images not found on disk' : 'no captures yet'} — skipped`);
        continue;
      }
      const res = pairImages(await imageHashes(browser, docFiles), await imageHashes(browser, shotFiles));
      writeJson(path.join(d.dir, 'compare.json'), {
        page: pg.id,
        compared_at: new Date().toISOString(),
        note: 'similarity is a coarse 64-bit difference hash (layout / brightness), only a pairing hint. sg-page-reviewer looks at both images and writes compare.md.',
        missing_doc_images: missingDocs,
        ...res,
      });
      console.log(`✔ ${pg.id}: ${res.pairs.map((x) => `${path.basename(x.doc)}↔${x.shot} ${Math.round(x.similarity * 100)}% ${x.verdict}`).join('; ') || 'no pairs'}${res.unmatched_docs.length ? `  unmatched docs: ${res.unmatched_docs.length}` : ''}`);
    }
  } finally {
    await browser.close();
  }
  return 0;
}
