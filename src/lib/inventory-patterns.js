// Code-unit patterns (DATA TABLE). This is the only place where framework knowledge lives;
// the inventory engine itself is language-agnostic. Each entry:
//   id      stable id (can be disabled with inventory.disable in config)
//   kind    unit kind (see UNIT_KINDS)
//   files   regex on the root-relative path (posix) — which files to look at
//   pattern regex on file content (global flag added automatically); omit for path-only rules
//   name    (m, rel) => display name. Default: first capture group, or the path for path-only rules
// Projects add their own with `inventory.patterns` in .spec-gen/custom/config.yaml
// ({ id, kind, files, pattern, name_group }). False positives are acceptable (they show up as
// "uncovered" and can be excluded with a reason); missed units are not, so patterns are broad.

/** Entry kinds must be covered by a feature; every kind must be covered by its module's design. */
export const UNIT_KINDS = {
  route: { entry: true, label: 'HTTP ルート', label_en: 'HTTP route' },
  api: { entry: true, label: 'API 定義（OpenAPI / gRPC）', label_en: 'API definition (OpenAPI / gRPC)' },
  screen: { entry: true, label: '画面', label_en: 'Screen' },
  job: { entry: true, label: 'バッチ・ジョブ', label_en: 'Batch / job' },
  consumer: { entry: true, label: 'メッセージ受信', label_en: 'Message consumer' },
  cli: { entry: true, label: 'CLI / 起動点', label_en: 'CLI / start point' },
  program: { entry: true, label: 'プログラム（COBOL 等）', label_en: 'Program (COBOL etc.)' },
  table: { entry: false, label: 'テーブル', label_en: 'Table' },
  entity: { entry: false, label: 'エンティティ / モデル', label_en: 'Entity / model' },
};

const JS = /\.(m|c)?[jt]sx?$/;
const METHOD_PATH = (m) => `${m[1].toUpperCase()} ${m[2]}`;

export const PATTERNS = [
  // ---------------------------------------------------------------- HTTP routes
  { id: 'js-router', kind: 'route', files: JS, pattern: /\b(?:app|router|server|fastify|api|route|routes|r)\.(get|post|put|patch|delete|all)\(\s*['"`]([^'"`]+)['"`]/, name: METHOD_PATH },
  { id: 'nest-route', kind: 'route', files: /\.ts$/, pattern: /@(Get|Post|Put|Patch|Delete|All)\(\s*(?:['"`]([^'"`]*)['"`])?\s*\)/, name: (m) => `${m[1].toUpperCase()} ${m[2] ?? ''}`.trim() },
  { id: 'next-route-handler', kind: 'route', files: /(^|\/)app\/(.+\/)?route\.[jt]sx?$/, name: (_m, rel) => `/${rel.replace(/^.*?app\//, '').replace(/\/?route\.[jt]sx?$/, '')}` },
  { id: 'next-api-route', kind: 'route', files: /(^|\/)pages\/api\/.+\.[jt]sx?$/, name: (_m, rel) => `/api/${rel.replace(/^.*?pages\/api\//, '').replace(/(\/index)?\.[jt]sx?$/, '')}` },
  { id: 'spring-mapping', kind: 'route', files: /\.(java|kt)$/, pattern: /@(Get|Post|Put|Patch|Delete|Request)Mapping\(\s*(?:(?:value|path)\s*=\s*)?\{?\s*"([^"]*)"/, name: (m) => `${m[1] === 'Request' ? 'ANY' : m[1].toUpperCase()} ${m[2]}` },
  { id: 'jaxrs-path', kind: 'route', files: /\.(java|kt)$/, pattern: /@Path\(\s*"([^"]+)"\s*\)/ },
  { id: 'flask-route', kind: 'route', files: /\.py$/, pattern: /@\w+\.route\(\s*['"]([^'"]+)['"]/ },
  { id: 'fastapi-route', kind: 'route', files: /\.py$/, pattern: /@\w+\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/, name: METHOD_PATH },
  { id: 'django-url', kind: 'route', files: /(^|\/)urls\.py$/, pattern: /\b(?:re_)?path\(\s*r?['"]([^'"]*)['"]/ },
  { id: 'rails-route', kind: 'route', files: /(^|\/)config\/routes(\.rb|\/.+\.rb)$/, pattern: /^\s*(get|post|put|patch|delete|match)\s+['"]([^'"]+)['"]/m, name: METHOD_PATH },
  { id: 'rails-resources', kind: 'route', files: /(^|\/)config\/routes(\.rb|\/.+\.rb)$/, pattern: /^\s*resources?\s+:(\w+)/m, name: (m) => `resources ${m[1]}` },
  { id: 'laravel-route', kind: 'route', files: /\.php$/, pattern: /Route::(get|post|put|patch|delete|any|match|resource|apiResource)\(\s*['"]([^'"]+)['"]/, name: METHOD_PATH },
  { id: 'aspnet-http', kind: 'route', files: /\.cs$/, pattern: /\[Http(Get|Post|Put|Patch|Delete)(?:\(\s*"([^"]*)"\s*\))?\]/, name: (m) => `${m[1].toUpperCase()} ${m[2] ?? ''}`.trim() },
  { id: 'aspnet-route', kind: 'route', files: /\.cs$/, pattern: /\[Route\(\s*"([^"]+)"\s*\)\]/ },
  { id: 'go-http', kind: 'route', files: /\.go$/, pattern: /\.(GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete|Handle|HandleFunc)\(\s*"([^"]+)"/, name: (m) => `${/^Handle/.test(m[1]) ? 'ANY' : m[1].toUpperCase()} ${m[2]}` },

  // ---------------------------------------------------------------- API definitions
  { id: 'openapi-yaml-path', kind: 'api', files: /(openapi|swagger)[^/]*\.ya?ml$/i, pattern: /^ {2}(\/[^:\s]*):\s*$/m },
  { id: 'openapi-json-path', kind: 'api', files: /(openapi|swagger)[^/]*\.json$/i, pattern: /"(\/[^"]*)"\s*:\s*\{/ },
  { id: 'grpc-rpc', kind: 'api', files: /\.proto$/, pattern: /^\s*rpc\s+(\w+)\s*\(/m },
  { id: 'graphql-root-field', kind: 'api', files: /\.(graphql|gql)$/, pattern: /^type\s+(Query|Mutation|Subscription)\s*\{/m, name: (m) => `${m[1]} type` },

  // ---------------------------------------------------------------- screens
  { id: 'next-page', kind: 'screen', files: /(^|\/)app\/(.+\/)?page\.[jt]sx?$/, name: (_m, rel) => `/${rel.replace(/^.*?app\//, '').replace(/\/?page\.[jt]sx?$/, '')}` },
  { id: 'pages-dir', kind: 'screen', files: /(^|\/)pages\/(?!api\/).+\.([jt]sx?|vue|svelte)$/, name: (_m, rel) => `/${rel.replace(/^.*?pages\//, '').replace(/(\/index)?\.([jt]sx?|vue|svelte)$/, '')}` },
  { id: 'view-template', kind: 'screen', files: /(^|\/)(views|templates)\/.+\.(html?|erb|haml|slim|jsp|cshtml|vbhtml|hbs|twig|ejs|pug|blade\.php)$/ },
  { id: 'server-page', kind: 'screen', files: /\.(aspx|jsp|jspx|xhtml|faces)$/ },
  { id: 'react-router', kind: 'screen', files: /\.[jt]sx$/, pattern: /<Route\b[^>]*\bpath=["'{`]+([^"'}`]+)/ },
  { id: 'angular-route', kind: 'screen', files: /(routing|routes)[^/]*\.ts$/, pattern: /\bpath:\s*['"]([^'"]*)['"]/ },
  { id: 'android-activity', kind: 'screen', files: /\.(java|kt)$/, pattern: /class\s+(\w+)[^{]*?(?:extends|:)\s*\w*(?:Activity|Fragment)\b/ },
  { id: 'ios-viewcontroller', kind: 'screen', files: /\.swift$/, pattern: /class\s+(\w+)\s*:\s*UI\w*ViewController\b/ },
  { id: 'swiftui-view', kind: 'screen', files: /\.swift$/, pattern: /struct\s+(\w+Screen|\w+Page)\s*:\s*View\b/ },
  { id: 'winforms-form', kind: 'screen', files: /\.cs$/, pattern: /class\s+(\w+)\s*:\s*(?:System\.Windows\.Forms\.)?Form\b/ },
  { id: 'flutter-screen', kind: 'screen', files: /\.dart$/, pattern: /class\s+(\w+(?:Screen|Page))\s+extends\s+(?:Stateless|Stateful)Widget/ },

  // ---------------------------------------------------------------- jobs / batches
  { id: 'spring-scheduled', kind: 'job', files: /\.(java|kt)$/, pattern: /@Scheduled\(([^)]*)\)/, name: (m) => `@Scheduled(${m[1].trim().slice(0, 60)})` },
  { id: 'quartz-job', kind: 'job', files: /\.(java|kt)$/, pattern: /class\s+(\w+)[^{]*\bimplements\s+[^{]*\bJob\b/ },
  { id: 'spring-batch-job', kind: 'job', files: /\.(java|kt)$/, pattern: /\bJob\s+(\w+)\s*\([^)]*\)\s*\{[\s\S]{0,400}?(?:JobBuilder|jobBuilderFactory)/ },
  { id: 'node-cron', kind: 'job', files: JS, pattern: /\bcron\.schedule\(\s*['"`]([^'"`]+)['"`]/ },
  { id: 'celery-task', kind: 'job', files: /\.py$/, pattern: /@(?:shared_task|\w+\.task)\b[^\n]*\n(?:@[^\n]*\n)*\s*def\s+(\w+)/ },
  { id: 'rails-job', kind: 'job', files: /\.rb$/, pattern: /class\s+(\w+)\s*<\s*(?:ApplicationJob|ActiveJob::Base)/ },
  { id: 'sidekiq-worker', kind: 'job', files: /\.rb$/, pattern: /class\s+(\w+)[\s\S]{0,200}?include\s+Sidekiq::(?:Job|Worker)/ },
  { id: 'laravel-queue', kind: 'job', files: /\.php$/, pattern: /class\s+(\w+)[^{]*\bimplements\s+[^{]*\bShouldQueue\b/ },
  { id: 'laravel-command', kind: 'cli', files: /\.php$/, pattern: /protected\s+\$signature\s*=\s*['"]([^'"\s]+)/ },
  { id: 'dotnet-hosted', kind: 'job', files: /\.cs$/, pattern: /class\s+(\w+)\s*:\s*(?:BackgroundService|IHostedService)\b/ },
  { id: 'crontab-line', kind: 'job', files: /(^|\/)(crontab|[^/]+\.cron)$/, pattern: /^([\d*/,-]+\s+[\d*/,-]+\s+[\d*/,-]+\s+[\d*/,-]+\s+[\d*/,-]+\s+\S.*)$/m },
  { id: 'jcl-job', kind: 'job', files: /\.(jcl|JCL)$/, pattern: /^\/\/(\w+)\s+JOB\b/m },

  // ---------------------------------------------------------------- message consumers
  { id: 'java-listener', kind: 'consumer', files: /\.(java|kt)$/, pattern: /@(KafkaListener|RabbitListener|JmsListener|SqsListener|StreamListener)\(([^)]*)\)/, name: (m) => `@${m[1]}(${m[2].trim().slice(0, 60)})` },
  { id: 'nest-message', kind: 'consumer', files: /\.ts$/, pattern: /@(EventPattern|MessagePattern)\(\s*['"`]?([^'"`)]+)/, name: (m) => `@${m[1]} ${m[2]}` },
  { id: 'js-subscribe', kind: 'consumer', files: JS, pattern: /\.subscribe\(\s*\{?\s*(?:topic:\s*)?['"`]([^'"`]+)['"`]/ },

  // ---------------------------------------------------------------- CLI / program entry
  { id: 'commander-command', kind: 'cli', files: JS, pattern: /\.command\(\s*['"`]([^'"`\s]+)/ },
  { id: 'argparse-subcommand', kind: 'cli', files: /\.py$/, pattern: /add_parser\(\s*['"]([^'"]+)['"]/ },
  { id: 'click-command', kind: 'cli', files: /\.py$/, pattern: /@(?:click|\w+)\.command\([^)]*\)\s*\n(?:@[^\n]*\n)*\s*def\s+(\w+)/ },
  { id: 'cobra-command', kind: 'cli', files: /\.go$/, pattern: /cobra\.Command\{[\s\S]{0,200}?Use:\s*"([^"\s]+)/ },
  { id: 'cobol-program', kind: 'program', files: /\.(cob|cbl|COB|CBL)$/, pattern: /PROGRAM-ID\.\s+([\w-]+)/ },

  // ---------------------------------------------------------------- data
  { id: 'sql-create-table', kind: 'table', files: /\.(sql|ddl|prc)$/i, pattern: /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?([\w.]+)/i },
  { id: 'rails-create-table', kind: 'table', files: /\.rb$/, pattern: /create_table\s+[:"']([\w]+)/ },
  { id: 'laravel-schema', kind: 'table', files: /\.php$/, pattern: /Schema::create\(\s*['"](\w+)['"]/ },
  { id: 'knex-table', kind: 'table', files: JS, pattern: /\.createTable\(\s*['"`](\w+)['"`]/ },
  { id: 'jpa-table', kind: 'table', files: /\.(java|kt)$/, pattern: /@Table\(\s*name\s*=\s*"([^"]+)"/ },
  { id: 'sqlalchemy-table', kind: 'table', files: /\.py$/, pattern: /__tablename__\s*=\s*['"](\w+)['"]/ },
  { id: 'jpa-entity', kind: 'entity', files: /\.(java|kt)$/, pattern: /@Entity\b[\s\S]{0,300}?class\s+(\w+)/ },
  { id: 'typeorm-entity', kind: 'entity', files: /\.ts$/, pattern: /@Entity\([^)]*\)\s*(?:export\s+)?class\s+(\w+)/ },
  { id: 'prisma-model', kind: 'entity', files: /\.prisma$/, pattern: /^model\s+(\w+)\s*\{/m },
  { id: 'django-model', kind: 'entity', files: /\.py$/, pattern: /class\s+(\w+)\(\s*(?:models\.)?Model\s*\)/ },
  { id: 'rails-model', kind: 'entity', files: /\.rb$/, pattern: /class\s+(\w+)\s*<\s*(?:ApplicationRecord|ActiveRecord::Base)/ },
  { id: 'eloquent-model', kind: 'entity', files: /\.php$/, pattern: /class\s+(\w+)\s+extends\s+(?:Model|Authenticatable)\b/ },
  { id: 'ef-dbset', kind: 'entity', files: /\.cs$/, pattern: /DbSet<(\w+)>/ },
  { id: 'mongoose-model', kind: 'entity', files: JS, pattern: /mongoose\.model\(\s*['"`](\w+)['"`]/ },
];
