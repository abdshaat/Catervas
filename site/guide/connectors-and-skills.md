---
title: "Connectors and skills for your agents"
description: How to ask an agent to connect a service such as Notion or Vercel with its own account, and how to give an agent skills from the library.
---

# Connectors and skills

A **connector** gives an agent an outside service to use, such as Notion, Vercel or a database. The agent program, for example Claude Code or Codex, makes the connection and keeps its sign-in. Catervas has no connectors of its own.

A **skill** is a set of written instructions that an agent can use when a task needs it. Catervas has a library of skills.

There are two ways to connect a service:

| Way | What it is | Accounts |
| --- | --- | --- |
| [Ask the agent](#connect-a-service) | The agent makes a connection of its own to the service | Each agent can use a different account of the same service |
| [Claude Connectors](#claude-connectors) or [ChatGPT Connectors](#chatgpt-connectors) | The services that you connected at claude.ai or chatgpt.com | Each connected account belongs to one workspace |

GitHub has its own button in each workspace. See [GitHub](/guide/github). For Gmail and Outlook, use one of the two ways in the table. See [Email](#email).

## Connect a service

You ask for the service in the chat, and the agent does the rest.

1. Open a new thread with the agent of the workspace.
2. Ask for the service, and name the account. For example: "Connect Notion with my account for this client."
3. Open the sign-in link that the agent gives you, in a browser on the computer that runs Catervas.
4. Check which account the page shows, and approve.
5. When the agent says that the connection works, open a new thread. The agent has the new tools there.

You find the same hint in the agent's **Settings**, under **Access**. **Services** there lists the names of the services that the agent connected, and opens the chat.

If your browser is on another device, such as a phone, the page after the sign-in does not open. Copy the address of that page and paste it in the chat. The agent then completes the sign-in. The address works one time only.

An agent can connect each service that has an MCP server. MCP (Model Context Protocol) is the common standard for extra tools for agents. The agent can also connect a program on your computer, such as a browser that it can drive.

Warning: Do not paste a password or a key in the chat. If a service gives only keys, ask the agent how to put the key in its own settings.

### Use a different account in each workspace

Each agent has a home folder of its own, and its program keeps the connections and their sign-ins there. So two workspaces can use the same service with two different accounts. Both workspaces can also use the same Claude or ChatGPT plan.

A service signs in the account that your browser uses at that moment. To connect the second workspace to a different account, follow these steps:

1. Sign out of the service in your browser, or open a private window.
2. Ask the agent of the second workspace to connect the service.
3. Open its sign-in link in that browser window.
4. Sign in with the account for that workspace.

A connection belongs to one agent. If a workspace has two agents, ask each of them to connect the service.

### Sign out of a service

Ask the agent in its chat to sign out of the service, or to remove the connection. The list under **Access**, **Services** then no longer names it. This changes only that agent. To end the access at the service too, remove the app in your account there.

### What the agent asks before it uses a service

The agent program decides when to ask you before it uses a connected service. The agent's mode and its **Safety** setting control this. See [Chat and approvals](/guide/chat-and-approvals).

### Connections from before 25 December 2026

Catervas had connectors of its own before that date. After the update, they do not work, and each agent that had one starts again one time.

- **The agent knows what it had.** It has a list with the names and addresses of its former connections, without keys or sign-ins. Ask it to connect the ones that you need again.
- **Some connectors have no direct replacement.** Catervas itself ran its connectors for Google Search Console, Google Calendar, Outlook Calendar and Slack. For calendars and Slack, use [Claude Connectors](#claude-connectors) or [ChatGPT Connectors](#chatgpt-connectors).
- **Jobs with connectors of their own lose them.** The job's agent must have the connection itself.
- **The old keys and sign-ins stay encrypted on your computer**, and nothing uses them. Catervas deletes them when you delete the agent or the workspace. To end the access before that, remove Catervas in your account at the service.

## Claude Connectors

An agent on Claude Code can use the connectors of your own Claude account. These are the services that you connect at claude.ai, such as Gmail, Google Calendar and Microsoft 365. They need no second setup in Catervas.

You need a Claude plan and an agent on Claude Code. The agent can run on this computer or in a container. An agent on Codex has [ChatGPT Connectors](#chatgpt-connectors) in its place.

### Give an agent your Claude connectors

1. Open the agent, then its **Claude Connectors** tab.
2. Press **Sign in to Claude**. Anthropic's page opens in a new tab.
3. Sign in there and approve. The tab in Catervas then shows your account.
4. Under **Popular with Claude**, press a service. Its own page at claude.ai opens.
5. Connect the service there.
6. Return to Catervas. The service that you connected is now on for this agent.

**Popular with Claude** shows the services that people use most with Claude and that your account does not have yet. **Show all** lists more than sixty. For every other service, press **Add more connectors from Claude** at the end of the list, or **Add from Claude** at the top. Claude's whole directory then opens.

If your browser is on another computer than Catervas, press **Get a code from Claude**. Then paste the code in the box.

### Choose what the agent can use

Every connector of your Claude account is off at first. Switch on the ones that this agent needs. After you switch a connector on or off, the agent does not start again. Each conversation takes the change with its next message. A reply that the agent writes at that moment ends first with the connectors that it began with. A conversation with a command in the background takes the change when that command has ended. A conversation in which Claude Code set itself a repeated task, for example a check each hour, keeps the connectors that it began with while that task lasts. To give such a conversation the change, restart the agent. If the agent thinks with another key at that moment, it moves to your Claude plan with the same change. There is one exception. While your Claude plan rests at its limit, a switch that leaves a connector on starts the agent again when its work has ended.

- **While a connector is on, the agent thinks with your Claude plan** before the other keys in its Model center. If the plan reaches its limit, the agent moves to the next key, and the connectors pause until the limit ends.
- **Claude Code asks you before it uses a connector**, unless the agent's mode or approvals let it act alone.
- **The plugins and skills of your Claude account stay out.** Only connectors reach the agent.
- **Claude Code keeps the sign-in** in the agent's own folder on this computer. Catervas reads your email address, your plan and the names of your connectors, and not the sign-in. It asks for these names when you open the list of connectors and when you come back to it.
- **To show the address of a Gmail account**, Catervas looks at one conversation with an email that you sent, and keeps only the sender's address. It does this for each Gmail account that is on. If your Claude account has two or more, it does this for each of them, so that you can tell them apart. It does this without a model. If you use Gmail with several addresses, it shows the one of that email.

### Remove a connector from the list

Press the bin at the end of the connector's row. The connector leaves the list of this agent, and the agent cannot use it. Other agents keep it.

To bring it back, open **removed connectors** under the list and press **Put back**. It is off until you switch it on.

The connector is still in your Claude account, because Catervas cannot delete it there. To delete it there too, use the page of your connectors at claude.ai.

### Give each workspace its own Google account

You can sign in to the same Claude account in several workspaces. A connected account still belongs to one workspace only. When one workspace has your Gmail on, the others show **Used by** and the name of that workspace, and cannot switch it on.

To give the second workspace its own Gmail, follow these steps:

1. Open the agent of the second workspace, then its **Claude Connectors** tab.
2. Beside Gmail, press **Connect another account**. The page of your connectors at claude.ai opens.
3. Open **Gmail** there, and press **Add another account**.
4. Sign in with the Google account for this workspace.
5. Return to Catervas. The new account is now on for this workspace. The first workspace keeps its own.

Both accounts show in a box inside **Gmail**. Each row has the Gmail logo, the email address of the account and the words **Gmail account**, so that an account does not look like a separate connector. The row of an account that another workspace uses names that workspace. A mailbox with no sent email shows only the name of the workspace. So do Google Calendar and Google Drive. If Catervas says that nothing new came from claude.ai, the sign-in there is not complete, or claude.ai is open with another Claude account.

Claude can hold several accounts of Gmail, Google Calendar and Google Drive. This is a beta feature of Claude for the Free, Pro and Max plans. Of every other service, Claude holds one account. For many of those, such as Notion, the tab offers a button with **Ask** and the name of the agent. A new thread then opens, and the agent makes [a connection of its own](#connect-a-service).

Claude can name a second account with extra letters, such as "Gmail 1f2e3d4c". You see such a name only for an account that no workspace uses yet. Catervas goes by the account itself and not by its name, so each workspace keeps the account that you gave it.

If you signed the agent in to Claude already, for example in its chat, the tab shows your connectors at once. **Sign out** in the same tab removes the sign-in and every choice, and the agent loses that Claude plan too. To disconnect a service itself, use claude.ai.

## ChatGPT Connectors

An agent on Codex can use the connectors and skills of your own ChatGPT account. A connector is a service that you connect at chatgpt.com, such as Gmail, Google Drive or Slack. ChatGPT keeps skills in plugins, which you install at chatgpt.com. None of them needs a second setup in Catervas.

You need a ChatGPT plan and an agent that runs on this computer, in a workspace. OpenAI decides which connectors and plugins your plan has.

### Give an agent your ChatGPT connectors and skills

1. Open the agent, then its **ChatGPT Connectors** tab.
2. Press **Sign in with ChatGPT**. OpenAI's page opens in a new tab.
3. Sign in there and approve. The tab in Catervas then shows your account.
4. Under **Popular with ChatGPT**, press a service. Its own page at chatgpt.com opens.
5. Connect the service there.
6. Return to Catervas. The service that you connected is now on for this agent.

For every other service, and for plugins with skills, press **Add from ChatGPT**. ChatGPT's whole directory then opens. What you add there from this tab is on for this agent when you return.

If the agent has a ChatGPT plan already, for example from its chat, the tab shows your account at once.

### Choose what the agent can use

**Your connectors and skills** lists what you added in ChatGPT, with one switch each. A service such as Linear can bring a connector and skills. Its one switch is for both. **Comes with ChatGPT**, at the end, holds the tools that ChatGPT gives to everyone, such as Sites.

Everything is off at first. Switch on what this agent needs. A connector of one ChatGPT account belongs to one workspace only. Another workspace on the same account shows **Used by** and the name of that workspace. For a separate connector, sign in there with another ChatGPT account. After a change, the agent starts again and its task carries on.

- **Before this tab existed, a Codex agent on a ChatGPT plan had every connector and plugin of that account.** Now it has none until you switch one on.
- **While something is on, the agent thinks with this ChatGPT plan first.** If the plan reaches its limit, the agent goes on with its next plan, without these connectors and skills. If an agent has two ChatGPT plans, the tab shows the first one. A second plan has [a risk for your account](./signing-in.md#risks-for-your-account).
- **Codex asks you before it changes or sends something with a connector**, unless the agent's mode or approvals let it act alone. It can read without a question.
- **Skills that you wrote in ChatGPT itself, outside a plugin, do not come along.** OpenAI keeps those apart from Codex.
- **To read the list, Catervas asks the installed Codex.** No model is used for that.

**Sign out** in the same tab removes the plan from the agent, with every choice. To disconnect a service itself, use chatgpt.com.

## Email

Catervas has no email connection of its own. For Gmail or Outlook, use the connector of your Claude or ChatGPT account:

- For a Claude Code agent, see [Claude Connectors](#claude-connectors).
- For a Codex agent, see [ChatGPT Connectors](#chatgpt-connectors).

The agent's mode and its **Safety** setting control when the agent asks you before it uses the connector.

### If you used Personal email

Catervas had its own connection to Gmail and Outlook, with the name **Personal email**, until 27 December 2026. When Catervas starts for the first time without it, it does these things:

- It deletes the Gmail and Outlook sign-ins from this computer.
- It deletes the emails that an agent wrote and that you did not send yet. You can still read their texts in the chat.
- It leaves your mailbox as it is. Drafts that are already in your mailbox stay there.

To end the access at Google or Microsoft too, remove Catervas from the connected apps in your account there.

## Finding skills in Catervas Skills

Every skill is on the **Catervas Skills** page. Open it from **Catervas Skills** at the foot of the sidebar. At the top are a search box and a **Write a skill** button to add your own. Below them come these parts:

- **Yours**, with what you added yourself
- the **Ready-made sets**
- four rows, laid out in two columns.

The four rows are:

- **Most used**: what the agents and workspaces on this Catervas got most often. While they got little, the row shows a few good places to start, and says so.
- **Trending**: a hand-picked list for the work that people most often give agents now.
- **New**: what Catervas Skills got most recently. **Show all** at the end of its heading lists every recent addition.
- **Categories**: every skill, sorted by what it is for. Press a category to see everything in it, and **Back to Catervas Skills** to return.

The search box searches every skill, by name or by what you need, for example "invoices".

## Adding a skill to your agents

Press a skill. It opens on a card with its files. Press **Add to an agent** there to see the current workspace and its agents. Each one shows **Added** if it has the skill already, and an **Add** button if it does not. When you add a skill to a workspace, every agent in it gets the skill.

To give a skill to an agent elsewhere, choose that workspace first. You can also add a skill from the agent's **Skills** tab.

Catervas keeps a shared shelf of the skills that people added. Nothing on the shelf applies to every agent. A skill always goes to one agent or one workspace, which then has its own copy. So a skill stays with an agent even if someone later removes it from the shelf.

What you added yourself is under **Yours**, with the agents of the current workspace that got it. To give it to another agent, press it or the **⋯** button at the end of its row. You can also remove it from the shelf there.

## Ready-made sets for one kind of work

A ready-made set is a group of skills chosen for one kind of work. With a ready-made set, a new agent is ready for that work, and you do not choose the skills one by one. There are five: **Marketing**, **Software development**, **Writing**, **Research** and **Accounting**. They are near the top of the **Catervas Skills** page, each with a logo of its own. Press one to see what it holds.

Choose an agent from the current workspace. You see every skill in the set as a tick box. The ones that every agent of that kind needs are ticked already. The others are marked optional. Untick anything that you do not want, or start with **Select none**. Then press **Add**.

The agent then gets its own copy of each skill that you ticked. What it has already, as its own or from its workspace, stays as it was.

A few lines go at the end of the agent's instructions. They say what the agent is for, and which skill to open for which kind of work. They name only skills that the agent has. The window shows the lines before you press **Add**. An agent that runs uses the new skills from its next message. The new lines apply in each new thread. You can change these lines in the agent's settings. If you add the same ready-made set again, Catervas does not write the lines twice.

The **Accounting** ready-made set is made for firms that sell their people's time, such as agencies and consultancies. Its agent does these tasks:

- runs the billing, the month-end close and the chasing of late invoices
- calculates which clients and projects make money
- forecasts cash.

Before its first piece of work, it asks which country the business is in, which service keeps the books and how each client is billed.

It prepares invoices, reminders and payments as drafts. It never sends, pays or files anything without your approval. It is not an accountant, so it passes tax questions to yours with the figures ready. Until you ask it to connect the service that keeps your books, it works from files that you export, such as bank statements and time reports.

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

Each agent has a **Skills** tab. At the top, **Switched on for …** lists the skills that the agent has.

If the agent has more than six skills, use **Next** and **Previous** to see six at a time. Choose **View all included skills** above the list to see every skill, including those from the workspace. **Back to pages** returns you to the same page.

**Switch off** removes the agent's own copy of a skill. To remove a shared skill, change the skill in the workspace.

Below the list, **Add a skill** is the same directory as Catervas Skills. Search, or browse the rows and the categories, and press a skill to add it to this agent. **Write your own skill** opens an empty skill. When you save it, this agent gets it.

Skills that you wrote yourself are under the category **Made by you**. A skill that the agent has through its workspace says so, and you switch it off on the workspace's screen.

### Read a skill before you use it

Press any skill to open its card, in the **Skills** tab, in Catervas Skills or in a workspace's list. The files of the skill are on the left. The open file is on the right. The card starts with `SKILL.md`, the instructions that the agent reads.

- Press a file to read it. A link in a text to another file of the skill opens that file. If the skill does not hold the file, only the words of the link show.
- The card shows texts, programs and pictures. For another kind of file, such as a font or a sound, it shows only the kind and the size.
- The up and down arrow keys move through the files. **Esc** closes the card.

### Skills that an agent made

An agent can make a skill of its own. The skill is a folder in the agent's home folder, and the agent can use it at once. **Skills** shows such skills first, under the agent's name. They are always on.

Only that agent has the skill until you share it. There are two ways to share it:

- Press **Share** beside the skill.
- Ask the agent to add it to Catervas Skills.

The skill is then under **Yours** in Catervas Skills, with all its files and the name of the agent that made it. Give it to another agent from there. No agent gets it by itself.

If the agent changes its skill later, the button says **Update**. Press it to put the newer skill in place of the shared one. An agent cannot do this itself. Agents that already have the skill keep their copy.

Catervas does not share a skill in these cases:

- It has the name of a ready-made skill, or of another shared skill.
- It has no description at the top of `SKILL.md`.
- It holds a `.env` file, because such a file usually keeps keys.
- It is larger than 25 MB, or it holds more than 500 files.

Warning: Read a skill before you give it to an agent of another project. It can hold names or addresses from the project where it was made.

To delete an agent's own skill, open its card and press **Delete**. A shared copy stays.

### When a change to a skill takes effect

A new skill reaches the agent at once, also while it runs. You do not have to restart the agent. The agent uses the skill from its next message, in open threads too. If you added another skill a moment before, it can take about 10 seconds more.

When you take a skill away while the agent works, the skill leaves when that work ends. The work possibly still needs its files.

With Gemini, the `/` menu of an open thread does not show a new skill. The agent knows the skill all the same, and a new thread shows it in the menu.

If Catervas cannot bring a skill to a running agent, a line above each page of the agent says that the change waits, and offers **Restart now**.

### The four skills every agent starts with

Every agent starts with four of the ready-made skills already switched on: **pdf**, **docx**, **xlsx** and **pptx**. They teach the agent to read and change PDF, Word, Excel and PowerPoint files, such as the ones that you attach in the chat. Some agents were made before Catervas gave these skills. Such an agent gets them one time, the first time Catervas starts after an update of Catervas.

You can switch any of them off in the agent's **Skills** tab with **Switch off**, like any other skill. Then Catervas does not add it again. An agent whose program has no place for skills does not get them.

These skills use small Python programs, which the agent installs the first time that a skill needs them. A few tasks also need LibreOffice, a free office program. These tasks are:

- work on the older kinds `.doc`, `.xls` and `.ppt`
- recalculate an Excel workbook's formulas after a change
- change a Word or PowerPoint file into a PDF.

Catervas does not install LibreOffice for you. When a task needs LibreOffice and it is not there, the agent says so and tells you what to install.

## Writing your own skill

On the **Catervas Skills** page, press **Write a skill**. To give the skill to one agent at once, press **Write your own skill** in the **Skills** tab of that agent. Then give the skill these parts:

- a name, in your own words. Catervas writes it in small letters with dashes, such as `code-review`
- one sentence that says when to use it
- the instructions.

The agent reads that one sentence to decide whether the skill applies, so make it specific.
