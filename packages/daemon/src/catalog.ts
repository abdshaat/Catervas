import { SEARCH_CONSOLE, SEARCH_CONSOLE_CONNECTOR, SEARCH_CONSOLE_URL } from "./search-console.js";
import { SLACK_READ_SCOPES, SLACK_SERVICE_URL } from "./slack-messages.js";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import type { ConnectorConfig } from "@catervas/core";

/**
 * Well-known connectors, offered ready-made so that nobody has to look up an
 * address or a command. They are of three kinds.
 *
 * A service that signs in through the browser was checked with plain requests
 * (on 2026-11-10 for the first 42, on 2026-11-11 for the rest, on
 * 2026-11-15 for Trello, and on 2026-11-16 for the 18 added that day, and on 2026-11-17 for Strava, and on 2026-11-19 for Expensify, Better Stack and Greenhouse, and on 2026-11-22 for Appwrite, Hostinger, Expo, CockroachDB Cloud, Plane, Mermaid and Kong Konnect): its address
 * answers a request without a sign-in by asking for one, and the service
 * publishes where to sign in, where to renew, and an address where a program
 * such as Catervas can introduce itself. Catervas did not introduce itself or sign in to
 * any of them during the check, so the first real sign-in to each is still to
 * be done by a person.
 *
 * A service that needs no sign-in answered an ordinary request on 2026-11-11
 * (on 2026-11-16 for the seven added that day, each of which also listed its tools; on 2026-11-20 for Storyblok).
 *
 * Every connector added from 2026-11-16 on carries its service's logo in
 * packages/web/src/logos.ts; a service with no logo to show is not added.
 *
 * A program that runs on this machine is fetched by `npx` (which comes with
 * Node.js) or `uvx` (which comes with uv) the first time an agent uses it. Catervas
 * does not ship these programs. Each one's licence was read from where it is
 * published; none of them was started as part of the check.
 *
 * Services that were looked at and left out, and why:
 * - GitHub, HubSpot, Box, Render, PagerDuty, Shopify, Front, Discord,
 *   Zoom and Asana's current server publish no address for a program to
 *   introduce itself, so a browser sign-in from Catervas is not possible. GitHub has
 *   its own section in Catervas. Slack publishes none either; since 2026-11-25
 *   Slack is Catervas's own connector instead, signed in with Catervas's own app
 *   with Slack (slack-app.ts) and answered by Catervas itself (slack-messages.ts).
 * - Zendesk, Shopify's official server and MongoDB's hosted server accept only a
 *   newer way for a program to identify itself: a published description of the
 *   program. Catervas signs in that way since 2026-11-25 (see oauth.ts), but none
 *   of the three is listed yet: Shopify's accepts only programs it has approved,
 *   Zendesk's works only through each company's own Zendesk address, and MongoDB's
 *   has not been signed in to for real, so MongoDB is offered as a program on this
 *   machine. ElevenLabs' hosted server signs in the same way and is listed since
 *   2026-12-22, because ElevenLabs retired its program in August 2026.
 * - Figma publishes one, but is known to accept only programs it has approved.
 * - Hugging Face and Convex answer without any sign-in.
 * - Salesforce and Datadog mark their addresses as trial versions in the
 *   address itself, so the addresses are likely to change.
 * - Square's and Asana's older addresses ending in /sse use an older way of
 *   talking that Catervas's pass-through does not carry.
 * - The older reference servers for Postgres, SQLite, Slack, Puppeteer and
 *   Google Maps are no longer maintained by their publisher. DBHub and
 *   Playwright are offered in their place.
 *
 * docs/LIBRARY.md has the whole record.
 */
/**
 * The library as this copy of Catervas offers it. Google's, Microsoft's and Slack's connectors are each left out
 * until Catervas's own app there is registered, because until then their Connect button could only refuse. Only
 * Slack's and Google Search Console are in the library now. Google's and Microsoft's calendars are not offered; an
 * agent that has one from before keeps it.
 */
export function catalogOffered(googleReady: boolean, microsoftReady = false, slackReady = false): CatalogEntry[] {
  return CATALOG.filter((entry) => {
    if (entry.connector.kind !== "http") return true;
    if (entry.connector.google && !googleReady) return false;
    if (entry.connector.microsoft && !microsoftReady) return false;
    if (entry.connector.slack && !slackReady) return false;
    return true;
  });
}

/**
 * The library connector an agent may ask the person to add and sign in to from the chat, with ask_to_sign_in (card
 * kcard_8d973d82e8, 11 December 2026), or undefined. Only a service that signs in through the browser and needs no
 * key qualifies. Google's, Microsoft's and Slack's are left out, because they work only once Catervas's own app
 * there is registered; the person adds those on the Connectors tab.
 */
export function addableBySignIn(name: string): CatalogEntry | undefined {
  const found = CATALOG.find((entry) => entry.name === name);
  const config = found?.connector;
  if (!found || config?.kind !== "http" || !config.signIn || config.secrets.length > 0) return undefined;
  if (config.google || config.microsoft || config.slack) return undefined;
  return found;
}

export interface CatalogEntry {
  name: string;
  title: string;
  /** The address of a service on the internet. Empty for a program that runs on this machine. */
  url: string;
  /** The heading it is listed under. */
  category: CatalogCategory;
  /** What an agent can do with it, in a few words. */
  description: string;
  /** What is put on the shelf when it is added. */
  connector: ConnectorConfig;
  /**
   * The licence of a program that runs on this machine. null for a service on
   * the internet: nothing of it is copied, and its owner's terms apply.
   */
  license: string | null;
  /** Where a program that runs on this machine is published. */
  source?: string;
  /** What the person has to have or to enter, when the card should say so. */
  note?: string;
}

export const CATALOG_CATEGORIES = [
  "Work and documents",
  "Meetings and calendar",
  "Hosting and websites",
  "Databases and sign-in",
  "Payments",
  "Monitoring and analytics",
  "Code and builds",
  "Customers and email",
  "Automation",
  "Search and reference",
  "AI and machine learning",
  "Browser and local tools",
] as const;
export type CatalogCategory = (typeof CATALOG_CATEGORIES)[number];

/** A service signed in to through the browser. */
const entry = (
  category: CatalogCategory,
  name: string,
  title: string,
  url: string,
  description: string,
): CatalogEntry => ({
  name,
  title,
  url,
  category,
  description,
  connector: { kind: "http", name, url, headers: {}, secrets: [], signIn: true },
  license: null,
});

/** A service anyone may use without signing in. */
const open = (
  category: CatalogCategory,
  name: string,
  title: string,
  url: string,
  description: string,
): CatalogEntry => ({
  name,
  title,
  url,
  category,
  description,
  connector: { kind: "http", name, url, headers: {}, secrets: [], signIn: false },
  license: null,
  note: "Needs no sign-in.",
});

const NODE = "Runs on this machine with npx, which comes with Node.js.";
const UV = "Runs on this machine with uvx, which comes with uv.";

/** A program fetched and started on this machine. */
const program = (
  category: CatalogCategory,
  name: string,
  title: string,
  command: string,
  description: string,
  license: string,
  source: string,
  key?: { name: string | string[]; note: string },
  env: Record<string, string> = {},
): CatalogEntry => {
  const [run = "", ...args] = command.split(" ");
  const needs = run === "uvx" ? UV : NODE;
  const secrets = key ? (Array.isArray(key.name) ? key.name : [key.name]) : [];
  return {
    name,
    title,
    url: "",
    category,
    description,
    connector: { kind: "stdio", name, command: run, args, env, secrets },
    license,
    source,
    note: key ? `${key.note} ${needs}` : needs,
  };
};

/**
 * The Playwright MCP release that opened a page with `--browser chromium --headless` on 2026-12-13. Its browser build
 * (chromium 1259) is installed in the background by the connector gate, from CATERVAS_CONNECTOR_PREPARE, each time
 * the connector starts: the first time takes about a minute, later times under a second.
 */
const PLAYWRIGHT_MCP = "@playwright/mcp@0.0.87";

const MCP_SERVERS = "https://github.com/modelcontextprotocol/servers";
/** The commit of Intuit's QuickBooks Online server that was started and listed its tools on 2026-11-26. */
const QUICKBOOKS_COMMIT = "31a1dd5c3e170e368dbff651abbaf61aabde6ed9";
/** That project is moving from MIT to Apache-2.0; its LICENSE file says which applies to what. */
const MCP_LICENSE = "MIT and Apache-2.0";

export const CATALOG: CatalogEntry[] = [
  entry("Work and documents", "notion", "Notion", "https://mcp.notion.com/mcp", "Read and write pages and databases."),
  entry("Work and documents", "linear", "Linear", "https://mcp.linear.app/mcp", "Read, create and update issues and projects."),
  entry("Work and documents", "atlassian", "Atlassian", "https://mcp.atlassian.com/v1/mcp", "Jira issues and Confluence pages."),
  entry("Work and documents", "trello", "Trello", "https://mcp.trello.com/v1", "Boards, lists and cards."),
  entry("Work and documents", "monday", "monday.com", "https://mcp.monday.com/mcp", "Boards, items and updates."),
  entry("Work and documents", "clickup", "ClickUp", "https://mcp.clickup.com/mcp", "Tasks, lists and documents."),
  entry("Work and documents", "greenhouse", "Greenhouse", "https://mcp.greenhouse.io/mcp", "Candidates, jobs and applications, within the scopes an admin allows."),
  entry("Work and documents", "airtable", "Airtable", "https://mcp.airtable.com/mcp", "Bases, tables and records."),
  entry("Work and documents", "harvest", "Harvest", "https://api.harvestapp.com/mcp", "Time entries, timers, project budgets and rates, clients, and draft invoices."),
  entry("Work and documents", "miro", "Miro", "https://mcp.miro.com/", "Boards and diagrams."),
  entry("Work and documents", "canva", "Canva", "https://mcp.canva.com/mcp", "Find, create and edit designs."),
  entry("Work and documents", "dropbox", "Dropbox", "https://mcp.dropbox.com/mcp", "Search and read files."),
  entry("Work and documents", "gitbook", "GitBook", "https://mcp.gitbook.com/mcp", "Documentation spaces and pages."),
  entry("Work and documents", "granola", "Granola", "https://mcp.granola.ai/mcp", "Meeting notes and transcripts."),
  entry("Work and documents", "shortcut", "Shortcut", "https://mcp.shortcut.com/mcp", "Stories, epics and iterations."),
  entry("Work and documents", "todoist", "Todoist", "https://ai.todoist.net/mcp", "Read, add and complete tasks."),
  entry("Work and documents", "egnyte", "Egnyte", "https://mcp-server.egnyte.com/mcp", "Search and read files."),
  entry("Work and documents", "gamma", "Gamma", "https://mcp.gamma.app/mcp", "Make presentations, documents and web pages."),
  entry("Work and documents", "lucid", "Lucid", "https://mcp.lucid.app/mcp", "Diagrams in Lucidchart and Lucidspark."),
  entry("Work and documents", "basecamp", "Basecamp", "https://mcp.basecamp.com/mcp", "Projects, to-dos, messages and documents."),
  entry("Work and documents", "icons8", "Icons8", "https://mcp.icons8.com/mcp/", "Find icons and fetch them for a design or a page."),
  entry("Work and documents", "plane", "Plane", "https://mcp.plane.so/http/mcp", "Work items, cycles, projects and pages of one Plane workspace."),
  entry("Work and documents", "mermaid", "Mermaid", "https://mcp.mermaid.ai/mcp", "Check and draw diagrams, and keep them in a Mermaid account."),
  open("Work and documents", "excalidraw", "Excalidraw", "https://mcp.excalidraw.com", "Draw hand-drawn diagrams and open them in Excalidraw."),
  {
    name: "slack",
    title: "Slack",
    url: SLACK_SERVICE_URL,
    category: "Work and documents",
    description: "Read your channels, messages and threads, search Slack, and look up people.",
    connector: {
      kind: "http",
      name: "slack",
      url: SLACK_SERVICE_URL,
      headers: {},
      secrets: [],
      signIn: true,
      slack: { scopes: [...SLACK_READ_SCOPES], service: "messages" },
    },
    license: null,
    note: "Reads only. Signs in with your Slack account.",
  },

  entry("Meetings and calendar", "fireflies", "Fireflies", "https://api.fireflies.ai/mcp", "Meeting transcripts and summaries."),
  entry("Meetings and calendar", "otter", "Otter", "https://mcp.otter.ai/mcp", "Meeting transcripts and summaries."),
  entry("Meetings and calendar", "calendly", "Calendly", "https://mcp.calendly.com", "Event types and booked meetings."),
  // Google Calendar and Outlook Calendar were offered here to agents from 2026-11-25 to 2026-11-26. The workspace's
  // Calendar place that took them over left Catervas on 13 December 2026. An agent that has one from before keeps it:
  // its connector is on the shelf and still answered, and it only reads.
  entry("Meetings and calendar", "cal", "Cal.com", "https://mcp.cal.com/mcp?toolsets=bookings,availability,event-types", "Find free times, and book, move and cancel meetings."),

  entry("Hosting and websites", "vercel", "Vercel", "https://mcp.vercel.com/", "Projects, deployments and their logs."),
  entry("Hosting and websites", "netlify", "Netlify", "https://netlify-mcp.netlify.app/mcp", "Sites, deploys and settings."),
  entry("Hosting and websites", "cloudflare", "Cloudflare", "https://mcp.cloudflare.com/mcp", "Workers, storage, DNS and the rest of the Cloudflare account."),
  entry("Hosting and websites", "railway", "Railway", "https://mcp.railway.com/mcp", "Projects, services and deployments."),
  entry("Hosting and websites", "webflow", "Webflow", "https://mcp.webflow.com/mcp", "Sites, pages and content collections."),
  entry("Hosting and websites", "wix", "Wix", "https://mcp.wix.com/mcp", "Sites and their business data."),
  entry("Hosting and websites", "cloudflare-bindings", "Cloudflare Workers bindings", "https://bindings.mcp.cloudflare.com/mcp", "The storage and databases behind Cloudflare Workers."),
  entry("Hosting and websites", "cloudflare-builds", "Cloudflare Workers builds", "https://builds.mcp.cloudflare.com/mcp", "The builds of Cloudflare Workers."),
  entry("Hosting and websites", "cloudflare-observability", "Cloudflare observability", "https://observability.mcp.cloudflare.com/mcp", "The logs and measurements of Cloudflare Workers."),
  entry("Hosting and websites", "heroku", "Heroku", "https://mcp.heroku.com/mcp", "Apps, add-ons and releases."),
  entry("Hosting and websites", "wordpress", "WordPress.com", "https://public-api.wordpress.com/wpcom/v2/mcp/v1", "Posts, pages and settings of WordPress.com sites."),
  entry("Hosting and websites", "sanity", "Sanity", "https://mcp.sanity.io", "Read and change the content kept in Sanity."),
  entry("Hosting and websites", "hashnode", "Hashnode", "https://mcp.hashnode.com/mcp", "Draft and publish posts on a Hashnode blog."),
  entry("Hosting and websites", "cloudinary", "Cloudinary", "https://asset-management.mcp.cloudinary.com/mcp", "Upload, find and transform pictures and videos."),
  entry("Hosting and websites", "framer", "Framer", "https://mcp.framer.com/mcp", "Pages, layouts and content of Framer websites."),
  entry("Hosting and websites", "contentful", "Contentful", "https://mcp.contentful.com/mcp", "Read, write and publish the content kept in Contentful."),
  open("Hosting and websites", "storyblok", "Storyblok", "https://mcp.storyblok.com/mcp", "Pages, components and assets of a Storyblok site."),
  entry("Hosting and websites", "cloudflare-browser", "Cloudflare browser rendering", "https://browser.mcp.cloudflare.com/mcp", "Open web pages in Cloudflare's browser and read or capture them."),
  entry("Hosting and websites", "cloudflare-containers", "Cloudflare containers", "https://containers.mcp.cloudflare.com/mcp", "A safe place in Cloudflare to run code and commands."),
  entry("Hosting and websites", "digitalocean", "DigitalOcean", "https://mcp.digitalocean.com/mcp", "Droplets, apps, databases and the rest of a DigitalOcean account."),
  entry("Hosting and websites", "flyio", "Fly.io", "https://mcp.fly.io", "Apps, machines, volumes and Sprites on Fly.io."),
  entry("Hosting and websites", "hostinger", "Hostinger", "https://mcp.hostinger.com", "Read and change servers, domains, DNS records and billing of a Hostinger account."),
  entry("Hosting and websites", "godaddy", "GoDaddy", "https://mcp.godaddy.com/mcp", "Search and check domain names, and suggest new ones."),

  entry("Databases and sign-in", "supabase", "Supabase", "https://mcp.supabase.com/mcp", "Projects, tables, queries and logs."),
  entry("Databases and sign-in", "neon", "Neon", "https://mcp.neon.tech/mcp", "Postgres projects, branches and queries."),
  entry("Databases and sign-in", "planetscale", "PlanetScale", "https://mcp.pscale.dev/mcp/planetscale", "Databases, branches and query insights."),
  entry("Databases and sign-in", "prisma", "Prisma", "https://mcp.prisma.io/mcp", "Prisma Postgres databases and backups."),
  entry("Databases and sign-in", "clerk", "Clerk", "https://mcp.clerk.com/mcp", "Users and sign-in settings of an application."),
  entry("Databases and sign-in", "clickhouse", "ClickHouse Cloud", "https://mcp.clickhouse.cloud/mcp", "Run queries on ClickHouse Cloud services."),
  entry("Databases and sign-in", "motherduck", "MotherDuck", "https://api.motherduck.com/mcp", "Run queries on MotherDuck and DuckDB databases."),
  entry("Databases and sign-in", "upstash", "Upstash", "https://mcp.upstash.com/mcp", "Redis, QStash, Vector and Workflow on Upstash."),
  entry("Databases and sign-in", "appwrite", "Appwrite", "https://mcp.appwrite.io/", "Read, create, change and delete the databases, users, storage and functions of an Appwrite Cloud project."),
  entry("Databases and sign-in", "cockroachdb", "CockroachDB Cloud", "https://cockroachlabs.cloud/mcp", "Clusters, tables and queries; reading or writing is chosen at sign-in."),
  program("Databases and sign-in", "dbhub", "Any SQL database (DBHub)", "npx -y @bytebase/dbhub", "Tables and queries of a Postgres, MySQL, MariaDB, SQL Server or SQLite database.", "MIT", "https://github.com/bytebase/dbhub", {
    name: "DSN",
    note: "Its key is the database's address, for example postgres://user:password@host:5432/name.",
  }),
  program("Databases and sign-in", "mongodb", "MongoDB", "npx -y mongodb-mcp-server", "Collections and queries of a MongoDB database.", "Apache-2.0", "https://github.com/mongodb-js/mongodb-mcp-server", {
    name: "MDB_MCP_CONNECTION_STRING",
    note: "Its key is the database's address, for example mongodb+srv://user:password@host/name.",
  }),

  entry("Payments", "stripe", "Stripe", "https://mcp.stripe.com/", "Customers, payments, products and invoices."),
  entry("Payments", "paypal", "PayPal", "https://mcp.paypal.com/mcp", "Invoices, orders and transactions."),
  entry("Payments", "square", "Square", "https://mcp.squareup.com/mcp", "Payments, orders, customers and catalog."),
  entry("Payments", "plaid", "Plaid", "https://api.dashboard.plaid.com/mcp", "The health and usage of a Plaid integration."),
  entry("Payments", "ramp", "Ramp", "https://ramp-mcp-remote.ramp.com/mcp", "Company spending, cards and bills."),
  entry("Payments", "expensify", "Expensify", "https://www.expensify.com/mcp", "Search expenses, reports, reimbursements and approvals. Read-only."),
  entry("Payments", "mercury", "Mercury", "https://mcp.mercury.com/mcp", "Bank accounts and transactions."),
  // Intuit's own server is not published on npm, so npx fetches it from Intuit's repository at a fixed commit and
  // builds it. It renews its QuickBooks sign-in itself and keeps the newest one in its own folder. Deleting is
  // switched off, so the agent can read, create and change records but never delete one.
  program("Payments", "quickbooks", "QuickBooks Online", `npx -y github:intuit/quickbooks-online-mcp-server#${QUICKBOOKS_COMMIT}`, "The books of a QuickBooks Online company: customers, invoices, bills, payments, journal entries and reports.", "Apache-2.0", "https://github.com/intuit/quickbooks-online-mcp-server", {
    name: ["QUICKBOOKS_CLIENT_ID", "QUICKBOOKS_CLIENT_SECRET", "QUICKBOOKS_REFRESH_TOKEN", "QUICKBOOKS_REALM_ID"],
    note: "Needs an app of your own on the Intuit Developer Portal (developer.intuit.com): its client ID and secret, and a refresh token and company ID (realm ID) from Intuit's OAuth Playground. Needs git.",
  }, { QUICKBOOKS_ENVIRONMENT: "production", QUICKBOOKS_DISABLE_DELETE: "true" }),
  entry("Payments", "paddle", "Paddle", "https://mcp.paddle.com/mcp", "Products, prices, subscriptions and revenue reports."),
  entry("Payments", "revenuecat", "RevenueCat", "https://mcp.revenuecat.ai/mcp", "In-app subscriptions, products and offerings."),

  // Catervas's own connector for Google Search Console (card kcard_0366a13b5e), answered by Catervas itself
  // (search-console.ts) because Google runs no connector of its own. Added to a workspace, every agent there uses
  // the workspace's one sign-in; a workspace that was signed in for the Visibility app, which left on 13 December 2026,
  // is given it with that sign-in at Catervas's start.
  {
    name: SEARCH_CONSOLE,
    title: "Google Search Console",
    url: SEARCH_CONSOLE_URL,
    category: "Monitoring and analytics",
    description: "Read how your sites show in Google Search: searches, pages, clicks, positions, sitemaps and page checks.",
    connector: SEARCH_CONSOLE_CONNECTOR,
    license: null,
    note: "Reads only. Signs in with your Google account. Add it to the workspace so that every agent there shares one sign-in.",
  },
  entry("Monitoring and analytics", "sentry", "Sentry", "https://mcp.sentry.dev/mcp", "Errors, issues and their traces."),
  entry("Monitoring and analytics", "posthog", "PostHog", "https://mcp.posthog.com/mcp", "Product analytics, feature flags and errors."),
  entry("Monitoring and analytics", "similarweb", "Similarweb", "https://mcp.similarweb.com/mcp", "Website traffic, audiences and competitors from Similarweb data."),
  entry("Monitoring and analytics", "grafana", "Grafana", "https://mcp.grafana.com/mcp", "Dashboards, metrics and logs."),
  entry("Monitoring and analytics", "honeycomb", "Honeycomb", "https://mcp.honeycomb.io/mcp", "Traces, queries and service health."),
  entry("Monitoring and analytics", "axiom", "Axiom", "https://mcp.axiom.co/mcp", "Query logs and events."),
  entry("Monitoring and analytics", "incident-io", "incident.io", "https://mcp.incident.io/mcp", "Incidents, alerts and follow-ups."),
  entry("Monitoring and analytics", "mixpanel", "Mixpanel", "https://mcp.mixpanel.com/mcp", "Product analytics reports."),
  entry("Monitoring and analytics", "amplitude", "Amplitude", "https://mcp.amplitude.com/mcp", "Product analytics charts and experiments."),
  entry("Monitoring and analytics", "launchdarkly", "LaunchDarkly", "https://mcp.launchdarkly.com/mcp", "Feature flags and their rollouts."),
  entry("Monitoring and analytics", "hex", "Hex", "https://app.hex.tech/mcp", "Ask questions of the data projects kept in Hex."),
  { ...entry("Monitoring and analytics", "newrelic", "New Relic", "https://mcp.newrelic.com/mcp/", "Query monitoring data, alerts and services."), note: "Not offered on New Relic's free plan." },
  entry("Monitoring and analytics", "instatus", "Instatus", "https://mcp.instatus.com/mcp", "Status pages, incidents and planned maintenance."),
  entry("Monitoring and analytics", "strava", "Strava", "https://mcp.strava.com/mcp", "Your own activities and training figures, read-only."),
  entry("Monitoring and analytics", "betterstack", "Better Stack", "https://mcp.betterstack.com", "Uptime, incidents, on-call and status pages. Can also create and change them."),

  entry("Code and builds", "gitlab", "GitLab", "https://gitlab.com/api/v4/mcp", "Projects, issues and merge requests on gitlab.com."),
  entry("Code and builds", "buildkite", "Buildkite", "https://mcp.buildkite.com/mcp", "Pipelines, builds and their logs."),
  entry("Code and builds", "circleci", "CircleCI", "https://mcp.circleci.com/mcp", "Pipelines, failed builds and tests."),
  entry("Code and builds", "postman", "Postman", "https://mcp.postman.com/mcp", "API collections, environments and workspaces."),
  entry("Code and builds", "semgrep", "Semgrep", "https://mcp.semgrep.ai/mcp", "Scan code for security problems."),
  entry("Code and builds", "jam", "Jam", "https://mcp.jam.dev/mcp", "Recorded bug reports with their logs and network requests."),
  entry("Code and builds", "pulumi", "Pulumi", "https://mcp.ai.pulumi.com/mcp", "Cloud infrastructure stacks and their resources."),
  entry("Code and builds", "retool", "Retool", "https://mcp.retool.com/mcp", "Build internal tools and query their data."),
  entry("Code and builds", "expo", "Expo", "https://mcp.expo.dev/mcp", "Builds, logs and crash reports of phone apps; starting a build can cost money."),
  entry("Code and builds", "kong", "Kong Konnect", "https://us.mcp.konghq.com/", "Search and run the operations of a Kong Konnect account in the United States region."),
  program("Code and builds", "shadcn", "shadcn/ui", "npx -y shadcn@latest mcp", "Find and add interface components from shadcn/ui.", "MIT", "https://github.com/shadcn-ui/ui"),

  entry("Customers and email", "brevo", "Brevo", "https://mcp.brevo.com/v1/brevo/mcp", "Contacts, email campaigns and newsletters."),
  entry("Customers and email", "buffer", "Buffer", "https://mcp.buffer.com/mcp", "Channels, the post queue and drafts, and post analytics."),
  entry("Customers and email", "hootsuite", "Hootsuite", "https://mcp.hootsuite.com/perch", "Draft, schedule and publish social posts."),
  entry("Customers and email", "meta-ads", "Meta Ads", "https://mcp.facebook.com/ads", "Facebook and Instagram ad campaigns; new campaigns start paused."),
  entry("Customers and email", "intercom", "Intercom", "https://mcp.intercom.com/mcp", "Customer conversations and contacts."),
  entry("Customers and email", "attio", "Attio", "https://mcp.attio.com/mcp", "Customer records, lists and notes."),
  entry("Customers and email", "close", "Close", "https://mcp.close.com/mcp", "Sales leads, contacts and activities."),
  entry("Customers and email", "resend", "Resend", "https://mcp.resend.com/mcp", "Send email and manage domains and contacts."),
  entry("Customers and email", "zoominfo", "ZoomInfo", "https://mcp.zoominfo.com/mcp", "Look up companies and contacts."),
  entry("Customers and email", "gong", "Gong", "https://mcp.gong.io/mcp", "Recorded sales calls and what was said in them."),
  entry("Customers and email", "klaviyo", "Klaviyo", "https://mcp.klaviyo.com/mcp", "Email campaigns, lists and their results."),
  entry("Customers and email", "mailchimp", "Mailchimp", "https://mcp.mailchimp.com/mcp", "Audiences, campaigns and their results."),
  entry("Customers and email", "customerio", "Customer.io", "https://mcp.customer.io/mcp", "Customer messages, segments and campaigns."),
  { ...entry("Customers and email", "helpscout", "Help Scout", "https://mcp.helpscout.net/mcp", "Search and summarise customer conversations."), note: "Needs a paid Help Scout plan that includes API access." },
  { ...entry("Customers and email", "semrush", "Semrush", "https://mcp.semrush.com/v2/mcp", "Search, traffic and competitor data for websites."), note: "Needs a paid Semrush plan; each request uses its API units." },
  entry("Customers and email", "bitly", "Bitly", "https://api-ssl.bitly.com/v4/mcp", "Shorten links and see how often they are clicked."),

  entry("Automation", "zapier", "Zapier", "https://mcp.zapier.com/api/mcp/mcp", "Actions in thousands of other apps, set up in Zapier."),
  entry("Automation", "pipedream", "Pipedream", "https://mcp.pipedream.net/v2", "Actions in thousands of other apps, set up in Pipedream."),
  entry("Automation", "make", "Make", "https://mcp.make.com", "Run and manage the automations built in Make."),
  entry("Automation", "apify", "Apify", "https://mcp.apify.com", "Run ready-made web scrapers and automations."),

  open("Search and reference", "context7", "Context7", "https://mcp.context7.com/mcp", "Current documentation and examples for programming libraries."),
  open("Search and reference", "deepwiki", "DeepWiki", "https://mcp.deepwiki.com/mcp", "Ask questions about any public GitHub repository."),
  open("Search and reference", "microsoft-learn", "Microsoft Learn", "https://learn.microsoft.com/api/mcp", "Search Microsoft's official documentation."),
  open("Search and reference", "aws-knowledge", "AWS Knowledge", "https://knowledge-mcp.global.api.aws", "Search Amazon Web Services' official documentation."),
  open("Search and reference", "cloudflare-docs", "Cloudflare documentation", "https://docs.mcp.cloudflare.com/mcp", "Search Cloudflare's official documentation."),
  open("Search and reference", "exa", "Exa", "https://mcp.exa.ai/mcp", "Search the web and read pages."),
  open("Search and reference", "grep", "Grep by Vercel", "https://mcp.grep.app", "Search the code of about a million public GitHub repositories."),
  open("Search and reference", "wolfram", "Wolfram", "https://agenttools.wolfram.com/mcp", "Exact answers from Wolfram|Alpha and the Wolfram Language."),
  open("Search and reference", "claude-docs", "Claude documentation", "https://platform.claude.com/docs/mcp", "Search Anthropic's documentation for Claude and its API."),
  open("Search and reference", "langchain-docs", "LangChain documentation", "https://docs.langchain.com/mcp", "Search the documentation of LangChain, LangGraph and LangSmith."),
  open("Search and reference", "svelte-docs", "Svelte documentation", "https://mcp.svelte.dev/mcp", "Svelte's documentation and a checker for Svelte code."),
  open("Search and reference", "astro-docs", "Astro documentation", "https://mcp.docs.astro.build/mcp", "Search Astro's documentation."),
  entry("Search and reference", "algolia", "Algolia", "https://mcp.algolia.com/mcp", "Search Algolia indices and read their search analytics."),
  entry("Search and reference", "mapbox", "Mapbox", "https://mcp.mapbox.com/mcp", "Maps, directions, place search and addresses from Mapbox."),
  entry("Search and reference", "tavily", "Tavily", "https://mcp.tavily.com/mcp", "Search the web and read pages."),
  program("Search and reference", "brave-search", "Brave Search", "npx -y @brave/brave-search-mcp-server", "Search the web, news, pictures and places.", "MIT", "https://github.com/brave/brave-search-mcp-server", {
    name: "BRAVE_API_KEY",
    note: "Needs a Brave Search API key.",
  }),
  program("Search and reference", "firecrawl", "Firecrawl", "npx -y firecrawl-mcp", "Read, crawl and search websites as clean text.", "MIT", "https://github.com/firecrawl/firecrawl-mcp-server", {
    name: "FIRECRAWL_API_KEY",
    note: "Needs a Firecrawl API key.",
  }),
  program("Search and reference", "perplexity", "Perplexity", "npx -y @perplexity-ai/mcp-server", "Researched answers from the web.", "MIT", "https://github.com/perplexityai/modelcontextprotocol", {
    name: "PERPLEXITY_API_KEY",
    note: "Needs a Perplexity API key.",
  }),
  program("Search and reference", "fetch", "Fetch a web page", "uvx mcp-server-fetch", "Fetch one web page as readable text.", "MIT", `${MCP_SERVERS}/tree/main/src/fetch`),

  entry("AI and machine learning", "huggingface", "Hugging Face", "https://huggingface.co/mcp?login", "Find AI models, datasets, demos and papers."),
  entry("AI and machine learning", "replicate", "Replicate", "https://mcp.replicate.com", "Find and run AI models."),
  entry("AI and machine learning", "braintrust", "Braintrust", "https://api.braintrust.dev/mcp", "Test AI features and read their logs and experiments."),
  entry("AI and machine learning", "elevenlabs", "ElevenLabs", "https://api.elevenlabs.io/v1/mcp", "Make speech, music, sound effects, pictures and video, and manage voices and voice agents."),

  // A fixed version, with Playwright's own Chromium: started with no options, Playwright MCP looks for Google Chrome,
  // which many computers lack, and each new release of @latest needs a newer browser build than the one installed.
  program("Browser and local tools", "playwright", "Playwright (a browser)", `npx -y ${PLAYWRIGHT_MCP} --browser chromium --headless`, "Open web pages in a real browser, click, type and read what is shown.", "Apache-2.0", "https://github.com/microsoft/playwright-mcp", undefined, {
    CATERVAS_CONNECTOR_PREPARE: JSON.stringify(["npx", "-y", PLAYWRIGHT_MCP, "install-browser", "chrome-for-testing"]),
  }),
  program("Browser and local tools", "chrome-devtools", "Chrome DevTools", "npx -y chrome-devtools-mcp@latest", "Drive Chrome and read its console, network requests and speed measurements.", "Apache-2.0", "https://github.com/ChromeDevTools/chrome-devtools-mcp"),
  program("Browser and local tools", "memory", "Memory", "npx -y @modelcontextprotocol/server-memory", "Keep facts between conversations in a small store of the agent's own.", MCP_LICENSE, `${MCP_SERVERS}/tree/main/src/memory`),
  program("Browser and local tools", "sequential-thinking", "Sequential thinking", "npx -y @modelcontextprotocol/server-sequential-thinking", "Work through a hard problem as a chain of thoughts that can be revised.", MCP_LICENSE, `${MCP_SERVERS}/tree/main/src/sequentialthinking`),
  program("Browser and local tools", "git", "Git", "uvx mcp-server-git", "Read and search the history of git repositories and make commits.", "MIT", `${MCP_SERVERS}/tree/main/src/git`),
  program("Browser and local tools", "time", "Time", "uvx mcp-server-time", "Tell the current time and convert between time zones.", "MIT", `${MCP_SERVERS}/tree/main/src/time`),
  // Pinned to Python 3.13: uv otherwise picks the newest Python, and on a computer with none of its own, such as a
  // cloud agent's, that was 3.15, for which onnxruntime (needed by MarkItDown) has no build, so the install failed.
  program("Browser and local tools", "markitdown", "MarkItDown", "uvx --python 3.13 markitdown-mcp", "Turn PDF, Word, Excel, PowerPoint and other files into plain text.", "MIT", "https://github.com/microsoft/markitdown"),
];

/** A ready-made skill that ships with Catervas, copied from an openly licensed collection. */
export interface SkillCatalogEntry {
  name: string;
  title: string;
  /** The shelf heading it is listed under. */
  category: string;
  /** When an agent should use it, in its author's words. */
  description: string;
  /** The licence it was published under. Its licence file is inside the skill's folder. */
  license: string;
  /** The exact version it was copied from. */
  source: string;
}

/**
 * The folder inside Catervas that holds the ready-made skills and their list.
 *
 * Worked out when first asked for, never when this file is loaded: the cloud host loads this file for the list of
 * connectors, in a place where a file has no address, and working it out there stopped the whole host from starting.
 */
export function skillCatalogDir(): string {
  return fileURLToPath(new URL("../assets/skill-catalog", import.meta.url));
}

let skillCatalog: SkillCatalogEntry[] | null = null;

/** The ready-made skills, as written by scripts/vendor-skills.mjs. */
export function skillCatalogEntries(): SkillCatalogEntry[] {
  skillCatalog ??= JSON.parse(
    fs.readFileSync(`${skillCatalogDir()}/catalog.json`, "utf8"),
  ) as SkillCatalogEntry[];
  return skillCatalog;
}

/** Commands the catalog once gave a connector, by its name, which saved connectors can still hold. */
const OUTDATED_COMMANDS: Record<string, string[]> = {
  playwright: ["npx -y @playwright/mcp@latest"],
  elevenlabs: ["uvx elevenlabs-mcp"],
};

/** What the catalog offers now in place of a command it once gave, or undefined for any other connector. */
function replacementOf(connector: ConnectorConfig): ConnectorConfig | undefined {
  if (connector.kind !== "stdio") return undefined;
  if (!OUTDATED_COMMANDS[connector.name]?.includes([connector.command, ...connector.args].join(" "))) return undefined;
  return CATALOG.find((entry) => entry.name === connector.name)?.connector;
}

/**
 * The connector as it must start today. A connector keeps the command it was added with, so one added from the
 * catalog before the catalog changed its command gets the catalog's current command and settings here. A command the
 * person wrote themselves is never touched. Neither is a program whose service the catalog now reaches on the
 * internet: the agent holds a key for the program and no sign-in for the service, so it keeps what works.
 */
export function currentConnector(connector: ConnectorConfig): ConnectorConfig {
  const now = replacementOf(connector);
  if (connector.kind !== "stdio" || now?.kind !== "stdio") return connector;
  return { ...connector, command: now.command, args: now.args, env: { ...connector.env, ...now.env } };
}

/**
 * A connector of the shelf as it is given to an agent or a workspace from now on. A program that the catalog replaced
 * with a service on the internet, as ElevenLabs' was, is given as that service. Without this, a computer that added
 * the program before could not add the service: the shelf holds one connector of each name.
 */
export function shelfConnector(connector: ConnectorConfig): ConnectorConfig {
  const now = replacementOf(connector);
  return now?.kind === "http" ? now : connector;
}
