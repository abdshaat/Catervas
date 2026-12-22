import type { WellKnownConnector } from "./AccountConnectors";

/**
 * The connectors that OpenAI lists first for Codex, for the tab ChatGPT Connectors, in the order of OpenAI's own
 * directory (github.com/openai/plugins, read on 22 December 2026). Only those whose logo Catervas may show are here.
 * Each has OpenAI's id of the connector, which its page at chatgpt.com ends with. The rest is one press away.
 */
const row = (name: string, logo: string, about: string, id: string): WellKnownConnector => ({ name, logo, about, id });

export const CHATGPT_POPULAR: readonly WellKnownConnector[] = [
  row("Gmail", "gmail", "Search the inbox, draft and send", "connector_2128aebfecb84f64a069897515042a44"),
  row("Google Drive", "google-drive", "Work in Drive, Docs, Sheets and Slides", "connector_5f3c8c41a1e54ad7a76272c89e2554fa"),
  row("Google Calendar", "google-calendar", "See the schedule and plan meetings", "connector_947e0d954944416db111db556030eea6"),
  row("Slack", "slack", "Read channels and send messages", "asdk_app_69a1d78e929881919bba0dbda1f6436d"),
  row("Notion", "notion", "Search and update pages", "asdk_app_69c18c28f1188191bf5b8445c4ab0a2e"),
  row("Outlook Email", "microsoft", "Search the inbox, draft and send", "connector_4aaab2856305417b993eca9a216aaf6e"),
  row("Outlook Calendar", "microsoft", "See the schedule and plan meetings", "connector_e6a7394682e24467ac68c60696f275a4"),
  row("Teams", "microsoft", "Read chats and follow up", "connector_246af0940da3457da0e751171dc1ce60"),
  row("SharePoint", "microsoft", "Find and read files of the team", "connector_1e4f6a44acf14e3ca1d96672f8c945bc"),
  row("GitHub", "github", "Read code, issues and pull requests", "connector_76869538009648d5b282a4bb21c3d157"),
  row("Linear", "linear", "Plan work and update issues", "asdk_app_69a089a326dc8191b32a3f2553f5be2c"),
  row("Atlassian Rovo", "atlassian", "Work in Jira and Confluence", "connector_692de805e3ec8191834719067174a384"),
  row("Figma", "figma", "Read designs and turn them into code", "connector_68df038e0ba48191908c8434991bbac2"),
  row("Canva", "canva", "Make, review and edit designs", "connector_68df33b1a2d081918778431a9cfca8ba"),
  row("Stripe", "stripe", "Look at payments and customers", "asdk_app_6983c208e5f8819196b7511519f97993"),
  row("Vercel", "vercel", "Build and publish web apps", "connector_690a90ec05c881918afb6a55dc9bbaa1"),
  row("Supabase", "supabase", "Manage and query databases", "asdk_app_69d3e5ee6a708191baa733f7b8931995"),
  row("Shopify", "shopify", "Build and manage a store", "asdk_app_69e65c430b3081919aa4d962ab5d1698"),
  row("Airtable", "airtable", "Read and update bases", "asdk_app_693ca6ce2db08191bb52d66743c65184"),
  row("ClickUp", "clickup", "Manage tasks and docs", "asdk_app_69431e6d26b88191b4029488aeb42f5b"),
  row("monday.com", "monday.com", "Manage projects, tasks and customers", "connector_690aabb71bf481918b8d5b614ed3fd4c"),
  row("Dropbox", "dropbox", "Find, save and share files", "asdk_app_69b31dc2110c8191b8b47dc98fe5a052"),
  row("Zoom", "zoom", "Read meetings and their summaries", "asdk_app_69373a13116c819189d046aea1278836"),
  row("Granola", "granola", "Read meeting notes", "asdk_app_697761cab6f48191b5ed345919a3ce8b"),
  row("PostHog", "posthog", "Analyse how people use a product", "asdk_app_699caef2d680819188727b0ddbb349dd"),
  row("Datadog", "datadog", "Search logs, metrics and incidents", "asdk_app_69e8c7f174a08191a28b6da96c8062c4"),
  row("Adobe", "adobe", "Design, combine and edit files", "asdk_app_69312da8e4dc81919370cb86fd172b6c"),
  row("Lovable", "lovable", "Build apps and websites", "asdk_app_693a0a79ffe48191901173077edcf914"),
  row("Higgsfield", "higgsfield", "Make pictures and videos", "asdk_app_6a3293e129088191abf0875820e839da"),
];
