import { parseArgs } from './lib/args.js';
import { SgError } from './lib/project.js';

export const COMMANDS = {
  install: () => import('./commands/install.js'),
  status: () => import('./commands/status.js'),
  next: () => import('./commands/status.js'),
  paths: () => import('./commands/status.js'),
  state: () => import('./commands/state.js'),
  log: () => import('./commands/state.js'),
  source: () => import('./commands/source.js'),
  code: () => import('./commands/code.js'),
  feature: () => import('./commands/feature.js'),
  page: () => import('./commands/page.js'),
  design: () => import('./commands/feature.js'),
  coverage: () => import('./commands/coverage.js'),
  outline: () => import('./commands/outline.js'),
  catalog: () => import('./commands/catalog.js'),
  drift: () => import('./commands/drift.js'),
  loop: () => import('./commands/loop.js'),
  defer: () => import('./commands/defer.js'),
  decision: () => import('./commands/defer.js'),
  check: () => import('./commands/check.js'),
  review: () => import('./commands/review.js'),
  template: () => import('./commands/template.js'),
  site: () => import('./commands/site.js'),
  doctor: () => import('./commands/doctor.js'),
  'self-check': () => import('./commands/doctor.js'),
  hook: () => import('./commands/hook.js'),
};

export const HELP = `spec-gen — spec generator from code and existing documents

Usage: spec-gen <command> [options]

Setup
  install [--yes] [--dir <path>] [--permissions standard|minimal]
                                           Install skills/agents/templates into a project
  doctor                                   Check environment (node for CLI and site, local install, converters);
                                           read-only, also run at the end of install

Session state (used by /sg-* skills)
  status [--brief] [--json]                Phase / step / feature overview (--brief: without the step table)
  status --plan                            Remaining outline / design / survey work and where /sg-plan starts (Markdown table);
                                           after the catalog approval, also the outline health (structure DWs, changes
                                           since approval, check errors) → /sg-plan outline review
  next [--json]                            Recommend the next slash command
  paths [--json]                           Resolved directories
  state set <phase>.<step> <status>        Mark an init/outline/design/survey step (pending|in-progress|done|skipped)
  state phase <phase>                      Force the current phase
  log "<message>" [--session <name>]       Append a handoff note to sessions/log.md

Sources
  source add --type <t> --title <s> --location <path|url> [--note <s>]
                                           t = product-brief|website|public-doc|design-doc|code|supplement
  source set <SRC-ID> [--status s] [--digest path] [--title s] [--location p]
  source list [--type t] [--json]
  source show <SRC-ID>                     Entry + digestPath + path on this machine
  source locate <SRC-ID> <path>            Where this source is on THIS machine (git-ignored override)
  source fetch <SRC-ID> [--max-pages 30] [--scope url-prefix]
                                           Snapshot a website source into sources/converted/<ID>/
  code scan <path> [--id SRC-ID]           Language-agnostic structure scan → sources/code/<id>-scan.{json,md}
  code inventory [--json]                  Code units (screen/route/api/job/consumer/cli/table/entity) of all
                                           code roots → sources/code/inventory.{json,md}
                                           (the first run also records the drift baseline sources/code/snapshot.json)
  drift [--json]                           Code and documents changed since their baselines: files, documents,
                                           affected modules / features, new entry units, whether the catalog is stale
  drift apply [--all] [--only <list>]      Reopen only the affected work (modules/features → revising, plans →
                                           re-approval, design/survey steps → pending), then move the baseline;
                                           changed documents → re-read in /sg-init; outline nodes citing them →
                                           skeleton review (outline hypothesis + skeleton_approved → pending);
                                           --all re-investigates everything; --only M-001,F-012,SRC-003,modules,outline,catalog
                                           reopens just those (the rest is treated as no update needed)
  drift accept                             Adopt the current code and documents as the baseline without reopening anything

Headless runner (run in a terminal, not inside Claude Code)
  loop [--parallel N] [--max-runs K] [--max-minutes M] [--max-cost USD] [--run-timeout M]
       [--claude <bin>] [--claude-args "<args>"] [--dry-run] [--json]
                                           Run \`claude -p "/sg-run N --headless"\` in fresh sessions while a feature
                                           can be built (approved, or in progress and idle); stops when init /
                                           drift / outline / design / survey must come first, when nothing is buildable,
                                           on the limits, a failed run, or a run that changed nothing.
                                           Each run is logged to sessions/loop.jsonl

Outline (areas A-01 → groups A-01-01 → features)
  outline check [--json]                   Validate outline/outline.yaml; once features exist, also their placement:
                                           every feature in one active group, no empty group, sizes readable
  outline summary [--json]                 Tree with feature counts / bases, system diagram, changes since approval
  outline diff [--json]                    Added / removed / renamed / moved nodes since the last approval
  outline approve [--skeleton]             Record the current outline as approved (the next diff base);
                                           --skeleton checks the structure only (skeleton approval before the catalog)
  outline diagram [A-xx]                   Mermaid: the system map, or one area with its groups and features
  outline status [--json]                  Roll-up overviews: waiting | ready | stale | current (areas, then system)
  outline packet <A-xx|root>               Write the overview writer's packet (children's summaries and flows)
  outline check <A-xx|root> [--json]       Check an overview: sections, diagrams, every child mentioned, refs
  outline stamp <A-xx|root> [--force]      After a passing check and review: mark the overview current

Detailed design (modules, M-xxx)
  design scaffold [--refresh]              Validate design/modules.yaml, create design/M-xxx/packet.md
                                           (--refresh regenerates the unit list after a new inventory)
  design export [--json]                   Machine-readable designs: design/M-xxx/design.json and design/index.json
                                           (entries, interfaces, data, dependencies with labels and refs; unit → module)
  design list | show | status | ready | claim
                                           Same lifecycle commands as \`feature\` (modules start approved)
  coverage [--gate design|catalog] [--json]
                                           Unit coverage: module assignment, design docs, features

Pages (screens / external interfaces)
  page scaffold                            Create pages/P-xxx-slug/page.md from survey/pages.yaml
  page list [--json]                       Pages with surface, features, screenshot count
  page check [--json]                      Validate pages.yaml: refs, entry-unit coverage, screenshots
  page capture <P-xxx>|--all [--base-url u]  Screenshot screen pages with Playwright (optional dependency)
  page compare <P-xxx>|--all               Pair document images with captures → compare.json

Features
  feature scaffold                         Validate survey/features.yaml and create feature folders
  feature list [--status s] [--json]
  feature show <F-ID>
  feature summary [--json]                 Catalog overview for its approval: category × priority, basis, docs-only / code-only
  catalog plan [--json]                    How to merge the extracts: single integrator, or shards (survey/catalog-parts/*.input.md)
  catalog merge [--json]                   Shard catalogs → features.yaml with IDs; survey/merge-candidates.md for the final pass
  feature status <F-ID> <status> [--note s] [--force]
                                           done requires approved reviews (--force = human override);
                                           leaving done / blocked / needs-info starts a new review cycle
  feature ready --for plan|build|resume [--limit n] [--skip-active] [--json]
  feature claim [F-ID...] [--limit n] [--json]   Take approved features (an ID may also be one in progress that no session is on)
                                           Atomically take approved features (→ drafting) for building

Deferred work / decisions
  defer add --title s [--type question|gap|conflict|todo|structure] [--feature F-ID] [--source ref] [--by agent]
  defer list [--status open|resolved] [--json]
  defer resolve <DW-ID> --resolution s [--decision DEC-ID]
  decision add --title s --decision s [--rationale s] [--by s] [--refs DW-xxx,F-xxx]

Quality gates
  check <F-ID|M-ID> | --all [--plan] [--bundle] [--json]
                                           Deterministic spec/design check (sections, labels, evidence refs,
                                           and for M-xxx: every unit of the module is described);
                                           --plan checks plan.md (refs resolve, reading list size)
                                           --bundle also writes evidence-bundle.md (each claim with excerpts
                                           of the code / digest / decision it cites, for the evidence reviewer)
  review summary <F-ID|M-ID> [--json]      Aggregate reviewer verdicts (stale if spec.md changed during review)
  review plans [--json]                    Approval sheet for planned features (plan check + plan review)
  review plans --approve-clean [--json]    Approve planned features whose check is ok and plan review passed
  review plans --sheet [--limit N]         Human approval table: scope, issues, questions, major findings (default 10 rows)

Claude Code hook
  hook bash                                PreToolUse hook (registered by install): sends back sg-* subagent shell
                                           commands that would stall on a permission prompt; never approves

Templates & site
  template list | path <name>              Resolve templates (workspace > custom > default)
  site init                                Scaffold Astro + Starlight site and GitHub Pages workflow
  site sync [--include-drafts]             Publish workspace specs into the site content
  site update                              Bring the site's spec-gen files (astro.config.mjs, package.json, themes) to this version
`;

export async function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    process.stdout.write(HELP);
    return 0;
  }
  if (cmd === '--version' || cmd === '-v') {
    const { PKG_ROOT } = await import('./lib/project.js');
    const { readJson } = await import('./lib/fsutil.js');
    console.log(readJson(`${PKG_ROOT}/package.json`).version);
    return 0;
  }
  const loader = COMMANDS[cmd];
  if (!loader) throw new SgError(`unknown command: ${cmd}\n\n${HELP}`);
  const mod = await loader();
  const args = parseArgs(rest);
  return mod.run(cmd, args);
}
