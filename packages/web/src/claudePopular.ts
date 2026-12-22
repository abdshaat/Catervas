/**
 * The connectors that people use most with Claude, for the tab Claude Connectors, in the order of Claude's own
 * directory (claude.com/marketplace, read on 22 December 2026). Only those whose logo Catervas may show are here. Each has
 * the id of its page at claude.ai, where a person connects it. The rest of the directory is one press away.
 */
export interface PopularConnector {
  /** As people know it. An account can call it a little differently, such as "Zoom for Claude". */
  name: string;
  /** The key of its logo in claudeLogo.ts. */
  logo: string;
  /** What an agent can do with it, in a few words. */
  about: string;
  /** Its page at claude.ai/directory. */
  id: string;
}

const row = (name: string, logo: string, about: string, id: string): PopularConnector => ({ name, logo, about, id });

export const POPULAR_CONNECTORS: readonly PopularConnector[] = [
  row("Google Drive", "google-drive", "Find, read and add files", "b89f7865-a755-4f86-8062-c3bd651740ce"),
  row("Gmail", "gmail", "Search the inbox, draft and send", "2701e52f-b826-4aaf-8b25-11f2a97c98b0"),
  row("Google Calendar", "google-calendar", "See the schedule and plan meetings", "2a838eaa-f7b4-4bc2-bd47-c326f3c813c5"),
  row("Microsoft 365", "microsoft", "Outlook, Teams, OneDrive and SharePoint", "ce0c9cda-5ea5-44c5-9cf2-40810dfa6582"),
  row("Canva", "canva", "Find, make and export designs", "eb9240f2-e1c1-43c1-828f-0fda40c22e4c"),
  row("Slack", "slack", "Search channels and send messages", "597f662f-36de-437e-836e-5a81013cbfbe"),
  row("Notion", "notion", "Search and update pages", "69f3a300-cc60-48c4-b237-dfac56530dbf"),
  row("Atlassian", "atlassian", "Work in Jira and Confluence", "11ba10d9-477b-4988-bd1c-90a7fa680dc1"),
  row("Figma", "figma", "Read designs and make diagrams", "c758d038-d8eb-4421-b426-9dd68dc7f84a"),
  row("Supabase", "supabase", "Manage databases and sign-in", "11ca66fc-1e98-49d5-ab9b-7cb4672a8f10"),
  row("Shopify", "shopify", "Run and analyse a store", "80917cb7-3071-4fca-b053-a4262d356c60"),
  row("ElevenLabs", "elevenlabs", "Manage voice agents", "4a542638-16d2-4bd1-9937-efa473d3f2f0"),
  row("Vercel", "vercel", "Manage projects and deployments", "7eb42afe-0087-4493-a105-da2b021d5c03"),
  row("HubSpot", "hubspot", "Use contacts, deals and tickets", "875dee50-9b3f-452b-af8c-fbc839966273"),
  row("Linear", "linear", "Manage issues and projects", "fa50c30c-9f62-4f94-b851-217868185db6"),
  row("Granola", "granola", "Ask about your meeting notes", "4d608ca4-1664-4ddd-be1c-c88c0ea2ec7e"),
  row("PubMed", "pubmed", "Search medical research", "81cc5080-a204-4aa1-a694-fa868a3c8721"),
  row("Firecrawl", "firecrawl", "Search the web and read pages", "8bedbd43-e074-4a82-8bc3-53ef89afc032"),
  row("Dropbox", "dropbox", "Find and sort files", "1e4280cc-037c-47f0-9873-56bea1871bdb"),
  row("Asana", "asana", "Plan tasks, projects and goals", "41aefcf3-a829-45eb-8cee-d90b93912f57"),
  row("Context7", "context7", "Current documentation for code", "37153cd7-b17c-470e-8b46-007e2859e0f3"),
  row("Adobe", "adobe", "Edit pictures, video and design", "22854937-9510-4b57-9230-62c820102d8f"),
  row("ClickUp", "clickup", "Manage tasks and documents", "aa5a2bca-4004-49ea-bc2b-978162587a3a"),
  row("Spotify", "spotify", "Find music and podcasts", "86925244-b3bb-415b-b7e8-6e3cd1392247"),
  row("Zoom", "zoom", "Search and sum up meetings", "1ed68a66-c371-4d26-82dc-28e6c260ece8"),
  row("Indeed", "indeed", "Search for jobs", "78cb9092-b837-4439-845d-fdccd5723e7f"),
  row("monday.com", "monday", "Manage boards and projects", "49e0f9ba-7d45-4fb6-b098-55eec956fbc6"),
  row("Strava", "strava", "Look into training data", "135cc9eb-d5aa-4e24-81b0-6e78a3cff862"),
  row("Cloudflare", "cloudflare", "Manage sites and applications", "2d60210c-dd92-4be0-b09c-3662f10445c9"),
  row("Zapier", "zapier", "Run actions in thousands of apps", "1f6f271e-3d29-4241-b35e-8abe6def4891"),
  row("Miro", "miro", "Read and add to boards", "72480fb8-32ed-4075-b1c4-79e09c858b29"),
  row("Airtable", "airtable", "Read and change tables", "cb504fab-e494-490f-bff8-bb3ab23a2209"),
  row("Datadog", "datadog", "Look into errors and metrics", "68268024-1a91-4316-a9e1-14ecb814cb18"),
  row("Netlify", "netlify", "Publish and manage websites", "816d73d2-2c34-4ad5-a1a3-c119c719e3af"),
  row("Todoist", "todoist", "Manage your tasks", "d1bac76b-5673-4d98-b275-41451f3dd847"),
  row("Trello", "trello", "Manage boards and cards", "7bc869f4-0f64-4dd6-9c19-bee47499508c"),
  row("Lovable", "lovable", "Build and publish apps", "1d9dadfe-0a7d-4a47-af18-101ae0ae0efd"),
  row("Stripe", "stripe", "Payments, customers and invoices", "de127013-63f1-43d0-8dd2-b6cb5b4e5d1b"),
  row("Sentry", "sentry", "Find and explain errors", "46d6322a-5f75-4822-b739-f49261805e9c"),
  row("Microsoft Learn", "microsoft", "Search Microsoft's documentation", "89a7ddf5-2a6b-410c-be11-aa0e1a1b35a6"),
  row("HyperFrames by HeyGen", "heygen", "Edit videos and captions", "275b944b-60a0-4f0d-9e55-0c0e5927a5c7"),
  row("Google Cloud BigQuery", "bigquery", "Ask questions of large data", "7c316b77-98a0-4dbb-8b54-a96ae26a884f"),
  row("PostHog", "posthog", "Look into product use", "50688846-553c-4a12-bc21-df94d2173734"),
  row("Gamma", "gamma", "Make presentations and documents", "ba1eef5a-c510-416e-b5fa-c34d523d81a1"),
  row("Buffer", "buffer", "Plan social media posts", "9e536e6c-e8bf-42be-bea4-ef8e02c4d848"),
  row("Fireflies", "fireflies", "Search and sum up meetings", "839a0ae2-0c0f-4c27-9f85-726ed6515536"),
  row("Wix", "wix", "Make and manage a website", "780a3621-8271-4822-bd0b-b9cab309375d"),
  row("Xero", "xero", "Read the accounts of a business", "4c1fcb68-c482-46c5-a677-659eaf2f2c85"),
  row("Hostinger", "hostinger", "Manage hosting and domains", "d7ae695c-a7df-4444-88be-680c8b2b09c6"),
  row("Snowflake", "snowflake", "Ask questions of company data", "ee49809c-50e1-4b24-bc17-17ce8887bfdf"),
  row("Booking.com", "booking", "Find hotels and homes", "487a895f-84d3-4c21-925f-c6c3552b94cc"),
  row("Box", "box", "Find and use company files", "a5380429-c773-4180-b642-301418240c8c"),
  row("Exa", "exa", "Search the web and code", "91408932-1110-4350-97c7-2d6b3a6d9694"),
  row("Make", "make", "Build automations", "038318ff-ed0d-45f8-a453-b01de0071561"),
  row("Hugging Face", "huggingface", "Find models and data sets", "37ed56d5-9d61-4fd4-ad00-b9134c694296"),
  row("Expedia", "expedia", "Search flights and hotels", "21506a18-96ae-40d0-9a9d-1433e08a8bc4"),
  row("Semrush", "semrush", "Research search words and rivals", "8194f7ea-e733-4e80-bd77-e504fd4ed5e5"),
  row("Mobbin", "mobbin", "Find examples of app screens", "705ad993-53e3-4be6-b32c-cc9cff5225f6"),
  row("Trimble SketchUp", "sketchup", "Make 3D models", "b982ecd1-ee51-45f0-99d9-9330a0dd8b0c"),
  row("WordPress", "wordpress", "Write and publish a site", "e6fc4c18-ea48-4752-9912-7a13bf9999ed"),
  row("Intercom", "intercom", "Read customer conversations", "b2def8dc-ae47-4d46-877a-19b6a6ebb771"),
  row("Calendly", "calendly", "Share times and book meetings", "d778b2f9-25f4-42a2-87ab-dbaa896deb1b"),
  row("n8n", "n8n", "Run your workflows", "d86fa999-100c-4212-ad7f-2fefea661ef1"),
  row("Resend", "resend", "Send email from your domain", "b770b020-8081-435f-8e05-4bee9c2a8772"),
  row("Lucid", "lucid", "Make diagrams", "0cce5c8c-7590-41d0-abbe-aa5c64961ac0"),
  row("Picsart", "picsart", "Make pictures and videos", "4f1ba81e-dd57-416e-a0ec-5a64c13ba74c"),
  row("Salesforce", "salesforce", "Use sales and service data", "a352dbf6-c732-43d4-84c1-0bbb389d3921"),
];
