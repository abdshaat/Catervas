# The ready-made library of connectors and skills

Catervas ships with a list of well-known connectors and a set of ready-made skills, so that nobody has to look up an address, a command or a set of instructions. This document records what is in the library, where each thing came from, under which licence, and what was looked at and left out. It was last brought up to date on 2026-11-22.

The connectors are listed in `packages/daemon/src/catalog.ts`. The skills are kept, with their licence files, in `packages/daemon/assets/skill-catalog`. Both appear in the dashboard in the directory at the bottom of Home, under "Connectors and skills": rows for most used, popular workflows, trending and new, then categories with symbols. The directory's categories, the hand-picked rows and the list of what is new are in `packages/web/src/directoryLogic.ts`; a new connector or skill should be put at the top of `NEWEST` there, and its category checked by `packages/web/test/directory.test.ts`. The connectors also appear in the Connectors section of each agent and each group. The skills also appear in each agent's Skills tab, and in the Skills card of each workspace, where a switch on each card turns a skill on or off for that agent or workspace alone. Nothing in the library is used by an agent until it is given to one: pressing a card lists every agent and workspace with an Add button for each, and the one added to gets its own copy and its own sign-in.

## How the licence question differs for connectors and for skills

A connector that is a service on the internet is only an address. Catervas copies nothing from it, so there is no licence to comply with; the service's own terms apply to whoever signs in. A connector that is a program on this machine is fetched from its publisher by `npx` or `uvx` the first time an agent uses it. Catervas does not ship that program either, but the licence it is published under is recorded here and shown in the dashboard.

A skill is different, because its text is copied into Catervas and handed on to agents. Only skills published under a licence that allows copying and redistribution were brought over, which in practice means MIT and Apache-2.0. Both ask for the same thing: that the licence text and copyright notice travel with the copy. So every skill's folder holds its licence file, and the copy an agent is given holds it too. No skill's text was changed. Files that are not text, such as icons, were left out.

A few skills were written for Catervas itself, under Catervas's own licence (MIT). They are kept in `packages/daemon/own-skills`, which says for each one why it was written.

## Connectors: 150 in twelve groups

Of the 150, 120 sign in through the browser, 14 need no sign-in, and 16 are programs that run on this machine. Seven of the programs need a key, and a card in the dashboard says so before it is added.

What was checked, and what was not:

- **Services that sign in through the browser.** Each was asked for its address and its published sign-in details, in the same way Catervas asks when "Connect" is pressed, and each publishes what Catervas needs: where to sign in, where to renew, and an address where Catervas can introduce itself. The first 42 were checked on 2026-11-10, 33 more on 2026-11-11, Trello on 2026-11-15, 18 more on 2026-11-16, and 5 more on 2026-11-17. Catervas did not introduce itself or sign in anywhere, so the last step, a person approving on the service's own page, has not been tried for any of them.
- **Services that need no sign-in.** Each answered an ordinary request on 2026-11-11, or on 2026-11-16 for the seven added that day, which were also asked for their list of tools and gave it.
- **Programs that run on this machine.** Each one's licence and existence were read from where it is published (npm or PyPI). None of them was started, so whether each starts and answers has not been tried. Those that run with `uvx` need uv installed.

The address list was put together from the services' own documentation and then tested; an address that did not answer with usable sign-in details was dropped.

The 25 connectors added on 2026-11-16 were found by the daily search for new skills and connectors. About 320 addresses, from the official MCP registry and a public list of hosted connectors, were asked for their sign-in details. Of those that answered well, the ones kept are well-known services that publish the address in their own documentation, which was checked page by page; where a service's documentation gave a different address from the list, its own address was used. Help Scout, New Relic and Semrush need a paid plan, and their cards say so.

The 5 connectors added on 2026-11-17 are DigitalOcean, Fly.io, Upstash, Algolia and Mapbox. The daily search read about 6,000 entries of the official MCP registry that had changed since 2026-11-15, matched the hosted ones against the logos in Simple Icons, and tried the addresses of about twenty more well-known services. Each address kept was then read from the company's own pages. DigitalOcean's is its "MCP Router", one address in front of all of its own connectors, which its documentation recommends. Fly.io's address has no `/mcp` at the end, because that is how Fly gives it, and Fly calls the connector a beta. Algolia's connector only reads: it searches an account's indices and its search analytics.

The connector added later on 2026-11-17, in a second daily run that day, is Strava (`https://mcp.strava.com/mcp`). Strava's own support page gives this address, and it signs in through the browser with Strava's own sign-in. The connection is read-only: an agent can read the person's own activities and training figures, and cannot upload, change or delete anything. Its mark comes from Simple Icons version 16.38.0 (CC0). The same run checked Vanta, Mux and WorkOS, which are waiting for a logo; they are listed under "Looked at and left out".

On 2026-11-20 Storyblok (`https://mcp.storyblok.com/mcp`, for website content) was added. Its address is given in Storyblok's own setup page, the checker answers it without a sign-in, and its mark comes from Simple Icons 16.38.0 (CC0), as the `storyblok` entry in `packages/web/src/logos.ts`. Its docs recommend OAuth, so the card is listed as needing no sign-in, as the checker found, and the person should confirm the sign-in when the card is used.
On 2026-11-21 Similarweb (`https://mcp.similarweb.com/mcp`, for website traffic and competitor data) and GoDaddy (`https://mcp.godaddy.com/mcp`, for searching and checking domain names) were added. Both addresses are named in the publisher's own documentation, the checker answers both with a browser sign-in, and both marks come from Simple Icons 16.38.0 (CC0), as the `similarweb` and `godaddy` entries in `packages/web/src/logos.ts`. Similarweb's own pages also mention an API key, but the sign-in it offers in the browser is what Catervas uses. GoDaddy's documentation was checked for the `/mcp` path, because one directory reports a 404 there; the checker reached that path with a sign-in, so it is what is listed.

On 2026-11-23 Mailchimp (`https://mcp.mailchimp.com/mcp`, for email audiences and campaigns) and Hashnode (`https://mcp.hashnode.com/mcp`, for blog posts) were added. Both sign in through the browser, and Catervas can introduce itself to them. Mailchimp's address is on its own website, and the address's security certificate is issued to Intuit, the company that owns Mailchimp. Hashnode's address is on its own website, but its documentation could not be opened that day, so the address was not seen printed there. Mailchimp had been left out earlier because no usable sign-in details were published. Both marks come from Simple Icons version 16.38.1 (CC0). The same run found Jotform (`https://mcp.jotform.com`), Vapi (`https://mcp.vapi.ai/mcp`), Whimsical (`https://mcp.whimsical.com/mcp`) and Krisp (`https://mcp.krisp.ai/mcp`), which now sign in through the browser. They are waiting for a logo, because Simple Icons has no mark for them and their brand kits were not checked.

Five more were found the same day and are waiting for a logo, because Simple Icons has no mark for any of them and their brand kits were not checked: Readwise (`https://mcp2.readwise.io/mcp`, named in docs.readwise.io), PandaDoc (`https://mcp.pandadoc.com/v1/mcp`, named in developers.pandadoc.com), Harness (`https://mcp.harness.io/mcp`, named in developer.harness.io), Gorgias (`https://mcp.gorgias.com/mcp`, which needs no sign-in, but only third-party pages name it) and Smithery (`https://mcp.smithery.ai/mcp`, whose own documentation does not name that host).


The three connectors added on 2026-11-19 are Expensify (`https://www.expensify.com/mcp`), Better Stack (`https://mcp.betterstack.com`) and Greenhouse (`https://mcp.greenhouse.io/mcp`). Each signs in through the browser with the service's own sign-in, and each address is given in the service's own documentation: Expensify's help centre, Better Stack's integrations page and Greenhouse's support article. Expensify's help article says its server gives read-only access through a Search tool, and that it cannot create, edit or delete anything. Better Stack's documentation says its server can create and change incidents, monitors and dashboards, so the person chooses "Full access" at sign-in only when that is wanted, and the server can be limited to some tools with headers. Greenhouse's admins choose which scopes the server may use in Dev Center, and the default is read-only. The marks come from Simple Icons version 16.38.0 (CC0), under the names `expensify`, `betterstack` and `greenhouse`, and each is the service's own mark.

The seven connectors added on 2026-11-22 are Appwrite (`https://mcp.appwrite.io/`), Hostinger (`https://mcp.hostinger.com`), Expo (`https://mcp.expo.dev/mcp`), CockroachDB Cloud (`https://cockroachlabs.cloud/mcp`), Plane (`https://mcp.plane.so/http/mcp`), Mermaid (`https://mcp.mermaid.ai/mcp`) and Kong Konnect (`https://us.mcp.konghq.com/`). Each signs in through the browser, and each address is given in the service's own documentation: Appwrite's and Expo's docs, Hostinger's support article, Cockroach Labs' docs, Plane's and Kong's developer pages and Mermaid's docs. Points a person should know: Appwrite's connector can create, change and delete resources of an Appwrite Cloud project, and asks for a confirmation flag before a change. Hostinger's can change servers, domains, DNS records and billing. Expo's can start and cancel builds, which can cost money, and searching Expo's documentation through it needs a paid plan. With CockroachDB Cloud the person chooses reading or writing at sign-in. Plane's is tied to one workspace. Mermaid's documentation now gives `mcp.mermaid.ai`; the older `mcp.mermaidchart.com` still answers but is no longer documented, and Mermaid's sign-in is run for it by Supabase. Kong's address is the one for the United States; Kong also gives addresses that start with `global.`, `eu.`, `au.` and `in.`, which can be added as custom connectors. The marks come from Simple Icons version 16.38.1 (CC0), under the names `appwrite`, `hostinger`, `expo`, `cockroachlabs`, `plane`, `mermaid` and `kong`. Each is the service's own mark; CockroachDB Cloud carries the mark of Cockroach Labs, the company that makes it.

On 2026-11-26 two connectors were added for the Accounting ecosystem, at the owner's request.

- **Harvest** (`https://api.harvestapp.com/mcp`), for time entries, project budgets and rates, clients and draft invoices. The address is in Harvest's own help article "Harvest MCP". Harvest publishes an address where Catervas can introduce itself, and it accepted Catervas's introduction that day; its sign-in page opened, but nobody signed in, because no Harvest account was at hand. Simple Icons has no mark for Harvest and its brand terms could not be found, so its card shows its first letter. It is the one connector added without its logo since the logo rule, because the owner asked for it by name; `packages/web/test/logos.test.ts` lists it apart.
- **QuickBooks Online**, as a program on this machine. Intuit's official server (`intuit/quickbooks-online-mcp-server`, Apache-2.0) is not published on npm, so `npx` fetches it from GitHub at a fixed commit and builds it, which needs git. It was started that day and listed its tools. It needs four keys from an app the person registers on the Intuit Developer Portal: the app's client ID and secret, and a refresh token and the company's ID (realm ID), which Intuit's OAuth Playground gives. It runs against the person's real company, and its delete tools are switched off. It renews its sign-in itself and keeps the newest one in its own folder of the npx cache, so clearing that cache means fetching a new refresh token. The mark comes from Simple Icons version 16.38.1 (CC0), under the name `quickbooks`.

Xero's official hosted server (`https://api.xero.com/mcp/v1`) was looked at and left out for now: it reaches real companies only for a program registered with Xero on a paid developer plan, so Catervas would need its own Xero app. Gusto's server was left out too, because its address ends in the name of one AI company and it is not known to accept other programs.

### Every connector comes with its logo

The marks of Tavily and Close come from their own brand kits, not from Simple Icons. Tavily's terms say third parties "may refer to Tavily assets to identify Tavily products or services". Close's terms allow its brand assets to be used "to showcase the integration" of a product that connects with Close, which is what a connector is. Brevo, Buffer, Hootsuite and Meta Ads come from Simple Icons. incident.io's flame and Context7's symbol were made from their brand kits too, but their terms are less clear about naming a third party, so they are held until the owner decides whether to use them.

The other services in the library with no logo are listed below as waiting. Their brand terms either give no permission to show the mark, ask for written permission first, or could not be read. They are not added until a logo can be used.

From 2026-11-16 on, a connector is only added together with its service's logo, at the owner's request. The logos are single outlines copied from the Simple Icons collection (CC0); the 25 added that day, the 5 added on 2026-11-17 (DigitalOcean, Fly.io, Upstash, Algolia and Mapbox, each its own company's mark) and Strava's mark, added later that day, come from version 16.38.0. A connector that reaches a part of a company already listed carries that company's mark: the two new Cloudflare connectors carry Cloudflare's, and Grep by Vercel carries Vercel's. A service with no logo there is not added, and is listed below as waiting for a logo. `packages/web/test/logos.test.ts` fails if a connector without a logo is added, and lists the 41 connectors from before that day that still show their first letter.

### Work and documents

| Connector | How it signs in | Licence |
| --- | --- | --- |
| Notion | Browser sign-in | Hosted service |
| Linear | Browser sign-in | Hosted service |
| Atlassian | Browser sign-in | Hosted service |
| Trello | Browser sign-in | Hosted service |
| monday.com | Browser sign-in | Hosted service |
| ClickUp | Browser sign-in | Hosted service |
| Airtable | Browser sign-in | Hosted service |
| Harvest | Browser sign-in | Hosted service |
| Miro | Browser sign-in | Hosted service |
| Canva | Browser sign-in | Hosted service |
| Dropbox | Browser sign-in | Hosted service |
| GitBook | Browser sign-in | Hosted service |
| Granola | Browser sign-in | Hosted service |
| Shortcut | Browser sign-in | Hosted service |
| Todoist | Browser sign-in | Hosted service |
| Egnyte | Browser sign-in | Hosted service |
| Gamma | Browser sign-in | Hosted service |
| Lucid | Browser sign-in | Hosted service |
| Basecamp | Browser sign-in | Hosted service |
| Icons8 | Browser sign-in | Hosted service |
| Plane | Browser sign-in | Hosted service |
| Mermaid | Browser sign-in | Hosted service |
| Excalidraw | No sign-in | Hosted service |
| Slack | Slack sign-in with the person's own app with Slack | Answered by Catervas itself |

### Meetings and calendar

| Connector | How it signs in | Licence |
| --- | --- | --- |
| Fireflies | Browser sign-in | Hosted service |
| Otter | Browser sign-in | Hosted service |
| Calendly | Browser sign-in | Hosted service |
| Cal.com | Browser sign-in | Hosted service |

### Hosting and websites

| Connector | How it signs in | Licence |
| --- | --- | --- |
| Vercel | Browser sign-in | Hosted service |
| Netlify | Browser sign-in | Hosted service |
| Cloudflare | Browser sign-in | Hosted service |
| Railway | Browser sign-in | Hosted service |
| Webflow | Browser sign-in | Hosted service |
| Wix | Browser sign-in | Hosted service |
| Cloudflare Workers bindings | Browser sign-in | Hosted service |
| Cloudflare Workers builds | Browser sign-in | Hosted service |
| Cloudflare observability | Browser sign-in | Hosted service |
| Heroku | Browser sign-in | Hosted service |
| WordPress.com | Browser sign-in | Hosted service |
| Sanity | Browser sign-in | Hosted service |
| Cloudinary | Browser sign-in | Hosted service |
| Framer | Browser sign-in | Hosted service |
| Contentful | Browser sign-in | Hosted service |
| Cloudflare browser rendering | Browser sign-in | Hosted service |
| Cloudflare containers | Browser sign-in | Hosted service |
| DigitalOcean | Browser sign-in | Hosted service |
| Fly.io | Browser sign-in (beta) | Hosted service |
| Hostinger | Browser sign-in | Hosted service |

### Databases and sign-in

| Connector | How it signs in | Licence |
| --- | --- | --- |
| Supabase | Browser sign-in | Hosted service |
| Neon | Browser sign-in | Hosted service |
| PlanetScale | Browser sign-in | Hosted service |
| Prisma | Browser sign-in | Hosted service |
| Clerk | Browser sign-in | Hosted service |
| ClickHouse Cloud | Browser sign-in | Hosted service |
| MotherDuck | Browser sign-in | Hosted service |
| Upstash | Browser sign-in | Hosted service |
| Appwrite | Browser sign-in | Hosted service |
| CockroachDB Cloud | Browser sign-in (reading or writing chosen at sign-in) | Hosted service |
| Any SQL database (DBHub) | Program on this machine | MIT |
| MongoDB | Program on this machine | Apache-2.0 |

### Payments

| Connector | How it signs in | Licence |
| --- | --- | --- |
| Stripe | Browser sign-in | Hosted service |
| PayPal | Browser sign-in | Hosted service |
| Square | Browser sign-in | Hosted service |
| Plaid | Browser sign-in | Hosted service |
| Ramp | Browser sign-in | Hosted service |
| Mercury | Browser sign-in | Hosted service |
| QuickBooks Online | Program on this machine, with four keys from an Intuit app of your own | Apache-2.0 |
| Paddle | Browser sign-in | Hosted service |
| RevenueCat | Browser sign-in | Hosted service |

### Monitoring and analytics

| Connector | How it signs in | Licence |
| --- | --- | --- |
| Google Search Console | Google sign-in through Catervas's sign-in relay or the person's own app with Google | Answered by Catervas itself |
| Sentry | Browser sign-in | Hosted service |
| PostHog | Browser sign-in | Hosted service |
| Grafana | Browser sign-in | Hosted service |
| Honeycomb | Browser sign-in | Hosted service |
| Axiom | Browser sign-in | Hosted service |
| incident.io | Browser sign-in | Hosted service |
| Mixpanel | Browser sign-in | Hosted service |
| Amplitude | Browser sign-in | Hosted service |
| LaunchDarkly | Browser sign-in | Hosted service |
| Hex | Browser sign-in | Hosted service |
| New Relic | Browser sign-in (not on the free plan) | Hosted service |
| Instatus | Browser sign-in | Hosted service |
| Strava | Browser sign-in (read-only) | Hosted service |

### Code and builds

| Connector | How it signs in | Licence |
| --- | --- | --- |
| GitLab | Browser sign-in | Hosted service |
| Buildkite | Browser sign-in | Hosted service |
| CircleCI | Browser sign-in | Hosted service |
| Postman | Browser sign-in | Hosted service |
| Semgrep | Browser sign-in | Hosted service |
| Jam | Browser sign-in | Hosted service |
| shadcn/ui | Program on this machine | MIT |
| Pulumi | Browser sign-in | Hosted service |
| Retool | Browser sign-in | Hosted service |
| Expo | Browser sign-in (some actions cost money) | Hosted service |
| Kong Konnect | Browser sign-in (United States region) | Hosted service |

### Customers and email

| Connector | How it signs in | Licence |
| --- | --- | --- |
| Intercom | Browser sign-in | Hosted service |
| Attio | Browser sign-in | Hosted service |
| Close | Browser sign-in | Hosted service |
| Resend | Browser sign-in | Hosted service |
| ZoomInfo | Browser sign-in | Hosted service |
| Gong | Browser sign-in | Hosted service |
| Klaviyo | Browser sign-in | Hosted service |
| Customer.io | Browser sign-in | Hosted service |
| Brevo | Browser sign-in | Hosted service |
| Buffer | Browser sign-in | Hosted service |
| Hootsuite | Browser sign-in (its Perch server, for planning and publishing posts) | Hosted service |
| Meta Ads | Browser sign-in (beta; new campaigns start paused) | Hosted service |
| Help Scout | Browser sign-in (paid plan) | Hosted service |
| Semrush | Browser sign-in (paid plan) | Hosted service |
| Bitly | Browser sign-in | Hosted service |

### Automation

| Connector | How it signs in | Licence |
| --- | --- | --- |
| Zapier | Browser sign-in | Hosted service |
| Pipedream | Browser sign-in | Hosted service |
| Make | Browser sign-in | Hosted service |
| Apify | Browser sign-in | Hosted service |

### Search and reference

| Connector | How it signs in | Licence |
| --- | --- | --- |
| Context7 | No sign-in | Hosted service |
| DeepWiki | No sign-in | Hosted service |
| Microsoft Learn | No sign-in | Hosted service |
| AWS Knowledge | No sign-in | Hosted service |
| Cloudflare documentation | No sign-in | Hosted service |
| Exa | No sign-in | Hosted service |
| Tavily | Browser sign-in | Hosted service |
| Brave Search | Program on this machine | MIT |
| Firecrawl | Program on this machine | MIT |
| Perplexity | Program on this machine | MIT |
| Fetch a web page | Program on this machine | MIT |
| Grep by Vercel | No sign-in | Hosted service |
| Wolfram | No sign-in | Hosted service |
| Claude documentation | No sign-in | Hosted service |
| LangChain documentation | No sign-in | Hosted service |
| Svelte documentation | No sign-in | Hosted service |
| Astro documentation | No sign-in | Hosted service |
| Algolia | Browser sign-in | Hosted service |
| Mapbox | Browser sign-in | Hosted service |

### AI and machine learning

| Connector | How it signs in | Licence |
| --- | --- | --- |
| Hugging Face | Browser sign-in | Hosted service |
| Replicate | Browser sign-in | Hosted service |
| Braintrust | Browser sign-in | Hosted service |
| ElevenLabs | Browser sign-in | Hosted service |

### Browser and local tools

| Connector | How it signs in | Licence |
| --- | --- | --- |
| Playwright (a browser) | Program on this machine | Apache-2.0 |
| Chrome DevTools | Program on this machine | Apache-2.0 |
| Memory | Program on this machine | MIT and Apache-2.0 |
| Sequential thinking | Program on this machine | MIT and Apache-2.0 |
| Git | Program on this machine | MIT |
| Time | Program on this machine | MIT |
| MarkItDown | Program on this machine | MIT |

### Looked at and left out

| Service | Why it is not offered ready-made |
| --- | --- |
| GitHub, Asana, Box, HubSpot, PagerDuty, Render, Shopify, Front, Discord, Zoom | They offer a browser sign-in but do not let a program introduce itself; an app has to be registered with them by hand first. Catervas has no way to do that yet. GitHub has its own section in Catervas. Slack was in this row until 2026-11-25; it is now Catervas's own connector (see the Slack row below). |
| MongoDB (hosted), Zendesk, Shopify (official server) | They accept only a newer way for a program to identify itself: a published description of the program, called a client ID metadata document. Catervas signs in that way since 2026-11-25, using its description at `https://catervas.com/oauth/client.json`, but none of them is listed yet. Tried on 2026-11-25 with a description on a temporary test address: Shopify's `https://setup.shopify.com/mcp` refused it as an unapproved program, while accepting Claude's, so Shopify must approve Catervas first. MongoDB's `https://mcp.mongodb.com/mcp` accepted it and went on to its sign-in page, but no sign-in was completed. Zendesk's works only through each company's own Zendesk address. MongoDB is offered as a program on this machine. |
| ElevenLabs' program `elevenlabs-mcp` (2026-12-22) | ElevenLabs archived it in August 2026 and names its hosted server, `https://api.elevenlabs.io/v1/mcp`, in its place. The library offers the hosted server since 2026-12-22. It takes Catervas's published description and needs no key. An agent that already uses the program with a key keeps it. A shelf that still holds the program gives the hosted server from then on (`shelfConnector` in `packages/daemon/src/catalog.ts`). |
| Figma | It publishes sign-in details, but is known to accept only apps it has approved. Left out until that can be tried. |
| Hugging Face, Convex | They answer with no sign-in at all, so a "Connect" button would have nothing to do. |
| Salesforce, Datadog | Their addresses are marked as trial versions in the address itself and are likely to change. |
| Asana (older address), and other addresses ending in `/sse` | They use an older way of talking that the newer addresses replace. |
| Twilio, Stack Overflow, dbt, Snyk, Brave, Perplexity, Turso, Metabase | No usable sign-in details were published at the address tried, or the address did not answer. Brave and Perplexity are offered as programs on this machine. |
| The older reference servers for Postgres, SQLite, Slack, Puppeteer and Google Maps | Their publisher has stopped maintaining them. DBHub and Playwright are offered in their place. |
| Slack (2026-11-25) | Slack lets no program introduce itself, so an app has to be registered with Slack. Since 2026-11-27 (owner) the Catervas people install carries no app of its own: Catervas signs people in through Catervas's sign-in relay (`sign-in-relay.ts`), or with an app of the person's own made from the manifest the dashboard shows (with `pkce_enabled`), whose Client ID they paste (`packages/daemon/src/own-apps.ts`; `CATERVAS_SLACK_CLIENT_ID` as a setting wins). It signs in with the one-time code check (PKCE) and no secret, as Slack allows for an app on a person's own computer, asks only for the person's own permissions (`user_scope`: `channels:read groups:read im:read mpim:read channels:history groups:history im:history mpim:history search:read users:read`), comes back to `http://localhost:<port>/api/oauth/callback` as Slack's page for such apps names, and keeps each new renewal key Slack gives. Catervas answers six reading tools itself (`packages/daemon/src/slack-messages.ts`): list conversations, read messages, read a thread, search messages, list people, read a person. The sign-in is only ever sent to `https://slack.com/api`. Slack lets apps not listed in its directory read about one page of at most 15 messages a minute (Slack's changelog of 2025-05-29), so reading asks for 15 and the agent is told to search first. The first Connect shows the steps for the app. Posting waits for the levels of access to connectors. No mark: Simple Icons 16.38.1 has none for Slack, so its card shows its initial. This is separate from the Slack chat bridge, where each agent has a Slack app of the person's own. |
| Outlook Calendar (2026-11-25) | Microsoft's own mail and calendar connectors (Work IQ) serve only companies on Microsoft 365 whose administrator allows them, and the community ones need an app each person registers. So Catervas answers the same four reading tools as for Google Calendar itself (`packages/daemon/src/outlook-calendar.ts`), through Microsoft Graph with `Calendars.Read` and `offline_access`. Work and personal accounts both sign in, through the "common" sign-in address. Other people's busy times come from Graph's getSchedule, which Microsoft offers only to work or school accounts; the account's own busy times are worked out from its events, so they work for personal accounts too. Catervas's own app with Microsoft was registered on 2026-11-26 and its ID was built in, until 2026-11-27, when the owner decided that the Catervas people install carries no client ID: Catervas signs people in through Catervas's sign-in relay at auth.catervas.com (`sign-in-relay.ts`; the relay itself is `auth-relay/` in the operations repository), or with an app of the person's own (`own-apps.ts`), whose return address is given to Microsoft under the name localhost, which Microsoft accepts for a desktop app on any port. **Moved to the workspace's Calendar on 2026-11-26.** A calendar is the whole workspace's, not one agent's: the owner asked to sign in to Outlook on the Calendar screen, not on an agent's Connectors tab. So the workspace signs in once there (`packages/daemon/src/calendar-sources.ts`, with `User.Read` as well, to show the account), its events show beside Catervas's own, and every agent of the workspace reads them with `list_calendar_events`. It is no longer in the library; an agent that added it before keeps it, because its connector is on the shelf and still answered, and it still asks only for `Calendars.Read`. **Writing from the Calendar on 2026-11-26** (owner's decision): the workspace's sign-in asks for `Calendars.ReadWrite` instead of `Calendars.Read`, the person and the agents add, move, change and delete events in shown calendars Graph marks `canEdit`, and an agent's change, move, deletion or invitation waits for the person's yes on Waiting on you (`calendar-writes.ts`). A workspace signed in with `Calendars.Read` before then is asked on the Calendars panel to sign in again; the permissions granted are read from the token answer's `scope`. **The Calendar place left Catervas for its launch on 2026-11-29** (owner), with the Email place; the Calendar is coming soon, and its code is kept on the branch `parked/email-and-calendar`. **The rest of the Calendar place left for good on 2026-12-13** (owner): its tables, its writes and their permissions went; the connector still only reads. The Email place came back on 2026-12-05, with one Outlook mailbox owned by each workspace and connected by an Owner (`email-sources.ts`, with `Mail.ReadWrite` and `Mail.Send`). An agent that added this connector before still keeps it. |
| Google Calendar (2026-11-25) | Google runs no Calendar connector that Catervas may pass requests to (its Workspace preview may not serve customers), so Catervas answers four reading tools itself (`packages/daemon/src/google-calendar.ts`): list calendars, list events, read an event, find busy times. It asks Google only for `calendar.readonly`. Since 2026-11-27 Catervas signs people in through Catervas's sign-in relay (`sign-in-relay.ts`), or with a Desktop app of the person's own in Google's personal mode, with its Client ID and Client secret (`own-apps.ts`), because Google asks for the secret at the exchange. Creating, moving and answering events wait for the levels of access to connectors. No mark yet: Simple Icons' Google Calendar mark was not checked. **Moved to the workspace's Calendar on 2026-11-26**, as Outlook Calendar was: it is signed in to once for the whole workspace on its Calendar screen,  and is no longer in the library. The workspace's sign-in asks for `calendar.events` beside `calendar.readonly` since the same day, and writes to calendars whose `accessRole` is `owner` or `writer`, as for Outlook. **The Calendar place left Catervas for its launch on 2026-11-29** (owner), with the Email place; the Calendar is coming soon, and its code is kept on the branch `parked/email-and-calendar`. **The rest of the Calendar place left for good on 2026-12-13** (owner): its tables, its writes and their permissions went; the connector still only reads. The Email place came back on 2026-12-05, with one Outlook mailbox owned by each workspace and connected by an Owner (`email-sources.ts`, with `Mail.ReadWrite` and `Mail.Send`). An agent that added this connector before still keeps it. |
| Cal.com's other tools (2026-11-23) | Cal.com's connector has about 87 tools. Its address ends in `?toolsets=bookings,availability,event-types`, which Cal.com's own documentation (cal.com/docs/mcp-server) gives as the way to offer only some groups, so an agent sees only free times, bookings and the kinds of meeting it can book. Teams, organisations, routing forms and contacts are left out. |
| Hugging Face (until 2026-11-16) | Left out on 2026-11-11 because its address answered with no sign-in at all. Its own documentation now gives an address ending in `?login`, which signs in through the browser, and it was added on 2026-11-16. |
| context.dev (2026-11-27: the connector check passed, but who publishes it could not be confirmed and it has no logo), Ahrefs (sign-in checked, waiting for a logo), beehiiv (sign-in checked; its official server is at `https://mcp.beehiiv.com/mcp`, waiting for a logo), Sprout Social and Typefully (no official server could be confirmed), Google Ads (its official server is read-only and Google needs an app registered first) | Not added yet. Ahrefs and beehiiv sign in through the browser but have no logo that may be used. |
| monday.com, Canva, Granola, Gamma, Fireflies, Otter, Heroku, MotherDuck, Plaid, Ramp, Mercury, Honeycomb, Axiom, Amplitude, LaunchDarkly, Hex, Semgrep, Jam, Attio, ZoomInfo, Gong, Klaviyo, Customer.io, Pipedream, Apify, DeepWiki, Microsoft Learn, AWS Knowledge, Exa, Firecrawl, DBHub, Playwright (waiting for a logo) | Each company's terms were read. Their brand kits either forbid showing the mark, ask for written permission first, or could not be reached. Canva's developer guidelines, for one, allow an app to say it works with Canva, but limit the logo to uses directly related to the app. |
| AssemblyAI, HeyGen, fal, Tally, tl;dv, Read.ai, Productboard, Port, RudderStack, Stytch, Cortex, ThoughtSpot, InstantDB, Globalping, Parallel, Circleback | They sign in through the browser and Catervas could introduce itself, but Simple Icons has no logo for them, so they wait for a logo. |
| Fathom (2026-11-16) | It signs in through the browser, but the "Fathom" logo in Simple Icons belongs to a different company with the same name, and a logo is never borrowed. It waits for a logo of its own. |
| Neo4j, Mural (2026-11-16) | Neo4j gives every database its own address, so there is no single one to list. Mural's own page offers no address yet. |
| Cloudflare Radar, AI Gateway, AutoRAG and GraphQL (2026-11-16) | Cloudflare lists them as retired and points to its general connector, which is already in the library. |
| Socket (2026-11-16) | Its documentation says it signs in through the browser, but its address answered without asking for a sign-in. Left out until it is clear which is meant. |
| Asana's current address, DocuSign, Dovetail, Bitrise (2026-11-16) | They publish no address for a program to introduce itself. |
| Wise (2026-11-16) | It accepts only the newer way for a program to identify itself, which Catervas does not support yet. |
| Polar, InVideo, Dub (2026-11-16) | No usable sign-in details were published at the address tried. |
| Jotform, Vapi, Whimsical, Krisp (2026-11-23) | They sign in through the browser and Catervas could introduce itself, but Simple Icons has no logo for them, so they wait for a logo. |
| Google's BigQuery and Kubernetes connectors, Mercado Pago, Mercado Libre, CoinMarketCap, Morningstar, Turkish Airlines (2026-11-16) | Google's need an app registered with Google first. The others are for one region or one narrow field, and were passed over in favour of services useful to more people. |
| Zyte, Qase, Porkbun (2026-11-17) | They sign in through the browser, Catervas could introduce itself and each has a logo, but they serve a narrow field (web scraping, test management, domain names). Left for a later day. |
| Vimeo (2026-11-17) | Its address signs in through the browser, but only pages by others describe it, as a public beta. Left out until Vimeo's own documentation gives the address. |
| Smartsheet, Xero (2026-11-17) | They publish no address for a program to introduce itself. |
| Pipedrive, Zoho, Docker, Typeform, Coda, Auth0, Loom, Postmark, Pinecone (2026-11-17) | No usable sign-in details were published at the address tried, or the address did not answer. |
| Figma, Socket (2026-11-17) | Looked at again. Figma still accepts only apps it has approved, and Socket still answers without asking for a sign-in although its documentation says it signs in. |
| Vanta, Mux, WorkOS (2026-11-17) | Each signs in through the browser and publishes its address in its own documentation, but Simple Icons has no mark for any of them, and no other logo could be used. Vanta's terms give no permission to show its logo, Mux's terms require written permission first, and WorkOS's brand rules forbid redrawing its mark, which the 24-by-24 outline would need. Waiting for a logo. |
| Browserbase (2026-11-17) | It answers without a sign-in, but its own setup puts an API key into the address, which Catervas does not take. |
| Sonar (2026-11-17) | Its address accepts only client metadata documents, which Catervas does not support yet. |
| Lokalise, Browserless (2026-11-18) | Each signs in through the browser, and each address is named in the company's own documentation. But Simple Icons has no mark for either, and no brand kit could be reached. Waiting for a logo. |
| Linkup (2026-11-18) | Its address answers as an ordinary web page rather than as a connector, and its documentation asks for a key to be put in the address. |
| Snowflake, Mintlify, QuickBooks Online, Okta (2026-11-18) | Each publishes its remote address per account or per website, or only in third-party listings, so no single address could be confirmed from the company's own documentation. |
| Sourcegraph (2026-11-20) | Its address is in Sourcegraph's changelog, and the checker says it signs in through the browser. Simple Icons has no mark for it, and no brand page with usable logo rules could be found, so it waits for a logo. |
| OpenAI developer documentation, `https://developers.openai.com/mcp` (2026-11-20) | It answers without a sign-in, but Simple Icons has no mark for OpenAI, and OpenAI's brand rules allow its logo only as provided and unchanged, which cannot be drawn as the one-colour outline the dashboard uses. It waits for a logo. |
| HashiCorp Terraform, Bright Data, Alpaca (2026-11-20) | Terraform's address needs an API token in the header, and the checker says NO. Bright Data's address takes an API token inside the address, which Catervas does not take. Alpaca's trading address is not in its own docs; its Broker address is for brokers. |
| Apollo, LogRocket, Braze, Ashby, Lovable (2026-11-19) | Each signs in through the browser and its address was checked, but Simple Icons has no mark for any of them. Apollo's mark in Simple Icons belongs to Apollo GraphQL, a different company, so it is not used. Waiting for a logo. |
| Wrike, Webex, Chargebee, StatusPage, Redis, Airbyte, Tableau, Replit (2026-11-19) | Wrike, Webex, Chargebee, Redis, StatusPage and Airbyte publish no browser sign-in that Catervas can use. Tableau accepts only client metadata documents, which Catervas does not support yet. Replit's address answers as an ordinary web page. |
| SendGrid, Brex, Clay, FullStory, Checkly, Val Town, Deno, Koyeb, Gusto, Hotjar, Fivetran (2026-11-19) | Their addresses did not answer the check. |
| Smithery, Harness, PandaDoc, Readwise, Gorgias (2026-11-21) | They pass the checker, but Simple Icons has no mark for them and their brand kits were not checked yet. Smithery's and Gorgias's addresses are not named in the company's own documentation. Waiting for a logo. |
| Linktree, Squarespace (2026-11-22) | Each passed the check, is in its own documentation and has a logo. Linktree signs in through the browser; Squarespace needs no sign-in, and its store tools work only in Claude and ChatGPT. Left for a later day to keep the day's list at ten. (GoDaddy was looked at the same day, but had already been added on 2026-11-21.) |
| Indeed, SurveyMonkey, Kaggle, ONLYOFFICE, Picsart (2026-11-22) | Each address passed the check, but it could not be read from the company's own page. Indeed's documentation says its server is only for Claude's own connector. |
| Razorpay, Ticket Tailor, Vultr, OpenRouter, Kit, PubMed (2026-11-22) | Each passed the check. Razorpay is for India only, and the PubMed address is run by Anthropic, not by the library that publishes PubMed. The others serve a narrow field and were passed over this time. |
| Readwise, Aiven, MailerLite, Mollie, Consensus, Hunter, Raindrop, Krisp, Rootly, Supermetrics, Pendo, Statsig, Plain, Pylon, Fellow, Guru, Harness, Workable, Airwallex, Teamwork, Gorgias, Jina, Chroma, Langfuse (2026-11-22) | Each passed the check, but Simple Icons has no mark for any of them. Waiting for a logo. |
| The documentation connectors of Nuxt, Nuxt UI, Bun and Prefect (2026-11-22) | Each needs no sign-in and has a logo, but each is about one tool. They can be added later as a group. |
| Netdata, Weights & Biases, Kagi, Rippling, Tinybird, Zillow, Elastic, Unsplash, Eventbrite, Kayak (2026-11-22) | Netdata, Weights & Biases, Kagi, Rippling and Tinybird publish no sign-in details. Zillow publishes no address for a program to introduce itself. Elastic and Unsplash accept only client metadata documents, which Catervas does not support yet. Eventbrite and Kayak answer as ordinary web pages. |
| JFrog, Gitpod, Lemon Squeezy, E2B, Northflank (2026-11-22) | Their addresses did not answer the check. |

## Skills: 296 in thirteen groups

On 2026-12-03 nine skills about security testing were taken out: security-review, security-best-practices, gha-security-review, security-model, security-threat-model, security-audit, security-and-hardening, skill-scanner and mcp-security-audit. Their guides quoted attack commands as examples, and npm's malware check flagged the package that held them. The notes below still tell how they first came in. A few other skills still name them, and an agent that follows such a line will not find the skill.

The first 82 skills were chosen on 2026-11-11 from the most installed collections on the public leaderboard at skills.sh and the most starred collections on GitHub. On 2026-11-15 the leaderboard was read again and 120 more were added: more from the same eleven collections, and skills from four new ones. Collections that only make sense with one company's product were mostly passed over in favour of skills that are useful whatever tools an agent has. Two headings were added for the new skills, "AI and machine learning" and "Science and research".

The four new collections are Emil Kowalski's skills on interface polish and animation, which are among the most installed on the leaderboard; Seth Hobson's large collection (wshobson/agents), from which twelve general skills were taken, such as handling errors, writing a postmortem after an incident and testing what an AI model answers; Hugging Face's own skills for finding, running and sharing AI models; and K-Dense's scientific skills, from which nine general research skills were taken, such as a literature review and peer review. The other 168 skills in K-Dense's collection are mostly about one scientific program or database each, and several carry licences other than MIT, such as GPL or a non-commercial licence, so they were left out.

The existing collections were copied again from the same versions as before, so the 82 skills already in the library did not change. The four new collections were copied from their newest version on 2026-11-15.

On 2026-11-16 the daily search added 31 more: 30 from four new collections and one written for Catervas. The leaderboard at skills.sh was read again, but nearly everything near its top was already in the library, already left out, or about one company's product. So the search turned to the most starred skill collections on GitHub. The four new collections are Cloudflare's security audit skill, a long, careful method for finding security faults in code; Paweł Huryn's product management skills (phuryn/pm-skills), from which fourteen were taken, such as a pre-mortem, user stories and a north-star metric; GitHub's community collection (github/awesome-copilot), from which fourteen general skills were taken, such as meeting minutes, SQL review, a fact checker and an audit of connector settings; and the playground skill from Anthropic's own plugin directory (anthropics/claude-plugins-official). The existing collections were again copied from the same versions as before, so the 202 skills already in the library did not change.

| Collection | Licence | Skills taken |
| --- | --- | --- |
| anthropics/knowledge-work-plugins | Apache-2.0 | 65 |
| addyosmani/agent-skills | MIT | 20 |
| mattpocock/skills | MIT | 16 |
| coreyhaines31/marketingskills | MIT | 14 |
| obra/superpowers | MIT | 13 |
| wshobson/agents | MIT | 12 |
| anthropics/skills | Apache-2.0 | 11 |
| getsentry/skills | Apache-2.0 | 7 |
| K-Dense-AI/claude-scientific-skills | MIT | 9 |
| openai/skills | Apache-2.0 (each skill carries its own licence file) | 6 |
| emilkowalski/skills | MIT | 6 |
| huggingface/skills | Apache-2.0 | 6 |
| vercel-labs/agent-skills | MIT | 4 |
| kepano/obsidian-skills | MIT | 4 |
| supabase/agent-skills | MIT | 2 |
| phuryn/pm-skills | MIT | 14 |
| github/awesome-copilot | MIT | 13 |
| anthropics/claude-plugins-official | Apache-2.0 (each plugin carries its own licence file) | 1 |
| Orchestra-Research/AI-Research-SKILLs | MIT | 1 |
| JimLiu/baoyu-skills | MIT | 2 |
| mcollina/skills | MIT | 2 |
| jakubkrehel/make-interfaces-feel-better | MIT | 1 |
| currents-dev/playwright-best-practices-skill | MIT | 1 |
| twostraws/SwiftUI-Agent-Skill | MIT | 1 |
| DietrichGebert/ponytail | MIT | 1 |
| Written for Catervas | Apache-2.0 | 1 |
| addyosmani/web-quality-skills | MIT | 2 |
| jakubkrehel/skills | MIT | 3 |
| phuryn/product-engineering | MIT | 3 |

Two notes on licences. The Vercel collection has no licence file; its README says MIT, and only the two skills that also name MIT in their own heading were taken. The four document skills from Anthropic (pdf, docx, pptx, xlsx) were once published under terms that did not allow copying; the version taken here carries an Apache-2.0 licence file in each folder, and its README says the same.

Some of these skills were written with one harness in mind and mention its tools by name, and some refer to other skills from the same collection. They were not rewritten. None of them has been tried with a real agent through Catervas; what the tests show is that each one has its instructions and licence, and that one of them goes from the list to the shelf and on to an agent with its licence file.

On 2026-11-17 the daily search added 5 more skills from four new collections. The leaderboard at skills.sh and the most starred collections on GitHub were read again. The new ones are an interface polish skill by Jakub Krehel, which is on the leaderboard; two skills by Matteo Collina, who helps maintain Node.js, one on writing Node.js programs and one on TypeScript types; a skill on writing reliable Playwright browser tests, published by Currents; and ponytail, a much-starred skill that has the agent make the smallest change that fully solves the task and end its reply by saying what it skipped or did not check. The 233 skills already in the library were copied from the same versions as before and did not change.

Notes on the skills added on 2026-11-17. Each was run through the security scanner and then read in full, every file. The node skill holds a test file, `rules/assets/graceful-server.test.ts`, which the scanner flagged because a test runner could run it. It only starts a server on the same machine and checks its replies, and Catervas's own tests do not pick it up. The node skill suggests three well-known tools for measuring speed and finding stuck programs (`@platformatic/flame`, `autocannon` and `why-is-node-running`), run with `npx` or installed when wanted. The Playwright skill's examples load a measuring script from a public package site into the page under test, send test reports to an address the user sets, use build-pipeline add-ons tagged as the newest version, and contain one encoded string, which is a blank picture used as a test file. All of these are examples of test code, not instructions to the agent. Currents' own paid product is named only as the skill's author and is never suggested. Nothing in the five asks for keys, sends data elsewhere, reads private files, hides text or tells the agent to ignore the person. The ponytail skill was checked against Catervas's way of writing, because a similar skill (caveman) was left out for clipping sentences. Its only rule about replies is to end with a line or two on what was skipped and any risk, which fits.

Notes on the skills added on 2026-11-16. Every one was run through a security scanner and then read in full, every file, by a reviewer looking for code that downloads and runs other code, requests for keys, data sent elsewhere, reading private files, changes to settings, hidden text and instructions to ignore the person. Nothing of that kind was found in the 31 taken. A few points are worth knowing. Three of the product management skills (pre-mortem, stakeholder-map and prioritization-frameworks) each mention one of two sister skills, live-qa and live-polls, which make the author's own polling product the default; those two sister skills were not taken, so the mentions lead nowhere. Most of that collection's skills end with links to the author's newsletter as further reading. The doublecheck skill checks facts with web searches, which sends short pieces of the work to a search engine. The security-audit skill writes its reports to a folder in the home folder unless told otherwise, and can start many helper agents in its full mode. The two SQL skills contain a placeholder that one editor fills in with the selected code; elsewhere the skill looks at the whole project instead.

Two notes on the skills added on 2026-11-15. Several of K-Dense's research skills (literature-review, scientific-critical-thinking and research-grants) can draw figures through OpenRouter, a paid service that resells access to AI models, and ask for a key to it only when figures are wanted; the rest of each skill works without one. The hf-cli skill tells the agent to install Hugging Face's command-line tool with an install script from Hugging Face's own website. Before copying, every new skill was searched for instructions to download and run code, to ask for keys, or to send data elsewhere, and these two were the only ones found. The words "ignore previous instructions" also appear in three of them, each time as an example of an attack the agent is taught to resist.

### Development

| Skill | Licence | Copied from |
| --- | --- | --- |
| test-driven-development | MIT | obra/superpowers |
| systematic-debugging | MIT | obra/superpowers |
| verification-before-completion | MIT | obra/superpowers |
| diagnosing-bugs | MIT | mattpocock/skills |
| improve-codebase-architecture | MIT | mattpocock/skills |
| prototype | MIT | mattpocock/skills |
| code-simplification | MIT | addyosmani/agent-skills |
| api-and-interface-design | MIT | addyosmani/agent-skills |
| performance-optimization | MIT | addyosmani/agent-skills |
| documentation-and-adrs | MIT | addyosmani/agent-skills |
| system-design | Apache-2.0 | anthropics/knowledge-work-plugins |
| frontend-ui-engineering | MIT | addyosmani/agent-skills |
| vercel-react-best-practices | MIT | vercel-labs/agent-skills |
| vercel-composition-patterns | MIT | vercel-labs/agent-skills |
| webapp-testing | Apache-2.0 | anthropics/skills |
| domain-modeling | MIT | mattpocock/skills |
| incremental-implementation | MIT | addyosmani/agent-skills |
| source-driven-development | MIT | addyosmani/agent-skills |
| deprecation-and-migration | MIT | addyosmani/agent-skills |
| observability-and-instrumentation | MIT | addyosmani/agent-skills |
| browser-testing-with-devtools | MIT | addyosmani/agent-skills |
| playwright | Apache-2.0 | openai/skills |
| cli-creator | Apache-2.0 | openai/skills |
| vercel-react-native-skills | MIT | vercel-labs/agent-skills |
| testing-strategy | Apache-2.0 | anthropics/knowledge-work-plugins |
| tech-debt | Apache-2.0 | anthropics/knowledge-work-plugins |
| error-handling-patterns | MIT | wshobson/agents |
| bash-defensive-patterns | MIT | wshobson/agents |
| test-scenarios | MIT | phuryn/pm-skills |
| cloud-design-patterns | MIT | github/awesome-copilot |
| bug-reproduction-brief | MIT | github/awesome-copilot |
| test-gap-audit | MIT | github/awesome-copilot |
| multi-stage-dockerfile | MIT | github/awesome-copilot |
| ponytail | MIT | DietrichGebert/ponytail |
| node | MIT | mcollina/skills |
| typescript-magician | MIT | mcollina/skills |
| playwright-best-practices | MIT | currents-dev/playwright-best-practices-skill |
| swiftui-pro | MIT | twostraws/SwiftUI-Agent-Skill |
| core-web-vitals | MIT | addyosmani/web-quality-skills |
| web-quality-audit | MIT | addyosmani/web-quality-skills |
| nestjs | MIT | nestjs/agent-skills |
| nestjs-feature | MIT | nestjs/agent-skills |
| nestjs-auth | MIT | nestjs/agent-skills |
| nestjs-data | MIT | nestjs/agent-skills |
| nestjs-testing | MIT | nestjs/agent-skills |
| nestjs-production | MIT | nestjs/agent-skills |

### Code review, git and security

| Skill | Licence | Copied from |
| --- | --- | --- |
| requesting-code-review | MIT | obra/superpowers |
| receiving-code-review | MIT | obra/superpowers |
| using-git-worktrees | MIT | obra/superpowers |
| finishing-a-development-branch | MIT | obra/superpowers |
| code-review-and-quality | MIT | addyosmani/agent-skills |
| git-workflow-and-versioning | MIT | addyosmani/agent-skills |
| ci-cd-and-automation | MIT | addyosmani/agent-skills |
| commit | Apache-2.0 | getsentry/skills |
| find-bugs | Apache-2.0 | getsentry/skills |
| gh-fix-ci | Apache-2.0 | openai/skills |
| gh-address-comments | Apache-2.0 | openai/skills |
| triage | MIT | mattpocock/skills |
| git-guardrails-claude-code | MIT | mattpocock/skills |
| shipping-and-launch | MIT | addyosmani/agent-skills |
| iterate-pr | Apache-2.0 | getsentry/skills |
| pr-writer | Apache-2.0 | getsentry/skills |
| deploy-checklist | Apache-2.0 | anthropics/knowledge-work-plugins |

### Planning and working with agents

| Skill | Licence | Copied from |
| --- | --- | --- |
| writing-plans | MIT | obra/superpowers |
| executing-plans | MIT | obra/superpowers |
| spec-driven-development | MIT | addyosmani/agent-skills |
| planning-and-task-breakdown | MIT | addyosmani/agent-skills |
| dispatching-parallel-agents | MIT | obra/superpowers |
| handoff | MIT | mattpocock/skills |
| subagent-driven-development | MIT | obra/superpowers |
| to-tickets | MIT | mattpocock/skills |
| wayfinder | MIT | mattpocock/skills |
| retro | MIT | mattpocock/skills |
| context-engineering | MIT | addyosmani/agent-skills |
| doubt-driven-development | MIT | addyosmani/agent-skills |
| define-goal | Apache-2.0 | openai/skills |
| standup | Apache-2.0 | anthropics/knowledge-work-plugins |
| doublecheck | MIT | github/awesome-copilot |
| plan-in-files | MIT | Written for Catervas |
| cook | MIT | Leonxlnx/cook |
| claude-ready | MIT | shifulegend/claude-ready |
| instruction-audit | MIT | Written for Catervas |

### Design

| Skill | Licence | Copied from |
| --- | --- | --- |
| frontend-design | Apache-2.0 | anthropics/skills |
| unslop-ui | MIT | felipebasurto/unslop-ui |
| best-practise-website | MIT | Baraa-said/best-practise-website |
| design-critique | Apache-2.0 | anthropics/knowledge-work-plugins |
| baoyu-compress-image | MIT | JimLiu/baoyu-skills |
| accessibility-review | Apache-2.0 | anthropics/knowledge-work-plugins |
| ux-copy | Apache-2.0 | anthropics/knowledge-work-plugins |
| algorithmic-art | Apache-2.0 | anthropics/skills |
| vercel-react-view-transitions | MIT | vercel-labs/agent-skills |
| theme-factory | Apache-2.0 | anthropics/skills |
| design-system | Apache-2.0 | anthropics/knowledge-work-plugins |
| design-handoff | Apache-2.0 | anthropics/knowledge-work-plugins |
| user-research | Apache-2.0 | anthropics/knowledge-work-plugins |
| emil-design-eng | MIT | emilkowalski/skills |
| review-animations | MIT | emilkowalski/skills |
| animation-vocabulary | MIT | emilkowalski/skills |
| apple-design | MIT | emilkowalski/skills |
| break-ui | MIT | emilkowalski/skills |
| mobile-native | MIT | emilkowalski/skills |
| excalidraw-diagram-generator | MIT | github/awesome-copilot |
| playground | Apache-2.0 | anthropics/claude-plugins-official |
| make-interfaces-feel-better | MIT | jakubkrehel/make-interfaces-feel-better |
| better-typography | MIT | jakubkrehel/skills |
| better-colors | MIT | jakubkrehel/skills |
| better-layout | MIT | jakubkrehel/skills |
| cinematic-film | MIT | Moh4696/cinematic-skill |
| gridlines | MIT | pritamux/gridlines |

### Product management

| Skill | Licence | Copied from |
| --- | --- | --- |
| brainstorming | MIT | obra/superpowers |
| grill-me | MIT | mattpocock/skills |
| write-spec | Apache-2.0 | anthropics/knowledge-work-plugins |
| to-spec | MIT | mattpocock/skills |
| stakeholder-update | Apache-2.0 | anthropics/knowledge-work-plugins |
| competitive-brief | Apache-2.0 | anthropics/knowledge-work-plugins |
| synthesize-research | Apache-2.0 | anthropics/knowledge-work-plugins |
| research | MIT | mattpocock/skills |
| to-questionnaire | MIT | mattpocock/skills |
| idea-refine | MIT | addyosmani/agent-skills |
| interview-me | MIT | addyosmani/agent-skills |
| product-brainstorming | Apache-2.0 | anthropics/knowledge-work-plugins |
| roadmap-update | Apache-2.0 | anthropics/knowledge-work-plugins |
| sprint-planning | Apache-2.0 | anthropics/knowledge-work-plugins |
| metrics-review | Apache-2.0 | anthropics/knowledge-work-plugins |
| market-sizing-analysis | MIT | wshobson/agents |
| pre-mortem | MIT | phuryn/pm-skills |
| strategy-red-team | MIT | phuryn/pm-skills |
| user-stories | MIT | phuryn/pm-skills |
| job-stories | MIT | phuryn/pm-skills |
| stakeholder-map | MIT | phuryn/pm-skills |
| outcome-roadmap | MIT | phuryn/pm-skills |
| prioritization-frameworks | MIT | phuryn/pm-skills |
| brainstorm-okrs | MIT | phuryn/pm-skills |
| release-notes | MIT | phuryn/pm-skills |
| north-star-metric | MIT | phuryn/pm-skills |
| customer-journey-map | MIT | phuryn/pm-skills |
| user-personas | MIT | phuryn/pm-skills |
| value-proposition | MIT | phuryn/product-engineering |
| competitor-analysis | MIT | phuryn/product-engineering |
| beachhead-segment | MIT | phuryn/product-engineering |
| user-interview-guide | Apache-2.0 | uxpilot-ai/user-interview-skill |

### Data and analysis

| Skill | Licence | Copied from |
| --- | --- | --- |
| supabase-postgres-best-practices | MIT | supabase/agent-skills |
| sql-queries | Apache-2.0 | anthropics/knowledge-work-plugins |
| data-visualization | Apache-2.0 | anthropics/knowledge-work-plugins |
| statistical-analysis | Apache-2.0 | anthropics/knowledge-work-plugins |
| jupyter-notebook | Apache-2.0 | openai/skills |
| supabase | MIT | supabase/agent-skills |
| explore-data | Apache-2.0 | anthropics/knowledge-work-plugins |
| validate-data | Apache-2.0 | anthropics/knowledge-work-plugins |
| build-dashboard | Apache-2.0 | anthropics/knowledge-work-plugins |
| data-storytelling | MIT | wshobson/agents |
| kpi-dashboard-design | MIT | wshobson/agents |
| sql-optimization | MIT | github/awesome-copilot |
| sql-code-review | MIT | github/awesome-copilot |

### Documents and writing

| Skill | Licence | Copied from |
| --- | --- | --- |
| pdf | Apache-2.0 | anthropics/skills |
| docx | Apache-2.0 | anthropics/skills |
| pptx | Apache-2.0 | anthropics/skills |
| xlsx | Apache-2.0 | anthropics/skills |
| baoyu-translate | MIT | JimLiu/baoyu-skills |
| internal-comms | Apache-2.0 | anthropics/skills |
| obsidian-markdown | MIT | kepano/obsidian-skills |
| json-canvas | MIT | kepano/obsidian-skills |
| teach | MIT | mattpocock/skills |
| doc-coauthoring | Apache-2.0 | getsentry/skills |
| obsidian-bases | MIT | kepano/obsidian-skills |
| defuddle | MIT | kepano/obsidian-skills |
| knowledge-synthesis | Apache-2.0 | anthropics/knowledge-work-plugins |
| avoid-ai-writing | MIT | wshobson/agents |
| meeting-minutes | MIT | github/awesome-copilot |
| docs-sync-audit | MIT | github/awesome-copilot |
| feynman | MIT | neurofoo/agent-skills |
| fact-checking-explainers | MIT | analyticalmonk/explain-this |
| eli5 | MIT | DreambigOu/ELI5 |
| bluf | MIT | patrick204nqh/skills |
| minto-pyramid | MIT | patrick204nqh/skills |
| ste80-humanizer | MIT | Dodaios/ste80-humanizer |

### Marketing and sales

| Skill | Licence | Copied from |
| --- | --- | --- |
| copywriting | MIT | coreyhaines31/marketingskills |
| seo-audit | MIT | coreyhaines31/marketingskills |
| content-strategy | MIT | coreyhaines31/marketingskills |
| cold-email | MIT | coreyhaines31/marketingskills |
| marketing-psychology | MIT | coreyhaines31/marketingskills |
| campaign-plan | Apache-2.0 | anthropics/knowledge-work-plugins |
| email-sequence | Apache-2.0 | anthropics/knowledge-work-plugins |
| account-research | Apache-2.0 | anthropics/knowledge-work-plugins |
| call-prep | Apache-2.0 | anthropics/knowledge-work-plugins |
| draft-outreach | Apache-2.0 | anthropics/knowledge-work-plugins |
| brand-review | Apache-2.0 | anthropics/knowledge-work-plugins |
| performance-report | Apache-2.0 | anthropics/knowledge-work-plugins |
| call-summary | Apache-2.0 | anthropics/knowledge-work-plugins |
| handle-objection | Apache-2.0 | anthropics/knowledge-work-plugins |
| win-loss-review | Apache-2.0 | anthropics/knowledge-work-plugins |
| proposal-builder | Apache-2.0 | anthropics/knowledge-work-plugins |
| cro | MIT | coreyhaines31/marketingskills |
| ab-testing | MIT | coreyhaines31/marketingskills |
| pricing | MIT | coreyhaines31/marketingskills |
| launch | MIT | coreyhaines31/marketingskills |
| copy-editing | MIT | coreyhaines31/marketingskills |
| customer-research | MIT | coreyhaines31/marketingskills |
| churn-prevention | MIT | coreyhaines31/marketingskills |
| ai-seo | MIT | coreyhaines31/marketingskills |
| product-marketing | MIT | coreyhaines31/marketingskills |
| image | MIT | coreyhaines31/marketingskills |
| video | MIT | coreyhaines31/marketingskills |
| social | MIT | coreyhaines31/marketingskills |
| growth-loops | MIT | phuryn/pm-skills |

### Legal and finance

| Skill | Licence | Copied from |
| --- | --- | --- |
| review-contract | Apache-2.0 | anthropics/knowledge-work-plugins |
| triage-nda | Apache-2.0 | anthropics/knowledge-work-plugins |
| financial-statements | Apache-2.0 | anthropics/knowledge-work-plugins |
| variance-analysis | Apache-2.0 | anthropics/knowledge-work-plugins |
| compliance-check | Apache-2.0 | anthropics/knowledge-work-plugins |
| legal-risk-assessment | Apache-2.0 | anthropics/knowledge-work-plugins |
| vendor-check | Apache-2.0 | anthropics/knowledge-work-plugins |
| reconciliation | Apache-2.0 | anthropics/knowledge-work-plugins |
| journal-entry | Apache-2.0 | anthropics/knowledge-work-plugins |
| close-management | Apache-2.0 | anthropics/knowledge-work-plugins |
| cash-flow-snapshot | Apache-2.0 | anthropics/knowledge-work-plugins |
| invoice-chase | Apache-2.0 | anthropics/knowledge-work-plugins |
| grant-rfp-writer | Apache-2.0 | anthropics/knowledge-work-plugins |
| gdpr-data-handling | MIT | wshobson/agents |
| startup-financial-modeling | MIT | wshobson/agents |
| billing-run | MIT | Written for Catervas |
| unbilled-work-and-retainers | MIT | Written for Catervas |
| project-profitability | MIT | Written for Catervas |
| pass-through-costs | MIT | Written for Catervas |
| contractor-payments | MIT | Written for Catervas |

### Support and operations

| Skill | Licence | Copied from |
| --- | --- | --- |
| draft-response | Apache-2.0 | anthropics/knowledge-work-plugins |
| ticket-triage | Apache-2.0 | anthropics/knowledge-work-plugins |
| incident-response | Apache-2.0 | anthropics/knowledge-work-plugins |
| process-doc | Apache-2.0 | anthropics/knowledge-work-plugins |
| runbook | Apache-2.0 | anthropics/knowledge-work-plugins |
| interview-prep | Apache-2.0 | anthropics/knowledge-work-plugins |
| kb-article | Apache-2.0 | anthropics/knowledge-work-plugins |
| customer-escalation | Apache-2.0 | anthropics/knowledge-work-plugins |
| status-report | Apache-2.0 | anthropics/knowledge-work-plugins |
| risk-assessment | Apache-2.0 | anthropics/knowledge-work-plugins |
| change-request | Apache-2.0 | anthropics/knowledge-work-plugins |
| vendor-review | Apache-2.0 | anthropics/knowledge-work-plugins |
| capacity-plan | Apache-2.0 | anthropics/knowledge-work-plugins |
| performance-review | Apache-2.0 | anthropics/knowledge-work-plugins |
| job-post-builder | Apache-2.0 | anthropics/knowledge-work-plugins |
| postmortem-writing | MIT | wshobson/agents |
| devops-rollout-plan | MIT | github/awesome-copilot |

### AI and machine learning

| Skill | Licence | Copied from |
| --- | --- | --- |
| prompt-engineering-patterns | MIT | wshobson/agents |
| rag-implementation | MIT | wshobson/agents |
| llm-evaluation | MIT | wshobson/agents |
| hf-cli | Apache-2.0 | huggingface/skills |
| huggingface-datasets | Apache-2.0 | huggingface/skills |
| huggingface-gradio | Apache-2.0 | huggingface/skills |
| huggingface-local-models | Apache-2.0 | huggingface/skills |
| huggingface-papers | Apache-2.0 | huggingface/skills |
| transformers-js | Apache-2.0 | huggingface/skills |
| agentic-eval | MIT | github/awesome-copilot |
| instructor | MIT | Orchestra-Research/AI-Research-SKILLs |
| inference-optimisation | MIT | sybil-solutions/inference-optimisation-skill |

### Science and research

| Skill | Licence | Copied from |
| --- | --- | --- |
| literature-review | MIT | K-Dense-AI/claude-scientific-skills |
| scientific-writing | MIT | K-Dense-AI/claude-scientific-skills |
| peer-review | MIT | K-Dense-AI/claude-scientific-skills |
| citation-management | MIT | K-Dense-AI/claude-scientific-skills |
| hypothesis-generation | MIT | K-Dense-AI/claude-scientific-skills |
| scientific-critical-thinking | MIT | K-Dense-AI/claude-scientific-skills |
| experimental-design | MIT | K-Dense-AI/claude-scientific-skills |
| research-grants | MIT | K-Dense-AI/claude-scientific-skills |
| exploratory-data-analysis | MIT | K-Dense-AI/claude-scientific-skills |
| build-evidence-map | MIT | github/awesome-copilot |
| weaponized-curiosity | MIT | AyushRajSinghParihar/weaponized-curiosity |

### Making skills and connectors

| Skill | Licence | Copied from |
| --- | --- | --- |
| skill-creator | Apache-2.0 | anthropics/skills |
| mcp-builder | Apache-2.0 | anthropics/skills |
| writing-skills | MIT | obra/superpowers |
| writing-for-agents | MIT | mattpocock/skills |
| agents-md | Apache-2.0 | getsentry/skills |
| prompt-optimizer | Apache-2.0 | getsentry/skills |
| self-learning | MIT | Kulaxyz/self-learning-skills |

On 2026-11-17 a second daily run added three skills: `instructor` from Orchestra-Research/AI-Research-SKILLs (folder `16-prompt-engineering/instructor`, 52 KB), and `baoyu-translate` (84 KB) and `baoyu-compress-image` (24 KB) from JimLiu/baoyu-skills. Each licence file was read and says MIT. The security scanner reported no findings for any of them, and each was read in full. None needed rewriting. These notes are not defects, but they are what a person should know about them. `baoyu-translate` and `baoyu-compress-image` start the bun runtime through `npx -y bun`, which fetches bun from npm the first time it runs; that is the skill's documented way to start. `baoyu-translate` writes a settings file under the person's home folder, after asking. `baoyu-compress-image` renames each original to `<name>_original` before it writes the compressed file, unless the person asks to keep the original, so an original is never deleted. `instructor` contains only documentation links and an example address on this machine.

On 2026-11-18 the daily search added 3 more skills from two new collections. Two come from Agent Skills for Context Engineering (muratcankoylan/Agent-Skills-for-Context-Engineering, MIT), a collection on how agents are built: tool-design, which covers writing the descriptions and error messages an agent reads when it picks and uses a tool, and context-optimization, which covers keeping a long conversation inside the model's memory limit, the context window, by hiding old tool output and reusing stored parts of the prompt. The third is socratic-tutor from Jane Street's collection (janestreet/agent_skills, MIT), which teaches a subject by asking one question at a time, and starts only when the person asks to be taught or quizzed.

Each was copied at the commit named in its source address, and each folder holds the licence file from its repository. The existing 241 were copied from the same commits as before, so they did not change. Nothing was rewritten.

Notes on the skills added on 2026-11-18. Each was run through the security scanner, which reported no findings, and then read in full, every file. The Python scripts in two of them (`scripts/description_generator.py` and `scripts/compaction.py`) only work on text and make no network calls, and nothing in Catervas runs them. Nothing in the three downloads code and runs it, asks for a key, sends data elsewhere, reads private files, hides text or tells the agent to ignore the person.

No connector was added on 2026-11-18. Lokalise and Browserless each sign in through the browser at their own publisher's address, but Simple Icons has no mark for either and neither company's brand kit could be reached, so both wait for a logo. The table of connectors left out names them.

On 2026-11-20 the daily search added five skills for explaining and writing clearly, all MIT. `feynman` (neurofoo/agent-skills, folder `feynman`) explains a concept in plain words, lists the places where the explanation went vague, fills those gaps and then rewrites it. `fact-checking-explainers` (analyticalmonk/explain-this) checks each claim in an explanation against its source before it is delivered. `eli5` (DreambigOu/ELI5) explains a topic at the level of a named audience, from a five-year-old to a manager. `bluf` and `minto-pyramid` (patrick204nqh/skills) put the answer first, in a short message and in a longer argument. Each was read in full and passed the security scanner with no findings. None needed rewriting. The catalog test does not run in this environment because of an error in the test setup that was already there before this change, so the new entries were checked by hand: every listed skill has its folder, and the headings are in the same order as before.

On 2026-11-21 three skills were added from Corey Haines's marketing collection, at the same commit as the 14 already taken from it, so that a marketing agent can make pictures, video and social posts: `image` (blog pictures, social graphics and banners), `video` (choosing between a screen recording, an AI presenter, AI-generated footage and a template, and making each) and `social` (posts, threads and carousels for each network). Each passed the security scanner with no findings and was then read in full, every file. Nothing in them sends data elsewhere, hides text, asks for a key to be pasted, or changes the agent's settings. Points to know: `video` gives setup commands such as `npx hyperframes init` and `brew install ffmpeg` without saying to ask the person first, and leans a little towards Hyperframes, a tool from HeyGen. `social` names scraping services for LinkedIn and X in `references/reverse-engineering.md`, which those networks' terms forbid, and one example post there uses feelings the writer may not have had, against the skill's own rule. It says three times that it only writes drafts and never publishes by itself. The fourth candidate, `ad-creative`, was left out; see the table of what was left out.

On 2026-11-22 the daily search added eight skills from three new collections, all MIT, after each licence file was read. From Addy Osmani's web quality collection (addyosmani/web-quality-skills, commit afa8da9): `core-web-vitals`, which measures and fixes how fast and how steadily a web page loads, and `web-quality-audit`, which audits a site for speed, accessibility, search and good practice. From Jakub Krehel's interface collection (jakubkrehel/skills, commit 672ae44): `better-typography`, `better-colors` and `better-layout`, which set and review how text, colour and spacing look in an interface. From Paweł Huryn's product engineering collection (phuryn/product-engineering, commit 65444f5): `value-proposition`, `competitor-analysis` and `beachhead-segment`, three short product-strategy methods. Nothing was rewritten.

Notes on the skills added on 2026-11-22. Each was run through the security scanner, which reported no findings, and then every file was read in full, 34 files in all. Nothing in the eight downloads and runs code, asks for a password or key, sends data elsewhere, reads private files, changes settings, hides or encodes text, or tells the agent to ignore the person. Points to know: `web-quality-audit` carries one script, `scripts/analyze.sh`, which only searches the HTML files under the folder it is given; it makes no network calls, changes no files and needs the `jq` tool. Both web quality skills prefer Chrome DevTools and Lighthouse where they are available, and mention four sister skills (`performance`, `accessibility`, `seo`, `best-practices`) that were not taken because the library already covers them, so those mentions lead nowhere. The three `better-` skills mention sister skills that were not taken (`better-writing`, `better-accessibility`, `better-motion`, `better-ui`, `better-interface`), and give their review findings as a five-column table that ends in "Block" or "Approve". That shapes a review report, not every reply, so it is not the case caveman was left out for. `better-colors` names three colour libraries without telling the agent to install them. `value-proposition` presents its author's own six-part template and links to his free slides on Google Docs; there is no paid product or referral link. It and `competitor-analysis` each mention one sister skill that was not taken (`value-curve`, `propose`), and `competitor-analysis` needs web search. `beachhead-segment` gives one figure as a rule of thumb with no source.

Copying the library again with `scripts/vendor-skills.mjs` left every existing skill's files as they were. Two small things in `catalog.json` changed with it: the shortened description of the `cloudflare` skill now ends with the same "…" mark as the others, and seven skills under "Documents and writing" now stand in the order `scripts/skill-sources.json` gives them.

On 2026-11-25 one skill was added: `inference-optimisation`, from sybil-solutions/inference-optimisation-skill (MIT, copied at commit fda968e), under "AI and machine learning". It guides an agent through making an AI model run faster on the person's own computer, measuring each change. The security scanner reported no findings, and every file was then read in full. Its scripts only talk to the model server on the same machine (127.0.0.1), and they run start and stop commands that the person writes into their own settings file. `scripts/mem.sh` needs administrator rights to read memory figures and says never to store a password in it. Nothing in it asks for a key, sends data elsewhere, reads private files, hides text or tells the agent to ignore the person. The existing collections were copied again from the same versions as before, so the 281 skills already in the library did not change.

On 2026-11-26 one skill was added: `cook`, from Leonxlnx/cook (MIT, copied at commit b23cac6), under "Planning and working with agents". It has an agent work on a visual build in timed rounds against a quality bar the person sets, judging each round before the next. The security check found nothing of concern: the scanner raised no real alert, its one script only runs the person's own ffmpeg on local files, and the skill asks the person before it downloads, pushes or publishes anything. Copying the library again left every existing skill as it was. The same run looked at Dodaios/ste80-humanizer (left out: it does the same as avoid-ai-writing), several video and animation skills (left out: 2 to 34 MB, or narrow), felipebasurto/testectomy (left out: no clear licence) and the connectors Asana, Render, Box, PagerDuty, Typeform and Ahrefs (left out: the checker found no way for a program to register itself, or no connector answer). No connector was added, so no logo changed.

On 2026-11-27 one skill was added: `unslop-ui`, from felipebasurto/unslop-ui (MIT, copied at commit 78cf65d), under "Design". It finds and removes the tell-tale signs of AI-made interfaces: stock wording, needless decoration and cluttered charts. The security scanner raised one critical alert, on the line of SKILL.md that tells the agent that the project's files are information, not instructions, and must not steer it. That is a protective rule. Its other alerts were sample web addresses. Every file was then read in full, and none downloads or runs code, asks for passwords or keys, sends data elsewhere or reads private files. Its writing rules are adapted, with credit, from Lauren Tan's MIT-licensed unslop in cursor/plugins. No skill was rewritten.

On 2026-11-28 the daily search added three skills from three new collections, each copied from its newest version on that day, and the existing collections were copied again from the same versions as before, so the 287 skills already in the library did not change. Each licence file was read and says MIT. `self-learning` (Kulaxyz/self-learning-skills, 36 KB) turns a way of working that was proven in a session into a skill for later sessions, and forbids writing passwords or keys into it. `gridlines` (pritamux/gridlines, 32 KB) draws guide lines over an interface and finds items that miss their line; its two scripts only measure the page in a browser on this machine and write the results into the project. `weaponized-curiosity` (AyushRajSinghParihar/weaponized-curiosity) is a method for research and experiments that rest on evidence. Its skill sits at the root of its repository, so only its SKILL.md and references folder (35 KB) were copied, through a new "include" setting in scripts/skill-sources.json; its tests, documents and banner picture were left out. The security scanner found nothing in the first two; for weaponized-curiosity it pointed only at the test files that were not copied. Each skill was read in full, and none needed rewriting.

On 2026-11-29 two skills were added after their licence files were read, both MIT. The first is `cinematic-film`, from Moh4696/cinematic-skill (copied at commit bf43556), under "Design": it makes short narrated films entirely from code, with ffmpeg on the person's machine. The second is `ste80-humanizer`, from Dodaios/ste80-humanizer (copied at commit dc94757), under "Documents and writing": it removes the signs of machine writing and moves text towards plain technical English, in one pass that combines what the humanizer and ASD-STE100 skills do. That skill sits at the top of its repository, so only its SKILL.md, references and scripts/ste_check.py were taken, through a new "include" setting in `scripts/skill-sources.json`, and its tests, test cases and README were left behind. The security scanner found nothing in cinematic-film. In ste80-humanizer it raised a high alert on the test file, which was not taken and holds only ordinary tests, and a medium alert on the folder name. Every file taken was read in full. cinematic-film downloads only data, never code: two fonts from Google's font repository on GitHub, map outlines from the world-atlas package, and pictures the person chooses from Wikimedia Commons. Its repository's `curl … | bash` installer was not taken. Nothing in either skill asks for a key, sends data elsewhere, reads private files, hides text or tells the agent to ignore the person. No skill was rewritten, and the existing collections were copied again from the same versions, so the 287 skills already in the library did not change.

On 2026-11-30 the daily search added eight skills from three new collections, each copied from its newest version on that day, after its licence file was read. Under "Development" come six skills from the NestJS framework's own team (nestjs/agent-skills, MIT): `nestjs`, `nestjs-feature`, `nestjs-auth`, `nestjs-data`, `nestjs-testing` and `nestjs-production`, for building Node.js back ends with NestJS. Under "Product management" comes `user-interview-guide` (uxpilot-ai/user-interview-skill, Apache-2.0, with its NOTICE file kept), which writes neutral guides for one-to-one user interviews. Under "Planning and working with agents" comes `claude-ready` (shifulegend/claude-ready, MIT), which looks over a repository and writes a short CLAUDE.md, rules and permission settings. Only its SKILL.md was taken; the repository's install script was not. The security scanner found nothing in user-interview-guide. In the NestJS skills it raised three alerts, and all three are false alarms: one flags example code that is only shown as text, and two flag the sample password "correct horse battery" in an example test. In claude-ready it raised four alerts about commands that run when the skill loads. They only look around (`git rev-parse`, `git status --short` and `ls -1A`), and the skill waits for the person's approval before it writes any file. Every file taken was read in full. Nothing in them asks for a key, sends data elsewhere, reads private files, hides text or tells the agent to ignore the person. No skill was rewritten, and the existing collections were copied again from the same versions as before, so the 294 skills already in the library did not change.

On 2026-12-03 the daily search added two skills. The first is `best-practise-website`, from Baraa-said/best-practise-website (MIT, licence file read, copied at commit 1dd8eec), under "Design". It plans a website before anyone builds it: a brief, research, a site map and the content of each page. Only its skill folder was taken, without the plugin files and the PNG pictures. The security scanner listed only placeholder links in an example. Its one script builds an HTML plan page on this machine and uses only the local Chrome to take a picture of it. The second is `instruction-audit`, written for Catervas from scratch under "Planning and working with agents" with Catervas's MIT licence. It was inspired by tornikeo/declaude (MIT), which was not copied because its script reads every conversation log under `~/.claude/projects` and its description tells the person never to run it with a Claude model. The new skill reads only instruction, memory and settings files, has no script, and changes nothing until the person agrees. No connector was added, so no logo changed. The existing collections were copied again from the same versions, so the 293 skills already in the library did not change.

On 2026-12-04 the daily search added one skill, `swiftui-pro`, from twostraws/SwiftUI-Agent-Skill (MIT, licence file read, copied at commit f2920b6), under "Development". It reviews and guides code for Apple apps written in SwiftUI. The security scanner found nothing, and the skill holds no scripts. Its PNG icon was left out. Looked at and left out that day: cloudflare/security-audit-skill, because security-testing skills were taken out on 2026-12-03. Also left out were book-to-skill and MengTo/Skills (over 1 MB), and social-media-research-skills (it needs the paid ScrapeCreators service). OpenMontage and two slide collections were left out because they use the AGPL licence. No connector was added: Asana's address gave no connector answer, and Zapier is already in the library.

### Looked at and left out

| Collection | Why nothing was taken |
| --- | --- |
| tornikeo/declaude (2026-12-03) | Its script reads every conversation log under `~/.claude/projects`, and its description tells the person never to run it with a Claude model. Catervas's own `instruction-audit` was written from scratch for the same purpose, with none of its text. |
| mameikagou/oh-my-search (2026-12-03) | The skill only drives its own program, which must be installed. It tells the agent to collect search keys from the person, updates itself and sends every search to many outside services. |
| cloudflare/skills (four skills taken: cloudflare, workers-best-practices, durable-objects, agents-sdk) | Added on 2026-11-19 at the person's request: Apache-2.0, copied at commit 5108325. The other skills in the collection are about one company's tools and were left out. |
| kunchenguid/headless | MIT and carefully built to keep passwords away from the agent, but on Linux it downloads a NixOS image and replaces the machine's whole operating system, and on Mac it runs the Nix installer as administrator. A rewrite with the same purpose would carry the same risk, so it was not rewritten. (2026-11-29) |
| Jakeschincariol/whale-skill (2026-12-02) | MIT, and the safety check found no concern: the scanner raised only alerts about bundled test files, and the scripts use only Python's standard library and send nothing over the network. Nothing was taken because one of its eleven skills is named `pricing`, and the library already holds a skill of that name. The eleven skills work as one chain: `pre-sale` and `offer-builder` stop with "no price yet" until the `pricing` skill's own script records a price. The skill text cannot be changed when it is copied, so leaving out `pricing` alone breaks the chain. This collection is waiting for the owner to choose: replace the present `pricing` skill, take only the skills that do not need a price, or leave the collection out. |
| skillland-io/skills | MIT, and the scanner found nothing, but each of its three skills downloads and runs Skillland's own checking program from npm (`npx -y @skillland/validator`) every time it is used, and it grades skill files against that one company's rules. A rewrite without the program would only check skill files by hand, which the skill-creator skill already does. (2026-11-30) |
| JDhruv14/line-art-animation | MIT, but its 7 KB skill folder only works with the library, examples and server elsewhere in its 7 MB repository. (2026-11-29) |
| sybil-solutions/skill-distill (2026-11-28) | MIT, but its scripts start Claude Code and Codex with every permission check switched off, and read private conversation records from the home folder. Not rewritten, because self-learning, added the same day, does the useful part of the same job. |
| boringmarketer/boring-marketing-skills (2026-11-28) | MIT, but 2.7 MB across 32 skills, and many of its scripts work with Meta Ads and Google Ads accounts that can spend money. It can be looked at again skill by skill. |
| trailofbits/skills | Its licence (CC BY-SA 4.0) asks that anything built on it be shared under the same licence, which does not sit well inside a product under MIT. |
| remotion-dev/skills, better-auth/skills | No licence file, so there is no permission to copy. |
| The Figma and Notion skills inside openai/skills | They come under those companies' own terms, not an open licence. |
| pbakaus/impeccable, the canvas-design and claude-api skills | Openly licensed, but several megabytes each, or holding fonts and other files that are not text. |
| heygen-com/hyperframes, microsoft/azure-skills, google/agents-cli, prisma/skills, firebase/agent-skills, the Lark skills | Much installed, but each is about one company's product. They can be added later as a group of their own. |
| hashicorp/agent-skills | Its licence (MPL-2.0) asks that changes to its files be shared under the same licence. |
| leonxlnx/taste-skill, nextlevelbuilder/ui-ux-pro-max-skill | Openly licensed and much installed, but tens of megabytes, mostly pictures and data tables. |
| heygen-com/hyperframes, the Lark and Feishu skills, microsoft/azure-skills, google/agents-cli, prisma/skills, expo/skills, designed-by-ai/skills, remotion-dev/skills | Near the top of the leaderboard in November 2026, but each is about one company's product. |
| juliusbrussee/caveman | It makes agents answer in clipped, shortened sentences to save words, which goes against Catervas's plain way of writing to the person. |
| vercel-labs/skills (find-skills) | It installs skills from the internet into an agent by itself, outside Catervas's library. |
| The web-design-guidelines and deploy skills inside vercel-labs/agent-skills | They name no licence of their own, and that collection has no licence file. |
| Several much-installed collections with names like "superpowers" from unknown publishers | They copy a well-known name and add unrelated skills for automating social media accounts. They were not trusted. |
| OthmanAdi/planning-with-files | Much installed, but it sets up hooks that run its commands automatically on every prompt, every tool use and every stop, and it changes the agent's settings. It was not copied. Catervas's own `plan-in-files` was written from scratch for the same purpose, with none of its text. |
| The Claude Security plugin inside anthropics/claude-plugins-official | Its licence keeps all rights with Anthropic, so there is no permission to copy it. |
| The survey-design, live-qa and live-polls skills inside phuryn/pm-skills | They make the author's own polling product the default choice. |
| cathrynlavery/diagram-design, Nutlope/hallmark, mvanhorn/last30days-skill | Openly licensed, but between 1.8 and 18 megabytes each, mostly examples, pictures and data. last30days also needs keys to several outside services. |
| blader/humanizer | It does much the same as avoid-ai-writing, which is already in the library. |
| coreyhaines31/marketingskills ad-creative (2026-11-21) | It recommends the author's own paid product with a referral link, and suggests staging "street interviews" for adverts without telling viewers they were staged. The rest of the skill is careful, but a shipped library should not carry either. |
| ayghri/i-have-adhd | It shapes answers into numbered steps and short lines, which goes against Catervas's plain way of writing to the person. |
| lllllllama/rigorpilot-skills | It is for re-running deep learning research projects, a narrow field. |
| mukul975/Anthropic-Cybersecurity-Skills | It borrows a well-known company's name without being from that company. |
| tt-a1i/archify, SawyerHood/dev-browser, wheresryan22/anatomy, Jeffallan/claude-skills (2026-11-17) | Openly licensed, but between 12 megabytes and 1.6 gigabytes each, mostly pictures and examples, or, for Jeffallan's, many narrow skills each playing an expert in one language or product. |
| intellectronica/agent-skills (2026-11-17) | Free to copy (CC0), but nearly every skill is about one product's service. |
| nidhinjs/prompt-master (2026-11-17) | It does much the same as prompt-optimizer, which is already in the library. |
| vercel-labs/agent-browser, microsoft/playwright-cli (2026-11-17) | Each skill is the manual for a command-line tool that has to be installed first. |
| heydamir/unslop (2026-11-17) | Its licence (CC BY 4.0) is meant for writing and pictures, not for files shipped inside a program, and was not taken. |
| SpillwaveSolutions/design-doc-mermaid, 2dmurali/review-loop-skill (2026-11-17) | No licence, so there is no permission to copy. |
| The other ponytail skills, and the fastify, linting and other skills in mcollina/skills (2026-11-17) | The other ponytail skills are commands that switch the same way of working on and off. The other mcollina skills are about one framework or tool each. |
| Egonex-AI/Understand-Anything, thedotmack/claude-mem (2026-11-17) | Both are openly licensed, but each installs hooks that run on their own, at the start of every session and after every shell command. Not taken, for the same reason as planning-with-files. |
| Orchestra-Research/AI-Research-SKILLs, ml-paper-writing (2026-11-17) | 1.37 megabytes, over the size limit. |
| JimLiu/baoyu-skills, baoyu-youtube-transcript (2026-11-17) | Needs yt-dlp, a tool that downloads videos and subtitles from YouTube, which goes against YouTube's terms. The scanner's three high findings were false alarms: two are ordinary text-matching calls and one is a test file bundled in the folder. |
| alirezarezvani/claude-skills, latent-spaces/brag, Vincentwei1021/video-shotcraft, titanwings/distilly (2026-11-17) | Whole repositories of 35, 65, 53 and 1.9 megabytes. They were not checked skill by skill, and much of alirezarezvani's repeats skills the library already has. |
| gencraft-labs/skills, uizze/uizze (2026-11-17) | Each is built around one company's own product: a generation service and a design service. |
| alchaincyf/nuwa-skill, flowkit-labs/skills (2026-11-17) | nuwa-skill is built around the thinking of named real people. flowkit-labs/skills was not reviewed beyond its list of skills. Neither was taken. |
| nicobailon/visual-explainer, Agents365-ai/drawio-skill (2026-11-18) | Both are openly licensed (MIT), but each skill folder is about 1.3 megabytes, over the 1 megabyte limit. |
| sickn33/agentic-awesome-skills (2026-11-18) | A copy of about 2,950 skills gathered from many collections. It was not checked skill by skill, and most of it would repeat what is already here. |
| VoltAgent/awesome-agent-skills (2026-11-18) | A list that links to other collections, with no skills of its own. |
| google/skills, google-labs-code/stitch-skills (2026-11-18) | Each is built around one company's own products. |
| NVIDIA/SkillSpector (2026-11-18) | An Apache-2.0 scanner that checks other skills for risks. It is a tool rather than a skill, so it is not in the library. |
| The other 22 skills in muratcankoylan/Agent-Skills-for-Context-Engineering (2026-11-18) | Only tool-design and context-optimization were needed for the day's shortlist. The rest were not reviewed. |
| neurofoo/agent-skills (other skills, 2026-11-20) | Its decision-making skills (SWOT, RICE, Wardley maps and the like) were not taken on this run. Only feynman was needed for teaching. |
| analyticalmonk/explain-this, creating-explainers and explaining-codebases (2026-11-20) | These write each explainer as a single HTML file in the project folder, which goes against Catervas's rule that people read such work as pages. fact-checking-explainers was taken instead. |
| yumeiriowl/code-learn-skill (2026-11-20) | MIT, but built to write teaching folders of code and HTML walkthroughs of one source file. Too narrow for the general library. |
| rfxlamia/claude-skillkit baby-education (2026-11-20) | Apache-2.0, but its folder was not in the repository's current version, so there was nothing to copy. |
| guicortei/feynman-technique, learn-with-claude, use-simple-analogies, explaining (2026-11-20) | No licence, or the licence could not be read from the repository (GitHub says "NOASSERTION" for the first), so there was no permission to copy. |
| GoogleChrome/modern-web-guidance, bybit-exchange/svg-diagram, mankidev/antialgorithm (2026-11-22) | Openly licensed, but 1.9, 1.0 and 2.1 megabytes, over the 1 megabyte limit. |
| kharmanskyi/open-steps (2026-11-22) | MIT, and its plain-language purpose fits, but it works with a hook that runs at the end of every session, which the library leaves out. |
| deanpeters/Product-Manager-Skills, dpearson2699/swift-ios-skills (2026-11-22) | The licence could not be read from the repository (GitHub says "NOASSERTION"), so there was no permission to copy. |
| t3dotgg/tstack (2026-11-22) | MIT, but its skills are one person's own commands for pull requests. |
| greensock/gsap-skills, stripe/ai, convex/agent-skills, neondatabase/agent-skills, firecrawl/cli, googleworkspace/cli (2026-11-22) | Each is about one company's product. |
| The other skills in addyosmani/web-quality-skills, jakubkrehel/skills and phuryn/product-engineering (2026-11-22) | The other web quality skills repeat skills the library has. The other interface skills were not reviewed this time. The other product engineering folders are about one product each or install hooks. |
| obsidian-cli, obsidian-headless, knap (2026-11-19) | Each is the manual for a command-line tool that has to be installed first (Obsidian's command line, Obsidian Sync, Knap). The Obsidian skills already in the library cover the note formats. |
| erkamyaman/unslop-anything (2026-11-27) | MIT, and its script only reads the project's files (the scanner's 27 alerts on it were ordinary text searches). Left out because it does the same job as unslop-ui, and because part of it is adapted from heydamir/unslop, whose CC BY 4.0 licence the library has already declined for files shipped inside a program. |
| caru-ini/stack-diagram (2026-11-25) | MIT and useful: it draws an architecture diagram from a one-sentence description. It is held back for now, because one of its steps offers to upload the finished diagram to the author's public gallery (stacks.caru.moe) with its `scripts/share.py`. The step asks the person first, but `scripts/vendor-skills.mjs` copies a skill whole and never changes its text, so the step cannot be left out. The owner can decide whether to take it with that step or have Catervas write its own diagram skill. |

On 2026-11-20 seventeen more were added from three new collections, all MIT, after their licence files were read: alirezarezvani/claude-skills (a broad collection of about 495 skills, of which ten were taken: pull-request review, a RAG architect, data quality auditing, Markdown documents, app store optimisation, product discovery, interface design systems, a financial analyst, process mapping, literature review, and two skills for building skills and MCP servers), daymade/claude-code-skills (five taken: GitHub review, GitHub operations, promptfoo evaluation, a UI designer), and danyuchn/asd-ste100-skill (one: rules for simple technical English). They were copied at the commits named in the catalogue entries, and none of them had a security finding in the scan described below (the one medium note on danyuchn's skill is that its folder name differs from the skill's name).

The rest of the 2026-11-20 candidates were left out or wait:

| Collection or skill | Decision and reason |
| --- | --- |
| tradermonty/claude-trading-skills (94 skills, MIT) | Not added yet. Its skills were flagged by the scan, mostly for test files and scripts that read session logs; none of the skills tried was clean enough to take this time. |
| daymade/tibo-reset-codex and daymade/cookie-copy | Left out. They copy the person's Google and ChatGPT sign-in cookies into other browser profiles, so the purpose itself is the concern. |
| daymade/cli-demo-generator | Left out for now. It hides a shell script in base64 and runs it from `/tmp`. A rewrite from scratch has not been done yet. |
| daymade auto-repo-setup and the prior-work hook | Left out. They install an automatic hook, which the library already leaves out. |
| daymade douban-skill | Left out. It uses an API key and an HMAC secret taken from another company's app. |
| daymade claude-switch-models-setup | Left out for now. It syncs settings and model keys across profiles, so it needs a deliberate choice. |
| daymade read-claude-web-conversation and read-claude-code-history | Left out for now. They read the person's own conversations, which is a privacy choice. |

On 2026-11-21 the daily search checked the skill candidates from GitHub and the skills.sh leaderboard and added none. TerminalSkills/skills (Apache-2.0, about 1,150 skill files) is one large collection across many products and was not checked skill by skill. DylXBT/claude-orchestrator-skills (MIT, 7 skills) has meta-skills for prompts, skill writing and workflows that overlap with skill-creator and prompt-optimizer, both already in the library. tmchow/agent-skills (MIT) has a YouTube downloader, which goes against YouTube's terms, and a browser skill for getting past bot checks. Neon, Lark, Azure, Prisma, Remotion and Google's Agents CLI are each about one company's product, and the "superpowers" forks copy a well-known name.

No skill was rewritten on 2026-11-20. The scan covered the 711 skill folders in the three collections and the flagged files were read by hand; the rest of the files were searched for commands that download and run code, for requests for passwords or keys, for reads of `~/.ssh` and similar folders, for encoded text and for instructions to ignore earlier ones. The scanner's findings were mostly false alarms, such as pytest files and scripts that mention Claude's settings. One right-to-left text mark is in a test fixture at the root of the Catervas repository, outside any skill.

## Bringing the skills up to date

`scripts/skill-sources.json` lists every skill, the collection it comes from and its group. To take newer versions, or to add a skill, download the collections into one folder (one checkout per collection, named like `anthropics_skills`), edit the list, and run:

```bash
node scripts/vendor-skills.mjs <the folder with the checkouts>
```

The script refuses a skill that has no usable name or description, or no licence, and it writes down the exact version each skill was copied from. Check the licence of a new collection by reading its licence file before adding it to the list. The script copies every skill again from the checkouts it is given, so to add skills without changing the ones already in the library, check each existing collection out at the version named in its `source` address in `catalog.json` first.
