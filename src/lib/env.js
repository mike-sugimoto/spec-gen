import path from 'node:path';
import { ASSETS, PKG_ROOT } from './project.js';
import { exists, readJson } from './fsutil.js';

const readJsonIf = (p) => (exists(p) ? readJson(p) : null);

/** Minimal check for engine ranges of the form ">=X[.Y[.Z]]" (the only form our dependencies use). */
export function satisfiesMin(version, range) {
  const m = /^\s*>=\s*v?(\d+(?:\.\d+){0,2})\s*$/.exec(range ?? '');
  if (!m) return true; // unknown range syntax: do not block
  const a = String(version).replace(/^v/, '').split('.').map(Number);
  const b = m[1].split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d > 0;
  }
  return true;
}

/**
 * Node requirement of the docs site. Uses the installed Astro when present
 * (the real constraint), otherwise the bundled site template's engines field.
 */
export function siteNodeRequirement(siteDir) {
  const astro = siteDir && readJsonIf(path.join(siteDir, 'node_modules', 'astro', 'package.json'));
  if (astro?.engines?.node) return { range: astro.engines.node, from: `astro ${astro.version}` };
  const tpl = readJson(path.join(ASSETS, 'site', 'package.json'), {});
  return { range: tpl.engines?.node ?? null, from: 'site template' };
}

/**
 * Whether the spec repository has spec-gen as a local dependency. Skills call
 * `npx spec-gen ...`; without a local install npx downloads the package on every call
 * (slow, version drift), fails, or — since spec-gen is not on npm — could fetch an unrelated
 * package published under that name later.
 */
export function localInstall(root) {
  const pkg = readJsonIf(path.join(root, 'node_modules', 'spec-gen', 'package.json'));
  return pkg ? { installed: true, version: pkg.version } : { installed: false };
}

/**
 * `github:owner/repo#v<version>` from package.json `repository` (spec-gen is installed from
 * GitHub, not from npm), or null when the repository is not on GitHub.
 */
export function githubSpec() {
  const pkg = readJson(path.join(PKG_ROOT, 'package.json'), {});
  const url = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  const m = /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url ?? '');
  return m ? `github:${m[1]}#v${pkg.version}` : null;
}

/** Install commands to suggest: from GitHub (pinned to this version's tag), or from this checkout. */
export function installHint() {
  const fromCheckout = !PKG_ROOT.split(path.sep).includes('node_modules');
  const gh = githubSpec();
  return [
    ...(gh ? [`npm install -D ${gh}`] : []),
    ...(fromCheckout ? [`npm install -D ${PKG_ROOT}    # this checkout (while developing spec-gen)`] : []),
  ];
}
