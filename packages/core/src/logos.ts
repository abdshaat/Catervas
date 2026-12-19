/**
 * The technology logos the dashboard shows, such as Node.js, Kubernetes or
 * PostgreSQL, first made for the whiteboard, which left Catervas. This list is
 * the one record of which logos exist, and
 * `scripts/whiteboard-logos.mjs` makes each logo's picture from it, as
 * `packages/web/public/logos/<id>.svg`.
 *
 * Each picture comes from one of two free collections. `dv:<name>` is the
 * coloured logo from Devicon (MIT licence), with `/<variant>` when its
 * "original" drawing is not the one to use; `si:<slug>` is the one-colour logo
 * from Simple Icons (CC0), drawn in its maker's colour. The logos themselves
 * are trademarks of their makers, shown only to name their technology.
 */

export interface TechLogo {
  /** The id a box names it by, such as "nodejs". */
  id: string;
  /** Its name as people write it, such as "Node.js". */
  name: string;
  /** Where its picture comes from, as described above. */
  source: string;
  /** Other ways an agent or a person may write it, such as "node" or "k8s". */
  aliases?: string[];
  /** The kind of technology, which the logo chooser lists it under. */
  kind: LogoKind;
}

export const LOGO_KINDS = [
  "Languages",
  "Frameworks",
  "Databases and storage",
  "Messaging and streams",
  "Containers and infrastructure",
  "Cloud and hosting",
  "Monitoring",
  "Code and delivery",
  "AI",
  "Outside services",
  "Apps and devices",
] as const;
export type LogoKind = (typeof LOGO_KINDS)[number];

function group(kind: LogoKind, logos: [id: string, name: string, source: string, aliases?: string[]][]): TechLogo[] {
  return logos.map(([id, name, source, aliases]) => ({ id, name, source, kind, ...(aliases && { aliases }) }));
}

export const TECH_LOGOS: readonly TechLogo[] = [
  ...group("Languages", [
    ["rust", "Rust", "dv:rust", ["rustlang"]],
    ["go", "Go", "dv:go", ["golang"]],
    ["python", "Python", "dv:python", ["py"]],
    ["nodejs", "Node.js", "dv:nodejs", ["node"]],
    ["typescript", "TypeScript", "dv:typescript", ["ts"]],
    ["javascript", "JavaScript", "dv:javascript", ["js"]],
    ["java", "Java", "dv:java"],
    ["kotlin", "Kotlin", "dv:kotlin"],
    ["csharp", "C#", "dv:csharp", ["c#"]],
    ["dotnet", ".NET", "dv:dotnetcore", ["dotnetcore", "aspnet"]],
    ["ruby", "Ruby", "dv:ruby"],
    ["php", "PHP", "dv:php"],
    ["swift", "Swift", "dv:swift"],
    ["elixir", "Elixir", "dv:elixir"],
    ["scala", "Scala", "dv:scala"],
    ["cpp", "C++", "dv:cplusplus", ["c++", "cplusplus"]],
    ["deno", "Deno", "dv:denojs", ["denojs"]],
    ["bun", "Bun", "dv:bun"],
    ["wasm", "WebAssembly", "dv:wasm", ["webassembly"]],
  ]),
  ...group("Frameworks", [
    ["react", "React", "dv:react", ["reactjs"]],
    ["nextjs", "Next.js", "dv:nextjs", ["next"]],
    ["vue", "Vue", "dv:vuejs", ["vuejs"]],
    ["angular", "Angular", "dv:angular"],
    ["svelte", "Svelte", "dv:svelte", ["sveltekit"]],
    ["django", "Django", "si:django"],
    ["flask", "Flask", "dv:flask"],
    ["fastapi", "FastAPI", "dv:fastapi"],
    ["rails", "Ruby on Rails", "si:rubyonrails", ["rubyonrails"]],
    ["spring", "Spring", "dv:spring", ["springboot"]],
    ["express", "Express", "dv:express", ["expressjs"]],
    ["nestjs", "NestJS", "dv:nestjs", ["nest"]],
    ["laravel", "Laravel", "dv:laravel"],
    ["graphql", "GraphQL", "si:graphql"],
    ["grpc", "gRPC", "dv:grpc/plain"],
    ["trpc", "tRPC", "dv:trpc"],
    ["openapi", "OpenAPI", "dv:openapi", ["swagger"]],
  ]),
  ...group("Databases and storage", [
    ["postgresql", "PostgreSQL", "dv:postgresql", ["postgres", "pg"]],
    ["mysql", "MySQL", "dv:mysql"],
    ["mariadb", "MariaDB", "dv:mariadb"],
    ["sqlite", "SQLite", "dv:sqlite"],
    ["mongodb", "MongoDB", "dv:mongodb", ["mongo"]],
    ["redis", "Redis", "dv:redis"],
    ["memcached", "Memcached", "dv:memcached"],
    ["cassandra", "Cassandra", "dv:cassandra", ["apachecassandra"]],
    ["dynamodb", "DynamoDB", "dv:dynamodb", ["amazondynamodb"]],
    ["cosmosdb", "Cosmos DB", "dv:cosmosdb", ["azurecosmosdb"]],
    ["elasticsearch", "Elasticsearch", "dv:elasticsearch", ["elastic"]],
    ["opensearch", "OpenSearch", "si:opensearch"],
    ["clickhouse", "ClickHouse", "dv:clickhouse"],
    ["snowflake", "Snowflake", "si:snowflake"],
    ["bigquery", "BigQuery", "si:googlebigquery", ["googlebigquery"]],
    ["neo4j", "Neo4j", "si:neo4j"],
    ["influxdb", "InfluxDB", "dv:influxdb"],
    ["supabase", "Supabase", "dv:supabase"],
    ["firebase", "Firebase", "dv:firebase", ["firestore"]],
    ["duckdb", "DuckDB", "dv:duckdb"],
    ["cockroachdb", "CockroachDB", "si:cockroachlabs", ["cockroach"]],
    ["planetscale", "PlanetScale", "si:planetscale"],
    ["neon", "Neon", "si:neon"],
    ["minio", "MinIO", "si:minio"],
    ["prisma", "Prisma", "si:prisma"],
  ]),
  ...group("Messaging and streams", [
    ["kafka", "Apache Kafka", "dv:apachekafka", ["apachekafka"]],
    ["rabbitmq", "RabbitMQ", "dv:rabbitmq"],
    ["nats", "NATS", "dv:nats"],
    ["pulsar", "Apache Pulsar", "dv:pulsar", ["apachepulsar"]],
    ["pubsub", "Google Pub/Sub", "si:googlepubsub", ["googlepubsub"]],
    ["temporal", "Temporal", "si:temporal"],
    ["airflow", "Apache Airflow", "dv:apacheairflow", ["apacheairflow"]],
    ["spark", "Apache Spark", "dv:apachespark", ["apachespark"]],
  ]),
  ...group("Containers and infrastructure", [
    ["kubernetes", "Kubernetes", "dv:kubernetes", ["k8s", "kube"]],
    ["docker", "Docker", "dv:docker"],
    ["podman", "Podman", "dv:podman"],
    ["helm", "Helm", "dv:helm"],
    ["terraform", "Terraform", "dv:terraform"],
    ["pulumi", "Pulumi", "dv:pulumi"],
    ["ansible", "Ansible", "dv:ansible"],
    ["nginx", "NGINX", "si:nginx"],
    ["envoy", "Envoy", "dv:envoy"],
    ["istio", "Istio", "dv:istio"],
    ["traefik", "Traefik", "dv:traefikproxy", ["traefikproxy"]],
    ["haproxy", "HAProxy", "si:haproxy"],
    ["kong", "Kong", "si:kong"],
    ["consul", "Consul", "dv:consul"],
    ["vault", "HashiCorp Vault", "dv:vault", ["hashicorpvault"]],
    ["nomad", "Nomad", "dv:nomad"],
    ["argocd", "Argo CD", "dv:argocd", ["argo"]],
    ["linux", "Linux", "si:linux"],
    ["ubuntu", "Ubuntu", "dv:ubuntu"],
    ["debian", "Debian", "dv:debian"],
    ["letsencrypt", "Let's Encrypt", "si:letsencrypt"],
  ]),
  ...group("Cloud and hosting", [
    ["aws", "Amazon Web Services", "dv:amazonwebservices", ["amazonwebservices", "amazon"]],
    ["azure", "Microsoft Azure", "dv:azure", ["microsoftazure"]],
    ["gcp", "Google Cloud", "dv:googlecloud", ["googlecloud", "googlecloudplatform"]],
    ["cloudflare", "Cloudflare", "dv:cloudflare"],
    ["cloudflare-workers", "Cloudflare Workers", "dv:cloudflareworkers", ["workers", "cloudflareworker"]],
    ["cloud-run", "Cloud Run", "dv:cloudrun", ["googlecloudrun"]],
    ["vercel", "Vercel", "dv:vercel"],
    ["netlify", "Netlify", "dv:netlify"],
    ["heroku", "Heroku", "dv:heroku"],
    ["digitalocean", "DigitalOcean", "dv:digitalocean"],
    ["fly", "Fly.io", "si:flydotio", ["flyio", "flydotio"]],
    ["railway", "Railway", "si:railway"],
    ["fastly", "Fastly", "si:fastly"],
    ["akamai", "Akamai", "si:akamai"],
    ["upstash", "Upstash", "si:upstash"],
  ]),
  ...group("Monitoring", [
    ["prometheus", "Prometheus", "dv:prometheus"],
    ["grafana", "Grafana", "dv:grafana"],
    ["datadog", "Datadog", "dv:datadog"],
    ["sentry", "Sentry", "dv:sentry"],
    ["opentelemetry", "OpenTelemetry", "dv:opentelemetry", ["otel"]],
    ["newrelic", "New Relic", "si:newrelic"],
    ["kibana", "Kibana", "dv:kibana"],
    ["logstash", "Logstash", "dv:logstash"],
    ["jaeger", "Jaeger", "dv:jaegertracing", ["jaegertracing"]],
    ["splunk", "Splunk", "si:splunk"],
    ["pagerduty", "PagerDuty", "si:pagerduty"],
    ["posthog", "PostHog", "si:posthog"],
  ]),
  ...group("Code and delivery", [
    ["github", "GitHub", "dv:github"],
    ["github-actions", "GitHub Actions", "dv:githubactions", ["githubactions"]],
    ["gitlab", "GitLab", "dv:gitlab"],
    ["bitbucket", "Bitbucket", "dv:bitbucket"],
    ["git", "Git", "dv:git"],
    ["jenkins", "Jenkins", "dv:jenkins"],
    ["circleci", "CircleCI", "si:circleci"],
    ["npm", "npm", "dv:npm"],
    ["pnpm", "pnpm", "dv:pnpm"],
  ]),
  ...group("AI", [
    ["anthropic", "Anthropic", "si:anthropic"],
    ["claude", "Claude", "dv:claude"],
    ["gemini", "Gemini", "si:googlegemini", ["googlegemini"]],
    ["mistral", "Mistral AI", "si:mistralai", ["mistralai"]],
    ["meta", "Meta", "si:meta", ["llama"]],
    ["huggingface", "Hugging Face", "dv:huggingface"],
    ["ollama", "Ollama", "dv:ollama"],
    ["pytorch", "PyTorch", "dv:pytorch"],
    ["tensorflow", "TensorFlow", "dv:tensorflow"],
  ]),
  ...group("Outside services", [
    ["stripe", "Stripe", "si:stripe"],
    ["paypal", "PayPal", "si:paypal"],
    ["shopify", "Shopify", "si:shopify"],
    ["twilio", "Twilio", "dv:twilio"],
    ["mailgun", "Mailgun", "si:mailgun"],
    ["resend", "Resend", "si:resend"],
    ["auth0", "Auth0", "si:auth0"],
    ["okta", "Okta", "dv:okta"],
    ["clerk", "Clerk", "si:clerk"],
    ["slack", "Slack", "dv:slack"],
    ["discord", "Discord", "si:discord"],
    ["whatsapp", "WhatsApp", "si:whatsapp"],
    ["telegram", "Telegram", "si:telegram"],
    ["salesforce", "Salesforce", "dv:salesforce"],
    ["algolia", "Algolia", "dv:algolia"],
    ["googlemaps", "Google Maps", "si:googlemaps"],
    ["mapbox", "Mapbox", "si:mapbox"],
    ["notion", "Notion", "si:notion"],
    ["jira", "Jira", "si:jira"],
  ]),
  ...group("Apps and devices", [
    ["chrome", "Chrome", "dv:chrome", ["googlechrome"]],
    ["firefox", "Firefox", "dv:firefox"],
    ["safari", "Safari", "dv:safari"],
    ["android", "Android", "dv:android"],
    ["apple", "Apple", "dv:apple", ["ios", "macos", "iphone"]],
    ["windows", "Windows", "dv:windows11", ["microsoftwindows"]],
  ]),
];

/** A logo's id, or a way of writing it, made comparable: "Node.js" and "node-js" both become "nodejs". */
function squash(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9#+]/g, "");
}

const BY_WORD = new Map<string, TechLogo>();
for (const logo of TECH_LOGOS) {
  for (const word of [logo.id, logo.name, ...(logo.aliases ?? [])]) {
    const key = squash(word);
    if (!BY_WORD.has(key)) BY_WORD.set(key, logo);
  }
}

/** The ids of every logo, in the order the chooser lists them. */
export const LOGO_IDS: readonly string[] = TECH_LOGOS.map((logo) => logo.id);

/** The logo a word names, by its id, its name or another way of writing it, such as "k8s" for Kubernetes. */
export function findLogo(word: string): TechLogo | null {
  return BY_WORD.get(squash(word)) ?? null;
}

/** The logos whose ids or names come closest to a word that names none, for an agent to choose from. */
export function nearestLogos(word: string, count = 5): string[] {
  const asked = squash(word);
  if (asked === "") return [];
  const score = (logo: TechLogo): number => {
    const words = [logo.id, logo.name, ...(logo.aliases ?? [])].map(squash);
    if (words.some((each) => each.startsWith(asked) || asked.startsWith(each))) return 0;
    if (words.some((each) => each.includes(asked) || asked.includes(each))) return 1;
    return 2 + Math.min(...words.map((each) => distance(each, asked)));
  };
  return TECH_LOGOS.map((logo) => ({ id: logo.id, score: score(logo) }))
    .filter((each) => each.score <= 4)
    .sort((a, b) => a.score - b.score)
    .slice(0, count)
    .map((each) => each.id);
}

/** How many letters must change to turn one word into the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, at) => at);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length]!;
}
