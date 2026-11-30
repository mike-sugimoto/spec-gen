import { listTemplates, loadProject, resolveTemplate, templateDirs, SgError } from '../lib/project.js';

export async function run(_cmd, { positionals }) {
  const p = loadProject();
  const [sub, name] = positionals;
  if (sub === 'list' || !sub) {
    console.log('resolution order (first wins):');
    for (const d of templateDirs(p)) console.log(`  ${p.rel(d)}/`);
    for (const t of listTemplates(p)) console.log(`${t.name.padEnd(28)} ${p.rel(t.file)}`);
    return 0;
  }
  if (sub === 'path') {
    if (!name) throw new SgError('usage: spec-gen template path <name>');
    console.log(p.rel(resolveTemplate(p, name)));
    return 0;
  }
  throw new SgError('usage: spec-gen template list|path <name>');
}
