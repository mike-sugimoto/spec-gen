import path from 'node:path';
import { exists, listFiles, readYaml } from './fsutil.js';

/**
 * Built-in languages. `assets/` is written for Japanese; `assets/locales/<locale>/` holds what another language needs:
 * whole files that replace their Japanese counterpart (templates, workspace and site files), `terms.yaml` (section names,
 * labels and terms quoted inside the English instructions of skills / agents / rules) and `skills.yaml` (menu texts).
 * Any language other than Japanese uses the English set: agents still write in the configured language.
 */
export const localeOf = (language) => (/日本|japanese|^ja\b/i.test(String(language ?? '')) ? 'ja' : 'en');

export const LABELS = {
  ja: { confirmed: '【確定】', inferred: '【推定】', gap: '【不明】' },
  en: { confirmed: '[Confirmed]', inferred: '[Inferred]', gap: '[Unknown]' },
};

// One CLI process works on one project: loadProject sets its languages, everything printed or generated follows them.
const current = { doc: 'ja', talk: 'ja' };
export function setLocale(config) {
  current.doc = localeOf(config.document_language);
  current.talk = localeOf(config.communication_language);
}
export const docLocale = () => current.doc;
/** Text of generated files and of tables about the specification (document_language). */
export const tr = (ja, en) => (current.doc === 'ja' ? ja : en);
/** Text spoken to the user, e.g. `status` / `next` (communication_language). */
export const say = (ja, en) => (current.talk === 'ja' ? ja : en);

const dirOf = (assets, locale) => path.join(assets, 'locales', locale);

/** Files under assets/<dir>, each resolved to its localized version when there is one. */
export function localizedFiles(assets, dir, locale) {
  return listFiles(path.join(assets, dir)).map((rel) => {
    const own = path.join(dirOf(assets, locale), dir, rel);
    const localized = locale !== 'ja' && exists(own);
    return { rel, file: localized ? own : path.join(assets, dir, rel), localized };
  });
}

/** (text) => text with the Japanese terms of the instructions replaced, longest first. Identity for Japanese. */
export function termTranslator(assets, locale) {
  if (locale === 'ja') return (text) => text;
  const terms = Object.entries(readYaml(path.join(dirOf(assets, locale), 'terms.yaml'), {})).sort((a, b) => b[0].length - a[0].length);
  return (text) => terms.reduce((t, [ja, en]) => t.replaceAll(ja, en), text);
}

/** (skill name, SKILL.md text) => text with the menu description in the conversation language. */
export function skillDescriber(assets, locale) {
  if (locale === 'ja') return (_name, text) => text;
  const menu = readYaml(path.join(dirOf(assets, locale), 'skills.yaml'), {});
  return (name, text) => (menu[name] ? text.replace(/^description: .*$/m, () => `description: ${JSON.stringify(menu[name])}`) : text);
}

/** Unfilled guidance of a template: （…） in the Japanese templates, (TODO: …) in the English ones. */
export const GUIDANCE = '(?:（[^）]*）|\\(TODO:.*\\))';

