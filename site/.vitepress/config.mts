import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vitepress";
import { icon } from "./icons";

// The public website for Catervas, served at https://docs.catervas.com.
// It is a static site: plain pages, no sign-in, nothing running behind it.
// How it is built and hosted is described in site/README.md.

const repo = "https://github.com/abdshaat/Catervas";
const site = "https://docs.catervas.com";

/** Pages that only point to their new place. Old links still open them. */
const MOVED = ["guide/pages"];

// The sidebar, grouped by what a reader wants to do, as Linear's docs are. It also gives the order of
// llms.txt and llms-full.txt, which buildEnd writes below.
const SIDEBAR = [
  {
    text: "Get started",
    items: [
      { text: "What is Catervas?", link: "/guide/what-is-catervas", icon: "info" },
      { text: "Quick start", link: "/guide/quick-start", icon: "rocket" },
      { text: "The desktop app", link: "/guide/desktop-app", icon: "monitor" },
      { text: "Install Catervas", link: "/guide/getting-started", icon: "download" },
      { text: "Concepts", link: "/guide/concepts", icon: "bulb" },
      { text: "Your first agent", link: "/guide/first-agent", icon: "bot" },
    ],
  },
  {
    text: "Talk to your agent",
    items: [
      { text: "Chat, approvals and previews", link: "/guide/chat-and-approvals", icon: "chat" },
      { text: "Voice typing", link: "/guide/voice-typing", icon: "mic" },
      { text: "Discord", link: "/guide/discord", icon: "bubble" },
      { text: "Slack", link: "/guide/slack", icon: "hash" },
    ],
  },
  {
    text: "Plan and track work",
    items: [
      { text: "Threads", link: "/guide/threads", icon: "threads" },
      { text: "Loops", link: "/guide/loops", icon: "repeat" },
      { text: "Artifacts", link: "/guide/artifacts", icon: "page" },
      { text: "Design systems", link: "/guide/design-system", icon: "palette" },
    ],
  },
  {
    text: "Workspaces and agents",
    items: [
      { text: "Workspaces, jobs and goals", link: "/guide/workspaces", icon: "grid" },
      { text: "Context center", link: "/guide/context-center", icon: "bulb" },
      { text: "Giving agents a model", link: "/guide/signing-in", icon: "key" },
      { text: "Where agents run", link: "/guide/where-agents-run", icon: "box" },
    ],
  },
  {
    text: "Connections",
    items: [
      { text: "GitHub", link: "/guide/github", icon: "branch" },
      { text: "Connectors and skills", link: "/guide/connectors-and-skills", icon: "plug" },
      { text: "Signing in to GitHub", link: "/guide/own-apps", icon: "login" },
      { text: "Catervas account", link: "/guide/catervas-account", icon: "login" },
      { text: "Control your agents from your phone", link: "/guide/phone", icon: "chat" },
    ],
  },
  {
    text: "For AI agents",
    items: [
      { text: "Catervas for AI agents", link: "/guide/for-agents", icon: "code" },
      { text: "Workspace tools", link: "/guide/agent-tools", icon: "wrench" },
    ],
  },
  {
    text: "Reference",
    items: [
      { text: "Settings for all of Catervas", link: "/guide/settings", icon: "sliders" },
      { text: "Commands", link: "/guide/commands", icon: "terminal" },
      { text: "Configuration", link: "/guide/configuration", icon: "braces" },
      { text: "Your data and backups", link: "/guide/data-and-backups", icon: "archive" },
      { text: "Troubleshooting", link: "/guide/troubleshooting", icon: "buoy" },
      { text: "Release status", link: "/guide/status", icon: "check" },
    ],
  },
];

/** The sidebar as VitePress draws it: each page name after its small symbol, as in Linear's docs. */
const SIDEBAR_SHOWN = SIDEBAR.map((group) => ({
  text: group.text,
  items: group.items.map((item) => ({ text: `${icon(item.icon)}<span class="sb-label">${item.text}</span>`, link: item.link })),
}));

/** The page's Markdown without its frontmatter, and the description the frontmatter gives, if any. */
function readPage(file: string): { body: string; description: string } {
  const raw = fs.readFileSync(file, "utf8");
  const match = raw.match(/^---\n([\s\S]*?)\n---\n/);
  const description = match?.[1].match(/^description:\s*(.+)$/m)?.[1].trim() ?? "";
  const body = (match ? raw.slice(match[0].length) : raw).trim() + "\n";
  if (description) return { body, description };
  // Without a description, the first paragraph after the title stands in.
  const first = body.split("\n\n").find((part) => part.trim() && !part.startsWith("#")) ?? "";
  const sentence = first.replace(/\s+/g, " ").replace(/\*\*/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim().split(/(?<=\.)\s/)[0] ?? "";
  return { body, description: sentence };
}

/**
 * For agents, as Linear's docs do: every guide page is also served as Markdown at its address with .md, and
 * llms.txt lists them all, with llms-full.txt holding every page in one file.
 */
function writeAgentFiles(srcDir: string, outDir: string): void {
  const index: string[] = [
    "# Catervas docs",
    "",
    "> Catervas is a free, open source program (MIT License) that runs on a person's own computer. It gives each project its own workspace, with its own AI agent, GitHub account, connections, skills and files. These workspaces are not a sandbox: an agent that runs outside Docker can read other files of the person's user account. An agent runs on Claude Code, Codex or Antigravity CLI for Gemini. Gemini needs a Gemini API key and runs outside Docker. Catervas provides no AI model: people bring their own key or plan, keep it in the agent's own Model center, and pay the model's maker. Each conversation with an agent is a thread: the agent records each request, and Catervas follows the thread until every request is finished, a change to code only when its pull request is merged. The agents keep each project's context in the Context center. Catervas is released and is installed from its GitHub repository.",
    "",
    `Every page below is Markdown. The same pages as web pages are at the same addresses without .md. All pages in one file: ${site}/llms-full.txt. The product and the company: https://catervas.com/llms.txt. Source code: ${repo}.`,
    "",
  ];
  const full: string[] = [`# Catervas docs: every page\n\nSource: ${site}. Index: ${site}/llms.txt.\n`];
  // Search engines and AI assistants tell the pages apart by their descriptions, so each page needs one of its own.
  const seen = new Map<string, string>();
  for (const name of fs.readdirSync(path.join(srcDir, "guide")).filter((each) => each.endsWith(".md")).sort()) {
    const written = fs.readFileSync(path.join(srcDir, "guide", name), "utf8").match(/^---\n([\s\S]*?)\n---\n/)?.[1].match(/^description:\s*(.+)$/m)?.[1].trim();
    if (!written) throw new Error(`site/guide/${name} has no description at its top`);
    if (seen.has(written)) throw new Error(`site/guide/${name} has the same description as ${seen.get(written)}`);
    seen.set(written, name);
  }
  for (const group of SIDEBAR) {
    index.push(`## ${group.text}`, "");
    for (const item of group.items) {
      const file = path.join(srcDir, `${item.link}.md`);
      const { body, description } = readPage(file);
      const target = path.join(outDir, `${item.link}.md`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, body);
      index.push(`- [${item.text}](${site}${item.link}.md): ${description}`);
      full.push(`\n---\n\nPage: ${site}${item.link}\n\n${body}`);
    }
    index.push("");
  }
  fs.writeFileSync(path.join(outDir, "llms.txt"), index.join("\n"));
  fs.writeFileSync(path.join(outDir, "llms-full.txt"), full.join(""));
}

export default defineConfig({
  title: "Catervas",
  titleTemplate: ":title · Catervas",
  description:
    "Catervas gives every project you work on its own workspace, with its own AI agent, GitHub account, skills and files.",
  lang: "en",
  cleanUrls: true,
  // site/README.md is for people working on the site, not a page of it.
  srcExclude: ["README.md"],
  lastUpdated: true,
  // Light or dark follows the visitor's computer, as the dashboard's "Match my
  // computer" does; the switch in the top bar still changes it.
  appearance: true,
  // A page that only says where its subject went stays out of the list for search engines.
  sitemap: { hostname: site, transformItems: (items) => items.filter((item) => !MOVED.includes(item.url)) },
  buildEnd: (config) => writeAgentFiles(config.srcDir, config.outDir),
  // Each page names its one address, without .html, as cleanUrls serves it, so that search engines and
  // AI assistants count /guide/threads and /guide/threads.html as one page.
  transformPageData(pageData) {
    const address = `${site}/${pageData.relativePath}`.replace(/(^|\/)index\.md$/, "$1").replace(/\.md$/, "");
    pageData.frontmatter.head ??= [];
    pageData.frontmatter.head.push(["link", { rel: "canonical", href: address }]);
    if (MOVED.includes(pageData.relativePath.replace(/\.md$/, ""))) pageData.frontmatter.head.push(["meta", { name: "robots", content: "noindex" }]);
  },

  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: "/mark-on-white.svg", media: "(prefers-color-scheme: light)" }],
    ["link", { rel: "icon", type: "image/svg+xml", href: "/mark-on-dark.svg", media: "(prefers-color-scheme: dark)" }],
    ["meta", { name: "theme-color", content: "#FFFFFF", media: "(prefers-color-scheme: light)" }],
    ["meta", { name: "theme-color", content: "#14161A", media: "(prefers-color-scheme: dark)" }],
    ["meta", { property: "og:type", content: "website" }],
    ["meta", { property: "og:site_name", content: "Catervas" }],
    ["meta", { property: "og:title", content: "Catervas docs" }],
    [
      "meta",
      {
        property: "og:description",
        content:
          "Catervas gives every project you work on its own workspace, with its own AI agent, GitHub account, skills and files. Catervas provides no AI model: you bring your own account or key.",
      },
    ],
  ],

  themeConfig: {
    logo: { light: "/lockup-horizontal-light.svg", dark: "/lockup-horizontal.svg", alt: "Catervas" },
    // "Catervas | Docs" at the top of the sidebar, as Linear's docs show their mark beside "Docs".
    siteTitle: "Docs",

    nav: [
      { text: "Docs", link: "/guide/what-is-catervas", activeMatch: "/guide/(?!for-agents|agent-tools)" },
      { text: "Quick start", link: "/guide/quick-start" },
      { text: "For AI agents", link: "/guide/for-agents", activeMatch: "/guide/(for-agents|agent-tools)" },
      { text: "catervas.com", link: "https://catervas.com" },
    ],

    // The same sidebar on every page, the docs home included, as in Linear's docs.
    sidebar: { "/": SIDEBAR_SHOWN },

    socialLinks: [{ icon: "github", link: repo }],

    search: { provider: "local" },

    editLink: {
      pattern: `${repo}/edit/development/site/:path`,
      text: "Suggest a change to this page",
    },

    outline: { level: [2, 3], label: "On this page" },
    docFooter: { prev: "Previous", next: "Next" },
    lastUpdated: { text: "Last updated" },

    footer: {
      message: "Catervas, under the MIT License. Catervas provides no AI model.",
      copyright: "© 2026 Catervas Solutions LLC",
    },
  },
});
