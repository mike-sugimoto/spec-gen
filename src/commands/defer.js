import path from 'node:path';
import fs from 'node:fs';
import { loadDeferred, loadProject, nextId, SgError } from '../lib/project.js';
import { nowIso, readText, today, withLock, writeText, writeYaml } from '../lib/fsutil.js';

// structure: the outline (大項目・中項目) looks wrong from below — a feature belongs elsewhere, a 中項目 is missing …
export const DEFER_TYPES = ['question', 'gap', 'conflict', 'todo', 'structure'];
const HEADER = '# Deferred work / open questions. Edit via `spec-gen defer add|resolve` (safe for parallel agents).';

export async function run(cmd, { positionals, flags }) {
  const p = loadProject();
  if (cmd === 'decision') return decision(p, positionals, flags);
  const [sub, id] = positionals;
  if (sub === 'list' || !sub) return list(p, flags);
  return withLock(path.join(p.locks, 'deferred'), () => {
    const d = loadDeferred(p);
    if (sub === 'add') {
      if (!flags.title) throw new SgError('--title is required');
      const type = flags.type ?? 'question';
      if (!DEFER_TYPES.includes(type)) throw new SgError(`--type must be one of ${DEFER_TYPES.join('|')}`);
      const item = {
        id: nextId('DW', d.items.map((x) => x.id)),
        type,
        title: String(flags.title),
        status: 'open',
        features: typeof flags.feature === 'string' ? flags.feature.split(',').map((s) => s.trim()) : [],
        source: typeof flags.source === 'string' ? flags.source : undefined,
        detail: typeof flags.detail === 'string' ? flags.detail : undefined,
        ask: typeof flags.ask === 'string' ? flags.ask : undefined,
        raised_by: typeof flags.by === 'string' ? flags.by : 'human',
        raised_at: nowIso(),
      };
      d.items.push(JSON.parse(JSON.stringify(item)));
      writeYaml(p.deferred, d, HEADER);
      console.log(item.id);
      return 0;
    }
    if (sub === 'resolve') {
      const item = d.items.find((x) => x.id === String(id).toUpperCase());
      if (!item) throw new SgError(`${id} not found`);
      if (!flags.resolution) throw new SgError('--resolution is required');
      Object.assign(item, {
        status: 'resolved',
        resolution: String(flags.resolution),
        resolved_at: nowIso(),
        ...(typeof flags.decision === 'string' ? { decision: flags.decision } : {}),
      });
      writeYaml(p.deferred, d, HEADER);
      console.log(`${item.id} resolved`);
      return 0;
    }
    throw new SgError('usage: spec-gen defer add|list|resolve');
  });
}

function list(p, flags) {
  const d = loadDeferred(p);
  const items = d.items.filter((x) => !flags.status || x.status === flags.status).filter((x) => !flags.feature || (x.features ?? []).includes(flags.feature));
  if (flags.json) console.log(JSON.stringify(items, null, 2));
  else if (!items.length) console.log('(none)');
  else for (const x of items) console.log(`${x.id}  ${x.status.padEnd(8)} ${x.type.padEnd(8)} ${x.title}${x.features?.length ? `  (${x.features.join(',')})` : ''}`);
  return 0;
}

async function decision(p, positionals, flags) {
  if (positionals[0] !== 'add' || !flags.title || !flags.decision) {
    throw new SgError('usage: spec-gen decision add --title s --decision s [--rationale s] [--by s] [--refs s]');
  }
  return withLock(path.join(p.locks, 'decisions'), () => {
    const text = readText(p.decisions, '# Decisions\n');
    const ids = [...text.matchAll(/^## (DEC-\d+)/gm)].map((m) => m[1]);
    const id = nextId('DEC', ids);
    const entry = [
      `## ${id} ${flags.title}`,
      '',
      `- date: ${today()}`,
      `- by: ${flags.by ?? 'human'}`,
      `- decision: ${flags.decision}`,
      ...(flags.rationale ? [`- rationale: ${flags.rationale}`] : []),
      ...(flags.refs ? [`- refs: ${flags.refs}`] : []),
      '',
    ].join('\n');
    writeText(p.decisions, `${text.trimEnd()}\n\n${entry}`);
    console.log(id);
    return 0;
  });
}

export function decisionIds(p) {
  if (!fs.existsSync(p.decisions)) return new Set();
  return new Set([...readText(p.decisions).matchAll(/^## (DEC-\d+)/gm)].map((m) => m[1]));
}
