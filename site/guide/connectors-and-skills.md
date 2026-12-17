# Connectors and skills

A **connector** gives an agent an outside service or a local program to use, such as Notion, a database or a web browser. A **skill** is a set of written instructions that an agent can use when a task needs it.

## Finding them in the Library

The whole library is on the **Library** page, which you open from **Library** at the foot of the sidebar. At the top are a search box, a switch for **All**, **Connectors** or **Skills**, and an **Add** button to add your own. Below them come these parts:

- **Yours**, with what you added yourself
- the **Ready-made sets**
- four rows, laid out in two columns.

The four rows are:

- **Most used**: what the agents and workspaces on this Catervas got most often. While they got little, the row shows a few good places to start, and says so.
- **Trending**: a hand-picked list for the work that people most often give agents now.
- **New**: what the library got most recently. **Show all** at the end of its heading lists every recent addition.
- **Categories**: every connector and skill, sorted by what it is for. Each category has its own symbol. Examples are APIs and automation, Finance and legal, Sales and marketing, Servers and cloud, and Notes and memory. Press a category to see everything in it, and **Back to the library** to return.

The search box searches every connector and skill at once, by name or by what you need, for example "payments". The switch beside it limits the search and every row to connectors only or skills only.

The same rows, without **Yours** and the ready-made sets, are also at the bottom of **Home**, under **Connectors and skills**.

## Adding one to your agents

Press any entry. The entry opens and shows these items:

- what the connector or skill does
- how it signs in, or whether it needs a key
- where it comes from
- a list of your agents and workspaces.

Each agent or workspace shows **Added** if it has the entry already, and an **Add** button if it does not. Press **Add** next to each agent that you want to have it.

A connector that signs in through the browser says **Add and sign in**. The service's sign-in page opens in a new tab, one agent at a time. The reason is that a browser lets one press open only one new tab. A connector that needs a key asks for it on that agent's row. When you add a whole workspace, every agent in it gets the connector or skill.

## The shelf, and each agent's own copy

Behind the directory, Catervas keeps a shared shelf of what people added. Nothing on the shelf applies to every agent. A connector or skill always goes to one agent or one workspace, which then has its own copy.

Because of these copies, two agents can use the same service with two different accounts. Also, a skill stays with an agent even if someone later removes it from the shelf.

You can also give a connector or skill from the agent itself, not only from the Library:

- a connector in its **Connectors** tab, or in its **Settings** under **Access**
- a skill in its **Skills** tab.

The agent's **Connectors** tab is laid out like the directory on Home. At the top, **Connected to** lists the connectors that the agent has. Each connector shows what it does, its category and whether it is ready:

- **Ready**
- **Signed in**
- **Not signed in yet**, with a **Connect** button
- **Needs a key before it can be used**, with a place to paste the key.

The connectors that the agent has from its workspace say so, and you change them on the workspace's screen. Below, **Add a connector** shows the same rows and categories as the directory, with a search box, but only connectors. A row says **Added** when the agent already has that connector. Press one to read about it and add it to this agent.

What you added yourself is listed under **Yours** at the top of the Library, with the agents and workspaces that got each one. To give one to another agent, press it or the **⋯** button at the end of its row. You can also remove it from the shelf there.

## Connecting a service with the browser

For most services, the sign-in is a button.

1. On the agent's **Connectors** tab, under **Add a connector**, search by name or by what you need, for example "payments".
2. Press the service, and press **Add and sign in**.
3. The service's own sign-in page opens in a new tab. If it does not open, or you closed it, press **Connect** on the agent's row under **Connected to**.
4. Approve there. The tab says "Connected", and the agent's row shows **Signed in**.

The sign-in belongs to that one agent, and **Sign out** takes effect at once. The sign-in itself never reaches the agent. The agent talks to Catervas, and Catervas sends each request to the service. As it does so, Catervas adds the agent's sign-in. An agent cannot use the sign-in of another agent.

As with GitHub, the service signs in the account that your browser uses at that moment. To connect two agents to two different accounts, switch accounts in the browser between them.

A new connection reaches a running agent by itself. Catervas restarts the agent as soon as the connection works. If the agent was in the middle of a task, it continues from where it stopped.

### When the agent asks you to sign in

An agent can ask you to sign in to one of its connectors from the chat. It does so when the connector has no sign-in yet, or when the service ended the sign-in. A card then shows in the chat, with the service's logo, the agent's reason and a **Sign in to** button. The same card also shows on **Waiting on you**.

1. Press **Sign in to** and the name of the service. The service's own sign-in page opens in a new tab.
2. Approve there.
3. Go back to the chat. The card tells the agent by itself that you signed in, and the agent continues.

If the card does not change, press **I signed in**. Press **Not now** to tell the agent that you do not want to sign in yet. In the cloud, only an Owner of the workspace can sign in. Other people see the card without the button.

The agent can only ask about a connector that it already holds. For a new service, add the connector first, as the steps above show.

### Calendars

Catervas offers the Cal.com connector here to agents, so that an agent can book, move and cancel meetings in Cal.com. An agent that was connected to Google Calendar or Outlook Calendar here before keeps that connection. That connection only reads the calendar.

### Slack

Slack signs in on Slack's own page, with your own Slack account. So you only press **Connect**, choose your Slack workspace and approve. The agent then reads Slack as you. It reads these items:

- the channels, group messages and direct messages that you are in
- their messages and threads
- Slack's search
- the people of your workspace.

It only reads. It cannot post, reply, react or delete anything.

Slack lets this kind of app read only a few messages at a time, about one page of 15 messages a minute. So the agent searches first and then reads the threads that matter.

The sign-in goes through catervas.com, or through an app of your own with Slack. See [Signing in to Microsoft, Google, Slack and GitHub](/guide/own-apps). Catervas does not offer Slack to agents in the cloud yet. This connector is separate from a talk with an agent through Slack. That talk uses a Slack app of your own, and it has its own page in this guide, **Slack**.

### Google Search Console

The **Google Search Console** connector lets your agents read how your sites show in Google Search. An agent can read these items:

- the sites that your Google account can see in Search Console
- the searches, pages, countries and devices that brought people to a site, with clicks, impressions, click rate and position, for any days
- the sitemaps of a site, and when Google last read each one
- Google's check of one page: whether the page is in Google's index, and why not.

The agent can ask for every number that Search Console has. Catervas sets no limit of its own. The connector only reads. It cannot change anything in Search Console.

Add the connector to the workspace, not to one agent. Then press **Connect** on the workspace's screen and sign in with your Google account. Every agent of the workspace uses this one sign-in. The sign-in goes through catervas.com, or through an app of your own with Google. See [Signing in to Microsoft, Google, Slack and GitHub](/guide/own-apps).

If your workspace was connected to Google Search Console for the Visibility app, which left Catervas on 13 December 2026, you do not sign in again. When Catervas starts, it gives the workspace the connector with that sign-in. The jobs that belonged to Visibility stay on the **Schedule**, switched off and given to the workspace's first agent, with a note. Check their steps before you switch one on.

In the cloud, add the connector to an agent from the Library or from the agent's **Connectors** tab, and press **Connect** there. The sign-in belongs to the workspace, so it counts for every agent of the workspace that has the connector. Only an Owner of the workspace can sign in, and only an Owner can press **Sign out**, which signs out every agent of the workspace. A workspace in the cloud that was connected for Visibility keeps that sign-in too: each of its agents is given the connector, already signed in.

### The workspace's email

A workspace's agents can read and answer its email, and a job can start when an email arrives. You set this up in the **Email** section of the workspace's **Settings**. Only an Owner of the workspace sees the setup and can change it. The mail belongs to the workspace, not to one person. Nobody reads the mail in Catervas: open it in Outlook, or where the mail of your domain goes. The Email tab left Catervas on 13 December 2026. An old link to it opens the workspace's **Settings**.

The section has two parts.

**The Outlook mailbox.** Press **Sign in with Microsoft** and approve on Microsoft's page. Catervas asks Microsoft for permission to read the email, write drafts and send email from the account. Then choose these items:

- **Which agents can use this mailbox.** At first, every agent of the workspace can.
- **What they may do.** **Read only**, **Read and write drafts**, or **Read, write and send on their own**. With **Read and write drafts**, an email that an agent asks to send waits for your yes on **Waiting on you**, which shows the whole email. Then Outlook sends it.
- **Folders agents can read.** At first, only **Inbox**, **Drafts**, **Sent** and **Archive**.

**Disconnect** makes Catervas forget the sign-in. The email stays in Outlook. Catervas Cloud has no Outlook mailbox, so this part does not show there.

**The workspace's own domains.** Mail to addresses such as support@acme.com reaches Catervas within seconds, and the agents that you choose read it. Your domain must use Cloudflare for its DNS, in your own Cloudflare account.

1. Press **Sign in to Cloudflare**, and approve on Cloudflare's page.
2. Press **Add** beside a domain, or type a subdomain such as agents.acme.com and press **Add**.
3. In the box **Confirm the Catervas address in Cloudflare**, press **Open the confirmation link**, then press **I opened the link**.
4. Under **New alias**, type a name such as support, choose which agents read it, and press **Add alias**.

Warning: Use a subdomain, such as agents.acme.com, for a domain that already receives mail through Google Workspace, Microsoft 365 or another mail service. Cloudflare's email service replaces the mail records of the domain, and the old mailboxes stop receiving mail.

Each alias forwards its mail to the workspace's Catervas address. Catervas's mail service at mail.catervas.com keeps each email until your Catervas collects it, for 30 days at most. Agents only read this mail, and each email reaches them marked as text from outside the workspace. To change which agents read an alias, press **Agents** beside it. **Remove domain** removes the domain's aliases and their mail.

Caution: Remove the domains before you delete a workspace. Deleting the workspace does not reach Cloudflare, so its alias rules stay there.

For a job that starts for each email, see [A job that wakes when an email arrives](/guide/workspaces#a-job-that-wakes-when-an-email-arrives).

## The list of well-known services

The library holds about 150 connectors. Each entry shows the service's logo. Most sign in through the browser, so you type no address and no key. A few need no sign-in at all. Some are programs that run on your computer, such as a browser that the agent can drive. A card says when a connector needs a key, needs a paid plan, or runs on your computer.

Some examples: Notion, Linear, Jira and Confluence, Basecamp, Vercel, Cloudflare, Supabase, Stripe, Sentry, PostHog, GitLab, Zapier, Hugging Face, Wolfram, Context7 and Playwright.

Each program comes from its publisher the first time that an agent uses it. Most programs run with `npx`, which comes with Node.js. A few run with `uvx`, which needs [uv](https://docs.astral.sh/uv/) installed.

Playwright brings its own browser. You do not need Google Chrome. The first time that an agent starts Playwright, Catervas downloads the browser in the background. The browser needs about 700 MB of disk space, and the download takes about a minute. If the agent tries to open a page during the download, Playwright says that the browser is not installed. A second try after the download works.

## Connectors that need a key

Some services only give keys. For those services, Catervas asks for the key when you add the connector to an agent. Catervas keeps keys encrypted and never shows a key again after you save it. For a service on the internet, the agent never gets the key. Catervas adds the key to each call that the agent makes. For a program on your computer, Catervas gives the key only to the program of the agent that it belongs to.

## Levels of access

A connector often has many tools, and they do very different things. For example, reading a mail is not the same as sending one. So Catervas sorts each connector's tools into categories, such as "Read" and "Send or publish". For each category, you choose one of three levels:

| Level | What happens |
| --- | --- |
| Denied | The agent never uses these tools. Catervas does not offer them to the agent. If the agent tries one anyway, Catervas refuses it and tells the agent that you did not allow it. |
| Ask | The agent stops and asks you first, on **Waiting on you** and in the chat. If the agent is connected to Discord or Slack, the question also arrives there with buttons. You can allow the use once, refuse it, or always allow that category for this agent. |
| Always allow | The agent uses these tools with no question. |

Catervas does this check itself, outside the agent program. So the levels apply in the same way to every agent program, such as Claude Code, Codex and Hermes.

To set the levels for one agent, follow these steps:

1. Open the agent's **Settings**.
2. Open **Access**.
3. In **Levels of access**, press a connector to see its categories.
4. Press **Denied**, **Ask** or **Always allow** beside a category.

A change counts at once. You do not need to save it or restart the agent. **Set every category at once** changes all the categories of a connector together. Before it makes a connector looser, it asks you and names what will change.

A new connector starts with its reading tools at **Always allow** and all its other tools at **Ask**. Nothing starts at **Denied**. Connectors that your agents had before this feature start in the same way. As a result, those agents now ask before they write, send or delete with a connector. To tell you about this change, a blue note appears one time. It shows on the workspace's **Home** until you close it, and on the **Access** screen the first time that you open it. Your browser remembers that you saw the note.

Under each category, the number of tools opens the list of its tools. There, you can move a tool to another category of the same connector. A tool that you move stays where you put it when Catervas is updated. When a service adds a tool that Catervas does not know, the tool goes to **Other**, at **Ask**, with the mark **new**.

For a connector that the whole workspace has, set its levels in the workspace's settings. These levels apply to every agent in the workspace. An agent can also have its own level for a category, which wins over the workspace's level. In that case, the agent's screen says that its level is different from the workspace's level. **Use the workspace's level** puts it back.

A job can also stop at a category at **Ask**. Then its run waits on **Waiting on you** until you answer. After the first run that waits, the job's screen shows a line under **Runs as**, for example: "This job needs Send mail in Gmail, which is at Ask, so a run waits for you there." **Change the level** opens the agent's levels. The line goes away when the category is no longer at **Ask**.

An agent with the Safety setting **Allow everything** never asks about connector tools. A category at **Ask** runs as if it were at **Always allow**. A category at **Denied** still refuses.

### Levels of access in the cloud

The levels work the same way for an agent in the cloud, with these differences:

- Each connector in the cloud belongs to one agent, so you set its levels on that agent's **Settings**. The workspace has no levels of its own.
- Some services that need no sign-in, such as Exa, refuse calls that come through Catervas. So when the agent's internet is open, it reaches such a service directly, unless Catervas knows the service's tools in advance. Catervas does not check those direct calls, and it shows no levels for that service.

## Adding your own connector

On the **Library** page, press **Add** and choose **A connector by its address**. You can also press **Add a connector** in the box at the end of the page. The connector shows under **Yours**, and in the directory under **Made by you**.

| Kind | What to enter |
| --- | --- |
| A service on the internet | The address the service gives for its MCP server, and whether it signs in with the browser or needs a key |
| A program on your computer | The command that starts it, and the names of any settings that carry a key |

A connector of your own signs in with its service's own sign-in, never with Catervas's. Catervas's sign-in with Microsoft, Google and Slack asks only for the permissions that Catervas's own features use. An example is to read an Outlook calendar. So if a connector of your own asks one of those services for more, the sign-in is refused.

Catervas also refuses to sign in to a connector whose service sends the sign-in somewhere unusual:

- to an address that does not start with `https://`
- to the sign-in page of Microsoft, Google, Slack or GitHub
- to a different site from its own sign-in page.

These checks protect your accounts from a connector made to look harmless.

## Ready-made sets for one kind of work

A ready-made set is a group of connectors and skills chosen for one kind of work. With a ready-made set, a new agent is ready for that work, and you do not choose twenty cards by hand. There are five: **Marketing**, **Software development**, **Writing**, **Research** and **Accounting**. They are near the top of the **Library** page, each with a logo of its own. Press one to see what it holds.

Press one and choose the agent. You see every connector and skill in the set as a tick box. The ones that every agent of that kind needs are ticked already. Each of them works at once, with no sign-in and no account. The others are marked optional, because they depend on the services that you use.

For example, a business whose website is on Webflow does not want WordPress. An optional service that needs your own account says so under its name. Untick anything that you do not want and press **Add**.

The agent then gets its own copy of each part that you ticked, exactly as if you pressed Add on each card. What it can already use, as its own or from its workspace, stays as it was. As a result, a connector that the workspace signed in to keeps its sign-in.

A few lines go at the end of the agent's instructions. They say what the agent is for, and which skill to open for which kind of work. You can change these lines in the agent's settings. If you add the same ready-made set again, Catervas does not write the lines twice.

If you tick a connector that signs in through the browser, Catervas adds it without a sign-in. Sign in to it on the agent's **Connectors** tab. Until then, the connector stays unused. You cannot tick a connector that needs a key in a ready-made set. Add such a connector from its own entry in the Library. Many of the services, such as Canva, Replicate and Semrush, need an account of your own, and some are paid.

The **Accounting** ready-made set is made for firms that sell their people's time, such as agencies and consultancies. Its agent does these tasks:

- runs the billing, the month-end close and the chasing of late invoices
- calculates which clients and projects make money
- forecasts cash.

Before its first piece of work, it asks which country the business is in, which service keeps the books and how each client is billed.

It prepares invoices, reminders and payments as drafts. It never sends, pays or files anything without your approval. It is not an accountant, so it passes tax questions to yours with the figures ready. Until you connect a service such as Harvest or QuickBooks Online, it works from files that you export, such as bank statements and time reports. QuickBooks Online needs an app of your own on Intuit's developer site. So you add it from its own card with its keys.

### Ready-made sets for an agent in the cloud

In the cloud Catervas, the Library works the same way, but there is no shelf yet. So Catervas does not offer **Yours** and **Add**. Instead, you add a connector of your own on the agent's **Connectors** tab, as the next section says. A workspace in the cloud has no connectors that all its agents share. Its page has a button for each agent, with the connectors symbol and the agent's name. The button opens that agent's **Connectors** tab. You add a ready-made set to an agent in the cloud the same way as on your own computer, with a few differences.

You cannot tick two kinds of part in the cloud. They show unticked, with a sentence that says why:

- Playwright and Chrome DevTools need a web browser on the agent's computer, and the cloud's computers do not have one yet.
- You add a connector that needs a key by itself, on the agent's **Connectors** tab, where you give the key.

You can tick everything else in the set.

A service that needs no sign-in, such as Exa, DeepWiki or Context7, works at once. You sign in to the others on the agent's **Connectors** tab, as on your own computer.

Catervas copies the skills into the agent's computer each time the agent wakes, and the agent's **Skills** tab lists them.

Catervas does not write the ready-made set's few lines about what the agent is for into an instructions file. Instead, Catervas tells the agent those lines each time it starts. If the agent is awake when you add a ready-made set, it continues as it was. It sleeps after a few minutes without work. From the next time that it wakes, it uses the ready-made set.

### One connector or one skill for an agent in the cloud

An Owner of the workspace can also give an agent in the cloud one connector or one skill at a time. The Owner does this from its entry in the Library or from the agent's own tabs.

On the agent's **Connectors** tab, **Add a connector** lists the ready-made connectors with their logos, and a search box. Most connectors are signed in to from the browser after you add them, and their rows say nothing more. Other rows say how you use the connector:

- it needs no sign-in
- it runs as a program inside the agent's computer
- it needs a key.

For a connector that needs a key, press **Add**, paste the key and confirm. Catervas keeps such a key inside the agent's computer, where the agent can read it. The row says so before you paste the key. **Remove** removes a connector and forgets its sign-in or key.

Below that list, **Add your own connector** is for a service that is not in the library. Choose what it is, and give it a short name of small letters, digits and dashes. Then complete the other fields:

| What it is | What to enter |
| --- | --- |
| A service on the internet | The address that its makers give for its MCP server, which starts with `https://`, and how it lets the agent in. **You sign in to it from the browser**: you sign in after you add it, as for a ready-made connector. **It gives you a key**: paste the key. Also give the name of the header that the service reads it from, if its instructions name one, such as `X-Api-Key`. If you leave the name empty, Catervas sends the key as a bearer token. **It needs no sign-in**: for a service that needs no account. Catervas keeps a sign-in or a key outside the agent's computer and adds it to each call. As a result, the agent never sees it. |
| A program that calls a service with a key | The command that starts it, the words that follow it and the key. Also the name of the setting that it reads its key from, such as `WEATHER_API_KEY`. Also the address that it calls, such as `api.weather.example`. Catervas keeps the key outside the agent's computer. The program gets a stand-in, which Catervas replaces with the real key only on calls to that address. Catervas replaces it only in the headers of a call, so the program must send its key in a header, not in the address. |
| Another program inside the agent's computer | The command that starts it, such as `npx`, the words that follow it, such as `-y weather-mcp`, and any settings it reads, such as a key. Catervas keeps the settings inside the agent's computer, where the agent can read them. |

Catervas refuses a name that the agent already uses. In that case, choose another name or remove the old connector first. Catervas keeps names that begin with `catervas` for its own tools and refuses them too.

On the agent's **Skills** tab, **Add a skill** lists the ready-made skills, with a search box, and **Remove** removes one.

A change applies from the next time that the agent wakes. An agent that is awake continues as it was until it sleeps. It sleeps after a few minutes without work.

## Ready-made skills

Catervas comes with about three hundred ready-made skills. Most are copied from widely used open-source collections, each with its licence. A few are written for Catervas itself. The skills are grouped under headings such as these:

- Development
- Code review and security
- Design
- Product management
- Data and analysis
- Documents and writing
- Marketing and sales
- AI and machine learning
- Science and research.

Each agent has a **Skills** tab, laid out like its **Connectors** tab. At the top, **Switched on for …** lists the skills that the agent has. Each skill has **Switch off**, which removes this agent's copy and nothing else. Below it, **Add a skill** is the same directory as the Library, with only its skills. Search, or browse the rows and the categories, and press a skill to add it to this agent.

Skills that you wrote yourself are under the category **Made by you**. A skill that the agent has through its workspace says so, and you switch it off on the workspace's screen.

A skill change reaches the agent the next time it starts. While the agent runs, the tab offers **Restart now**.

### The four skills every agent starts with

Every agent starts with four of the ready-made skills already switched on: **pdf**, **docx**, **xlsx** and **pptx**. They teach the agent to read and change PDF, Word, Excel and PowerPoint files, such as the ones that you attach in the chat. Some agents were made before Catervas gave these skills. Such an agent gets them one time, the first time Catervas starts after an update of Catervas.

You can switch any of them off in the agent's **Skills** tab with **Switch off**, like any other skill. Then Catervas does not add it again. An agent whose program has no place for skills does not get them.

These skills use small Python programs, which the agent installs the first time that a skill needs them. A few tasks also need LibreOffice, a free office program. These tasks are:

- work on the older kinds `.doc`, `.xls` and `.ppt`
- recalculate an Excel workbook's formulas after a change
- change a Word or PowerPoint file into a PDF.

Catervas does not install LibreOffice for you. When a task needs LibreOffice and it is not there, the agent says so and tells you what to install.

### The Catervas guide, for Cato

An agent on Cato also gets the skill **Catervas guide** (`catervas-guide`). It tells Cato which Catervas tool fits each request. For example, a report becomes a page, a list becomes a spreadsheet, and a task becomes a card on the board. It also tells Cato how to use the workspace's knowledge pages. Agents on other programs do not get it.

Cato gets the guide when it is made, and an older Cato gets it at its next start. Each start brings the guide up to date with Catervas. If you switch it off, Catervas does not add it again.

## Writing your own skill

On the **Library** page, press **Add** and choose **A skill you write**. You can also press **Write a skill** at the end of the page. Then give the skill these parts:

- a name
- one sentence that says when to use it
- the instructions.

The agent reads that one sentence to decide whether the skill applies, so make it specific.
