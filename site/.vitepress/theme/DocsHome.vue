<script setup lang="ts">
// The first page of docs.catervas.com, in the shape of Linear's docs home: a short title, the four steps of the quick
// start, one card for each group of the sidebar, and a box for AI agents. The cards are neutral. Each carries one
// symbol (DocsSymbol.vue) in the colours of the dashboard's place symbols, on a pale square of its own colour, so the
// colours come from one set. Until 3 December 2026 each card had a workspace colour as a top line and a letter tile,
// which the owner found did not match. Since 8 December 2026 the page follows the workspace's Design System, as
// catervas.com does: a semibold headline, a Lead line, an Ink main button, mono eyebrow labels over two-tone
// headings, and Mist cards with a hairline and 20-pixel corners.
import { withBase } from "vitepress";
import DocsSymbol from "./DocsSymbol.vue";

const steps = [
  { title: "Install and start Catervas", text: "Three lines in a terminal open the dashboard.", link: "/guide/quick-start#_1-install-and-start-catervas" },
  { title: "Set up your first project", text: "Name it and choose its kind. It gets its own workspace.", link: "/guide/quick-start#_2-set-up-your-first-project" },
  { title: "Sign the agent in", text: "With your own AI account or key.", link: "/guide/quick-start#_3-sign-the-agent-in" },
  { title: "Give it its first task", text: "Type it, then answer on Waiting on you.", link: "/guide/quick-start#_4-give-the-agent-its-first-task" },
];

const sections = [
  {
    title: "Get started",
    text: "What Catervas is, the quick start, and your first agent.",
    symbol: "start",
    tint: "#ffc23d",
    links: [
      ["What is Catervas?", "/guide/what-is-catervas"],
      ["Quick start", "/guide/quick-start"],
      ["Install Catervas", "/guide/getting-started"],
      ["Concepts", "/guide/concepts"],
      ["Your first agent", "/guide/first-agent"],
    ],
  },
  {
    title: "Talk to your agent",
    text: "Give work in a chat, approve actions, and answer from your phone.",
    symbol: "talk",
    tint: "#ff5c8a",
    links: [
      ["Chat, approvals and previews", "/guide/chat-and-approvals"],
      ["Voice typing", "/guide/voice-typing"],
      ["Discord", "/guide/discord"],
      ["Slack", "/guide/slack"],
    ],
  },
  {
    title: "Plan and track work",
    text: "Cards on a board, loops, pages and spreadsheets.",
    symbol: "plan",
    tint: "#2ec4e6",
    links: [
      ["The board", "/guide/board"],
      ["Loops", "/guide/loops"],
      ["Pages and spreadsheets", "/guide/pages-and-spreadsheets"],
    ],
  },
  {
    title: "Workspaces and agents",
    text: "One workspace for each project, with jobs, goals and its agent.",
    symbol: "workspaces",
    tint: "#7c86ff",
    links: [
      ["Workspaces, jobs and goals", "/guide/workspaces"],
      ["Signing an agent in", "/guide/signing-in"],
      ["Where agents run", "/guide/where-agents-run"],
    ],
  },
  {
    title: "Connections",
    text: "GitHub, about 150 connectors and about three hundred skills.",
    symbol: "connections",
    tint: "#2ecf9a",
    links: [
      ["GitHub", "/guide/github"],
      ["Connectors and skills", "/guide/connectors-and-skills"],
      ["Signing in to Microsoft, Google, Slack and GitHub", "/guide/own-apps"],
    ],
  },
  {
    title: "Reference",
    text: "Settings, commands, backups, problems and the release status.",
    symbol: "reference",
    tint: "#a78bfa",
    links: [
      ["Commands", "/guide/commands"],
      ["Your data and backups", "/guide/data-and-backups"],
      ["Troubleshooting", "/guide/troubleshooting"],
      ["Release status", "/guide/status"],
    ],
  },
];
</script>

<template>
  <div class="dh">
    <header class="dh-hero">
      <p class="dh-release">
        <span class="dh-dot" aria-hidden="true"></span>
        Version 0.1.0, open source under the MIT License
      </p>
      <h1 class="dh-title">Catervas docs</h1>
      <p class="dh-lede">
        Give every project its own workspace and AI agent, on your own computer. These pages are for people with no technical
        training, and for AI agents.
      </p>
      <div class="dh-actions">
        <a class="dh-btn dh-btn-primary" :href="withBase('/guide/quick-start')">Start in four steps</a>
        <a class="dh-btn" :href="withBase('/guide/concepts')">Read the concepts</a>
      </div>
    </header>

    <section class="dh-steps" aria-labelledby="dh-steps-title">
      <p class="dh-eyebrow">Quick start</p>
      <h2 id="dh-steps-title" class="dh-section-title">Get started in four steps. <span>From install to first task.</span></h2>
      <ol class="dh-step-list">
        <li v-for="(step, index) in steps" :key="step.link">
          <a class="dh-step" :href="withBase(step.link)">
            <span class="dh-step-n" aria-hidden="true">{{ index + 1 }}</span>
            <span class="dh-step-title">{{ step.title }}</span>
            <span class="dh-step-text">{{ step.text }}</span>
          </a>
        </li>
      </ol>
    </section>

    <p class="dh-eyebrow dh-section-gap">All pages</p>
    <h2 class="dh-section-title">Browse the docs. <span>Grouped by what you want to do.</span></h2>
    <ul class="dh-grid">
      <li v-for="section in sections" :key="section.title" class="dh-card" :style="{ '--tint': section.tint }">
        <span class="dh-symbol"><DocsSymbol :name="section.symbol" :size="24" /></span>
        <h3 class="dh-card-title">{{ section.title }}</h3>
        <p class="dh-card-text">{{ section.text }}</p>
        <ul class="dh-links">
          <li v-for="[text, link] in section.links" :key="link">
            <a :href="withBase(link)">{{ text }}</a>
          </li>
        </ul>
      </li>
    </ul>

    <section class="dh-agents" aria-labelledby="dh-agents-title">
      <div style="--tint: #ff8a3d">
        <span class="dh-symbol"><DocsSymbol name="agents" :size="24" /></span>
        <h2 id="dh-agents-title" class="dh-card-title">For AI agents</h2>
        <p class="dh-card-text">
          Every page is also plain Markdown. Read the list of pages, or all of them in one file. Then read
          <a :href="withBase('/guide/for-agents')">Catervas for AI agents</a>.
        </p>
      </div>
      <ul class="dh-files">
        <li><a href="/llms.txt" target="_self">/llms.txt</a><span>Every page, with one line each</span></li>
        <li><a href="/llms-full.txt" target="_self">/llms-full.txt</a><span>Every page in one file</span></li>
        <li><a href="/guide/concepts.md" target="_self">/guide/concepts.md</a><span>One page as Markdown</span></li>
      </ul>
    </section>

    <p class="dh-foot">
      Catervas is free and open source under the MIT License. It provides no AI model: you bring your own agent program and
      your own account or key, and you pay the model's maker directly.
      <a href="https://github.com/ashaat-catervas/Catervas">Source code on GitHub</a>.
    </p>
  </div>
</template>

<style scoped>
/* Values from the Design System: Ink, Slate, Quiet, Mist (--vp-c-bg-soft) and Rule (--vp-c-divider); corners of
   10 (button), 8 (small), 12 (panel), 20 (card) and 999 (chip); type Heading 1, 2 and 3, Lead, Small and Label. */
.dh {
  max-width: 1080px;
  margin: 0 auto;
  padding: 64px 24px 104px;
}
.dh-hero {
  max-width: 680px;
}
.dh-release {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 24px;
  padding: 4px 12px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 999px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--vp-c-text-3);
}
.dh-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--catervas-run);
}
.dh-title {
  margin: 0;
  font-family: var(--catervas-font-display);
  font-size: clamp(32px, 4vw, 52px);
  line-height: 1.05;
  font-weight: 600;
  letter-spacing: -0.04em;
  color: var(--vp-c-text-1);
}
.dh-lede {
  max-width: 640px;
  margin: 16px 0 0;
  font-size: clamp(18px, 1.5vw, 21px);
  line-height: 1.5;
  letter-spacing: -0.005em;
  color: var(--vp-c-text-3);
}
.dh-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 32px;
}
.dh-btn {
  display: inline-flex;
  align-items: center;
  height: 44px;
  padding: 0 18px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg);
  font-size: 15px;
  font-weight: 550;
  line-height: 1;
  letter-spacing: -0.005em;
  color: var(--vp-c-text-1);
  text-decoration: none;
  transition: background-color 0.12s;
}
.dh-btn:hover {
  background: var(--vp-c-bg-soft);
}
.dh-btn-primary {
  border-color: transparent;
  background: var(--catervas-primary);
  color: var(--catervas-primary-text);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 1px 2px rgba(20, 22, 26, 0.2);
}
.dh-btn-primary:hover {
  background: var(--catervas-primary-hover);
}
/* The eyebrow over a section: the Design System's Label, in Geist Mono capitals. */
.dh-eyebrow {
  margin: 64px 0 12px;
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.3;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--vp-c-text-3);
}
.dh-section-gap {
  margin-top: 64px;
}
/* A two-tone heading: the claim in Ink, the follow-on in Quiet. */
.dh-section-title {
  margin: 0 0 24px;
  padding: 0;
  border: 0;
  font-family: var(--catervas-font-display);
  font-size: clamp(22px, 2vw, 28px);
  font-weight: 600;
  line-height: 1.15;
  letter-spacing: -0.025em;
  color: var(--vp-c-text-1);
}
.dh-section-title span {
  color: var(--catervas-quiet);
}
.dh-step-list {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  margin: 0;
  padding: 0;
  list-style: none;
  counter-reset: none;
}
.dh-step {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  padding: 20px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  background: var(--vp-c-bg-soft);
  color: inherit;
  text-decoration: none;
  transition: border-color 0.12s;
}
.dh-step:hover {
  border-color: var(--vp-c-text-3);
}
.dh-step-n {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin-bottom: 4px;
  border-radius: 50%;
  background: var(--vp-c-text-1);
  color: var(--vp-c-bg);
  font-size: 12px;
  font-weight: 600;
}
.dh-step-title {
  font-size: 17px;
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: -0.01em;
  color: var(--vp-c-text-1);
}
.dh-step-text {
  font-size: 14px;
  line-height: 1.5;
  color: var(--vp-c-text-3);
}
.dh-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 16px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.dh-card,
.dh-agents {
  padding: 28px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 20px;
  background: var(--vp-c-bg-soft);
}
.dh-symbol {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  margin-bottom: 16px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--tint) 16%, var(--vp-c-bg));
}
.dh-card-title {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 0;
  border: 0;
  font-family: var(--catervas-font-display);
  font-size: 22px;
  font-weight: 600;
  line-height: 1.15;
  letter-spacing: -0.025em;
  color: var(--vp-c-text-1);
}
.dh-card-text {
  margin: 8px 0 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--vp-c-text-3);
}
.dh-links {
  margin: 16px 0 0;
  padding: 0;
  list-style: none;
}
.dh-links li + li {
  margin-top: 8px;
}
/* Links are Ink with a line under them, as in the rest of the docs. */
.dh-links a,
.dh-foot a,
.dh-card-text a,
.dh-files a {
  font-size: 14px;
  font-weight: 500;
  color: var(--vp-c-text-1);
  text-decoration: underline;
  text-decoration-color: var(--catervas-link-line);
  text-decoration-thickness: 1px;
  text-underline-offset: 3px;
  transition: text-decoration-color 0.12s;
}
.dh-links a:hover,
.dh-foot a:hover,
.dh-card-text a:hover,
.dh-files a:hover {
  text-decoration-color: currentColor;
}
.dh-agents {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 24px;
  margin-top: 16px;
}
.dh-files {
  margin: 0;
  padding: 0;
  list-style: none;
}
.dh-files li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
  padding: 8px 0;
  border-bottom: 1px solid var(--vp-c-divider);
}
.dh-files li:last-child {
  border-bottom: 0;
}
.dh-files a {
  font-family: var(--vp-font-family-mono);
  font-size: 14px;
}
.dh-files span {
  font-size: 14px;
  color: var(--vp-c-text-3);
}
.dh-foot {
  max-width: 640px;
  margin: 48px 0 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--vp-c-text-3);
}
@media (max-width: 960px) {
  .dh-step-list {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 720px) {
  .dh-step-list {
    grid-template-columns: 1fr;
  }
  .dh {
    padding: 40px 20px 80px;
  }
  .dh-card,
  .dh-agents {
    padding: 24px;
    grid-template-columns: 1fr;
  }
}
</style>
