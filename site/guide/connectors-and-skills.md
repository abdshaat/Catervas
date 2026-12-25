# Connectors and skills

A **connector** gives an agent an outside service or a local program to use, such as Notion, a database or a web browser. A **skill** is a set of written instructions that an agent can use when a task needs it.

## Finding them in Catervas Skills & Connectors

Every connector and skill is on the **Catervas Skills & Connectors** page. Open it from **Catervas Skills & Connectors** at the foot of the sidebar. At the top are a search box, a switch for **All**, **Connectors** or **Skills**, and an **Add** button to add your own. Below them come these parts:

- **Yours**, with what you added yourself
- the **Ready-made sets**
- four rows, laid out in two columns.

The four rows are:

- **Most used**: what the agents and workspaces on this Catervas got most often. While they got little, the row shows a few good places to start, and says so.
- **Trending**: a hand-picked list for the work that people most often give agents now.
- **New**: what Catervas Skills & Connectors got most recently. **Show all** at the end of its heading lists every recent addition.
- **Categories**: every connector and skill, sorted by what it is for. Each category has its own symbol. Examples are APIs and automation, Finance and legal, Sales and marketing, Servers and cloud, and Notes and memory. Press a category to see everything in it, and **Back to Catervas Skills & Connectors** to return.

The search box searches every connector and skill at once, by name or by what you need, for example "payments". The switch beside it limits the search and every row to connectors only or skills only.

The same rows, without **Yours** and the ready-made sets, are also at the bottom of **Home**, under **Connectors and skills**.

## Adding one to your agents

Press any entry. The entry opens and shows these items:

- what the connector or skill does
- how it signs in, or whether it needs a key
- where it comes from
- a list of agents and workspaces.

The list shows only the current workspace and its agents. To give a connector or skill to an agent elsewhere, choose that workspace first.

A skill opens on a card with its files. There, press **Add to an agent** to see this list.

Each agent or workspace shows **Added** if it has the entry already, and an **Add** button if it does not. Press **Add** next to each agent that you want to have it.

A connector that signs in through the browser says **Add and sign in**. The service's sign-in page opens in a new tab, one agent at a time. The reason is that a browser lets one press open only one new tab. A connector that needs a key asks for it on that agent's row. When you add a whole workspace, every agent in it gets the connector or skill.

## The shelf, and each agent's own copy

Behind the directory, Catervas keeps a shared shelf of what people added. Nothing on the shelf applies to every agent. A connector or skill always goes to one agent or one workspace, which then has its own copy.

Because of these copies, two agents can use the same service with two different accounts. Also, a skill stays with an agent even if someone later removes it from the shelf.

You can also give a connector or skill from the agent itself, not only from Catervas Skills & Connectors:

- a connector in its **Connectors** tab. Its **Settings**, under **Access**, name its connectors, and **Open the Connectors tab** leads there.
- a skill in its **Skills** tab.

The agent's **Connectors** tab is laid out like the directory on Home. At the top, **Connected to** lists the connectors that the agent has. Each connector shows what it does, its category and whether it is ready:

- **Ready**
- **Signed in**
- **Not signed in yet**, with a **Connect** button
- **Needs a key before it can be used**, with a place to paste the key.

The connectors that the agent has from its workspace say so, and you change them on the workspace's screen. Below, **Add a connector** shows the same rows and categories as the directory, with a search box, but only connectors. A row says **Added** when the agent already has that connector. Press one to read about it and add it to this agent.

What you added yourself is listed under **Yours** at the top of Catervas Skills & Connectors, with the agents and workspaces that got each one. For skills, **Yours** shows only the current workspace and its agents. To give one to another agent, press it or the **⋯** button at the end of its row. You can also remove it from the shelf there.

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

If the card does not change, press **I signed in**. Press **Not now** to tell the agent that you do not want to sign in yet.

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

The sign-in goes through catervas.com, or through an app of your own with Slack. See [Signing in to Microsoft, Google, Slack and GitHub](/guide/own-apps). This connector is separate from a talk with an agent through Slack. That talk uses a Slack app of your own, and it has its own page in this guide, **Slack**.

### Google Search Console

The **Google Search Console** connector lets your agents read how your sites show in Google Search. An agent can read these items:

- the sites that your Google account can see in Search Console
- the searches, pages, countries and devices that brought people to a site, with clicks, impressions, click rate and position, for any days
- the sitemaps of a site, and when Google last read each one
- Google's check of one page: whether the page is in Google's index, and why not.

The agent can ask for every number that Search Console has. Catervas sets no limit of its own. The connector only reads. It cannot change anything in Search Console.

Add the connector to the workspace, not to one agent. Then press **Connect** on the workspace's screen and sign in with your Google account. Every agent of the workspace uses this one sign-in. The sign-in goes through catervas.com, or through an app of your own with Google. See [Signing in to Microsoft, Google, Slack and GitHub](/guide/own-apps).

If your workspace was connected to Google Search Console for the Visibility app, which left Catervas on 13 December 2026, you do not sign in again. When Catervas starts, it gives the workspace the connector with that sign-in. The jobs that belonged to Visibility stay on the **Schedule**, switched off and given to the workspace's first agent, with a note. Check their steps before you switch one on.

### Personal email

Open **Catervas Skills & Connectors → Personal email** in the workspace you want to use. The list shows only chat agents in that workspace. Each connection belongs to one agent in one workspace. Only a workspace without other people or open invitations can use email.

1. Open Catervas on the computer that runs it.
2. Choose **Gmail** or **Outlook**.
3. Check the workspace and agent.
4. Follow the instructions for your provider below.

If Catervas cannot reach email setup, check which copy of Catervas you started. A new build can replace the dashboard while the previous service still runs. For a development copy, run `pnpm build` in the project folder. Stop the previous service with `node packages/cli/dist/main.js stop`. Start the new service with `node packages/cli/dist/main.js start`. Open **Personal email** again.

Warning: Keep your client secret out of chat. Enter it only in the **Client secret** field.

#### Two ways to connect

When Catervas offers Catervas's own email app, the setup first asks how you want to connect:

- **Sign in to Catervas** uses Catervas's own app. You press one button and approve on Microsoft's or Google's page. This way needs an optional [Catervas account](/guide/catervas-account), and limits apply to each account. If you have no account yet, **Sign in to Catervas** opens the sign-in, and the setup continues after you link this computer.
- **Use your own app** shows the numbered steps below. Your email never passes through catervas.com.

Only the owner of the computer can use the first way. Where Catervas does not offer its own app, for example for Gmail today, the setup shows the numbered steps at once.

With either way, your email goes directly between this computer and Microsoft or Google. With Catervas's app, catervas.com renews the sign-in about once an hour while an agent uses the mailbox. It keeps no email and no sign-in.

#### Connect Gmail

1. Select **Open Google Cloud**. Choose the account that owns your mailbox.
2. Choose a personal project or create one.
3. Select **Desktop app** and enter **Catervas**.
4. Check **Use this client for an AI-powered agent**.
5. Review the terms. If you agree, select **Continue**.
6. In Catervas, select **I have my details**.
7. Copy **Client ID** and **Client Secret** into their matching fields.
8. Select **Check details**.
9. Review the data notice and select **Continue with Google**.
10. Choose the same account. If you agree to the requested permissions, select **Allow**.
11. Return to Catervas and check the email address.

[Google’s personal setup guide](https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server) explains project access. If Google blocks project creation, choose an existing personal project or ask your administrator.

#### Connect Outlook

You need permission to register an app in a Microsoft Entra directory. An Outlook.com address alone does not give you that permission.

1. Select **Open Microsoft Entra** and choose your directory.
2. Open **Entra ID → App registrations → New registration**.
3. Enter **Catervas Mail**.
4. For Outlook.com, select **Personal Microsoft accounts only**. For work or school, select **Single tenant only**.
5. Select **Register**. In Catervas, select **I registered the app**.
6. In Microsoft Entra, open **Authentication → Add a platform → Mobile and desktop applications**.
7. Enter `http://localhost` and select **Configure**.
8. Open **API permissions → Add a permission → Microsoft Graph → Delegated permissions**.
9. Select **Mail.Read** and **User.Read**. Select **Add permissions**.
10. Open **Overview**. In Catervas, select **I have my details**.
11. Choose your account type and copy **Application (client) ID** into Catervas.
12. For work or school, also copy **Directory (tenant) ID**.
13. Select **Check details**. Review the data notice.
14. Select **Continue with Microsoft**. Choose your account and review the permissions.
15. If you agree, select **Accept**. Return to Catervas and check the email address.

If **New registration** is missing, check [Microsoft’s registration requirements](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app). Ask your administrator for access if necessary. Outlook needs no client secret.

#### Read, draft and send

Select **Return to chat**. Try “Find the latest email from Kim and write a reply.” The reply is in draft until you send it.

Before the agent searches or reads, a card in the chat asks you one time. The card shows the mailbox and what the agent looks for. You can go on writing while it waits.

- **Allow** lets the agent do this one search or read.
- **Allow reading in this chat** lets the agent search and read in this chat without another question. It ends when you disconnect the account or restart Catervas. Another chat asks again.
- **Don't allow** stops the action.

If you do not answer within 45 seconds, the agent ends its reply and the card stays. After you allow it, the agent goes on by itself.

The agent never sends an email by itself. What you see depends on how many emails you ask for.

**One email.** A card at the end of the chat shows the email:

1. Check the recipients, the subject and the text.
2. To change it, select **Edit**, or tell the agent what to change.
3. Select **Send**. If you do not want the email, select **Discard** two times.

If the mailbox does not allow sending yet, the card shows **Allow sending**. Select it one time, and allow it on the page of Google or Microsoft. For Outlook with an app of your own, add **Mail.Send** to the delegated permissions if your organisation requires it.

While you change an email on its card, the agent cannot replace it, and **Send all** waits until you save or cancel. If an email changed after your page showed it, Catervas does not send it. It shows you the new text first.

If you delete a thread, the emails that wait in it are deleted too.

**Several emails.** The agent puts them into the **Drafts** folder of your own mailbox and tells you how many are there. You see no card for each email. Open Outlook or Gmail, then read and send them there.

If the agent does not know the address of a person, it still saves the email, with no recipient. The agent tells you how many emails have no address. Add the address in Outlook or Gmail before you send the email. If the email is on a card in the chat, select **Add the address**.

The first time, a card asks you to allow drafts:

1. Select **Allow drafts…**.
2. On the page of Google or Microsoft, allow the access. Catervas then puts the emails into your drafts by itself.

Note: Microsoft and Google have no permission for drafts only. Microsoft's page says that Catervas can read and change your email. Google's page says that it can manage drafts and send emails. Catervas uses this permission only to add drafts. If you do not want to give it, select **Show them here instead**. You can then read and send the emails in the chat. For Outlook with an app of your own, add **Mail.ReadWrite** to the delegated permissions if your organisation requires it.

Emails that wait in the chat stay when you stop the agent, restart Catervas or connect the mailbox again.

If you are in another place in Catervas, a question or a draft counts under **Waiting on you**. Select **Review in the chat** to see it. Discord and Slack only say that something waits, and show nothing of the email.

If a provider blocks an action, check the permissions. If the send result is uncertain, check **Sent** before another attempt.

#### Remove access

1. Open **Catervas Skills & Connectors → Personal email** and choose the provider and agent.
2. Select **Disconnect**.
3. To revoke provider access too, remove the app in your Google or Microsoft account.

Catervas stores sign-in details on this computer. Your model provider can receive mail text. Disconnect does not delete past chat replies. Anyone who joins the workspace later can see its chat history. Only use this feature for mail that you can share with that model provider.

### Former workspace mailbox

The former Outlook mailbox, domain mail and jobs that started on receipt of email remain unavailable. Personal connections do not restore previous mail or sign-ins.

When Catervas first starts after the removal of the former mailbox, it does these things:

- It deletes the email that it kept for your own domains, the record of what agents did with the mailbox, and the emails that waited for your yes, with their cards.
- It forgets the Microsoft sign-in of the Outlook mailbox and the Cloudflare sign-in of your domains. Your email stays in Outlook and in your other mail services.
- It switches off each job that woke when an email arrived. Such a job keeps its steps and gets a note. It has no time to wake until you give it a schedule or a pull request comment.

Caution: If you added a domain for email in Catervas, remove its alias rules in your own Cloudflare account. Catervas does not change your Cloudflare account, and mail to those addresses now goes back to its sender.

## Claude Connectors

An agent on Claude Code can also use the connectors of your own Claude account. These are the services that you connect at claude.ai, such as Gmail, Google Calendar and Microsoft 365. They need no second setup in Catervas.

You need a Claude plan and an agent that runs on this computer. An agent in a container does not have this tab. An agent on Codex has [ChatGPT Connectors](#chatgpt-connectors) in its place.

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

Every connector of your Claude account is off at first. Switch on the ones that this agent needs. After you switch a connector on or off, the agent starts again and its task carries on.

- **While a connector is on, the agent thinks with your Claude plan** before the other keys in its Model center. If the plan reaches its limit, the agent moves to the next key, and the connectors pause until the limit ends.
- **The levels of access do not cover these connectors.** Claude Code asks you before it uses one, unless the agent's mode or approvals let it act alone.
- **The plugins and skills of your Claude account stay out.** Only connectors reach the agent.
- **Claude Code keeps the sign-in** in the agent's own folder on this computer. Catervas reads your email address, your plan and the names of your connectors, and not the sign-in.
- **To show the address of a Gmail account**, Catervas looks at one conversation with an email that you sent, and keeps only the sender's address. It does this without a model. If you use Gmail with several addresses, it shows the one of that email.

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

Claude can hold several accounts of Gmail, Google Calendar and Google Drive. This is a beta feature of Claude for the Free, Pro and Max plans. Of every other service, Claude holds one account. For many of those, such as Notion, the tab offers **Connect in Catervas**. Catervas's own connector then has a separate sign-in for that agent.

Claude can name a second account with extra letters, such as "Gmail 1f2e3d4c". You see such a name only for an account that no workspace uses yet. Catervas goes by the account itself and not by its name, so each workspace keeps the account that you gave it.

If you signed the agent in to Claude already, for example in its chat, the tab shows your connectors at once. **Sign out** in the same tab removes the sign-in and every choice, and the agent loses that Claude plan too. To disconnect a service itself, use claude.ai.

## ChatGPT Connectors

An agent on Codex can also use the connectors and skills of your own ChatGPT account. A connector is a service that you connect at chatgpt.com, such as Gmail, Google Drive or Slack. ChatGPT keeps skills in plugins, which you install at chatgpt.com. None of them needs a second setup in Catervas.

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
- **While something is on, the agent thinks with this ChatGPT plan first.** If the plan reaches its limit, the agent goes on with its next plan, without these connectors and skills. If an agent has two ChatGPT plans, the tab shows the first one.
- **The levels of access do not cover these connectors.** Codex asks you before it changes or sends something with one, unless the agent's mode or approvals let it act alone. It can read without a question.
- **Skills that you wrote in ChatGPT itself, outside a plugin, do not come along.** OpenAI keeps those apart from Codex.
- **To read the list, Catervas asks the installed Codex.** No model is used for that.

**Sign out** in the same tab removes the plan from the agent, with every choice. To disconnect a service itself, use chatgpt.com.

## The list of well-known services

Catervas Skills & Connectors holds about 150 connectors. Each entry shows the service's logo. Most sign in through the browser, so you type no address and no key. A few need no sign-in at all. Some are programs that run on your computer, such as a browser that the agent can drive. A card says when a connector needs a key, needs a paid plan, or runs on your computer.

Some examples: Notion, Linear, Jira and Confluence, Basecamp, Vercel, Cloudflare, Supabase, Stripe, Sentry, PostHog, GitLab, Zapier, Hugging Face, Wolfram, Context7 and Playwright.

Each program comes from its publisher the first time that an agent uses it. Most programs run with `npx`, which comes with Node.js. A few run with `uvx`, which needs [uv](https://docs.astral.sh/uv/) installed.

Playwright brings its own browser. You do not need Google Chrome. The first time that an agent starts Playwright, Catervas downloads the browser in the background. The browser needs about 700 MB of disk space, and the download takes about a minute. If the agent tries to open a page during the download, Playwright says that the browser is not installed. A second try after the download works.

ElevenLabs signs in through the browser since December 2026. Before that, it was a program with a key, and ElevenLabs no longer maintains that program. An agent that has the old program keeps it. To change to the new connector, remove ElevenLabs from the agent, then add it again and sign in. What the agent makes there uses the credits of your ElevenLabs account.

## Connectors that need a key

Some services only give keys. For those services, Catervas asks for the key when you add the connector to an agent. Catervas keeps keys encrypted and never shows a key again after you save it. For a service on the internet, the agent never gets the key. Catervas adds the key to each call that the agent makes. For a program on your computer, Catervas gives the key only to the program of the agent that it belongs to.

## Levels of access

A connector often has many tools, and they do very different things. For example, reading a mail is not the same as sending one. So Catervas sorts each connector's tools into categories, such as "Read" and "Send or publish". For each category, you choose one of three levels:

| Level | What happens |
| --- | --- |
| Denied | The agent never uses these tools. Catervas does not offer them to the agent. If the agent tries one anyway, Catervas refuses it and tells the agent that you did not allow it. |
| Ask | The agent stops and asks you first, on **Waiting on you** and in the chat. If the agent is connected to Discord or Slack, the question also arrives there with buttons. You can allow the use once, refuse it, or always allow that category for this agent. |
| Always allow | The agent uses these tools with no question. |

Catervas does this check itself, outside the agent program. So the levels apply in the same way to every agent program, such as Claude Code and Codex.

To set the levels for one agent, follow these steps:

1. Open the agent's **Settings**.
2. Open **Access**.
3. In **Levels of access**, press a connector to see its categories.
4. Press **Denied**, **Ask** or **Always allow** beside a category.

Each connector's row has a sentence that says what the agent may do with it, for example "Goes ahead by itself with Read. Asks before Other." Catervas learns a connector's tools the first time the agent uses it. Until then, the connector has no row, and one line under the list names it.

A change counts at once. You do not need to save it or restart the agent. **Set every category at once** changes all the categories of a connector together. Before it makes a connector looser, it asks you and names what will change.

A new connector starts with its reading tools at **Always allow** and all its other tools at **Ask**. Nothing starts at **Denied**. Connectors that your agents had before this feature start in the same way. As a result, those agents now ask before they write, send or delete with a connector. To tell you about this change, a blue note appears one time. It shows on the workspace's **Home** until you close it, and on the **Access** screen the first time that you open it. Your browser remembers that you saw the note.

Under each category, the number of tools opens the list of its tools. Each tool shows its name in words, the name that the service gives it, and what the service says it does. There, you can move a tool to another category of the same connector. A tool that you move stays where you put it when Catervas is updated.

A service can say which of its tools only read and which can delete. A tool that the service does not describe goes to **Other**, at **Ask**. When the name of such a tool says that it only reads, for example `read_wiki_contents` or `list_files`, the tool goes to **Read by name** instead. **Read by name** also starts at **Ask**, because only the name says that the tool reads. Press **Always allow** there to let the agent use these tools with no question. If you set **Other** to **Denied** before, **Read by name** stays at **Denied** until you choose a level for it. When a service adds a tool after Catervas first saw its list, the connector's row shows the mark **new tool** until you open the list.

For a connector that the whole workspace has, set its levels in the workspace's settings. These levels apply to every agent in the workspace. An agent can also have its own level for a category, which wins over the workspace's level. In that case, the agent's screen says that its level is different from the workspace's level. **Use the workspace's level** puts it back.

A job can also stop at a category at **Ask**. Then its run waits on **Waiting on you** until you answer. After the first run that waits, the job's screen shows a line under **Runs as**, for example: "This job needs Send mail in Gmail, which is at Ask, so a run waits for you there." **Change the level** opens the agent's levels. The line goes away when the category is no longer at **Ask**.

An agent with the Safety setting **Allow everything** never asks about connector tools. A category at **Ask** runs as if it were at **Always allow**. A category at **Denied** still refuses.

## Adding your own connector

On the **Catervas Skills & Connectors** page, press **Add** and choose **A connector by its address**. You can also press **Add a connector** in the box at the end of the page. The connector shows under **Yours**, and in the directory under **Made by you**.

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

A ready-made set is a group of connectors and skills chosen for one kind of work. With a ready-made set, a new agent is ready for that work, and you do not choose twenty cards by hand. There are five: **Marketing**, **Software development**, **Writing**, **Research** and **Accounting**. They are near the top of the **Catervas Skills & Connectors** page, each with a logo of its own. Press one to see what it holds.

Press one and choose an agent from the current workspace. You see every connector and skill in the set as a tick box. The ones that every agent of that kind needs are ticked already. Each of them works at once, with no sign-in and no account. The others are marked optional, because they depend on the services that you use.

For example, a business whose website is on Webflow does not want WordPress. An optional service that needs your own account says so under its name. Untick anything that you do not want and press **Add**.

The agent then gets its own copy of each part that you ticked, exactly as if you pressed Add on each card. What it can already use, as its own or from its workspace, stays as it was. As a result, a connector that the workspace signed in to keeps its sign-in.

A few lines go at the end of the agent's instructions. They say what the agent is for, and which skill to open for which kind of work. You can change these lines in the agent's settings. If you add the same ready-made set again, Catervas does not write the lines twice.

If you tick a connector that signs in through the browser, Catervas adds it without a sign-in. Sign in to it on the agent's **Connectors** tab. Until then, the connector stays unused. You cannot tick a connector that needs a key in a ready-made set. Add such a connector from its own entry in Catervas Skills & Connectors. Many of the services, such as Canva, Replicate and Semrush, need an account of your own, and some are paid.

The **Accounting** ready-made set is made for firms that sell their people's time, such as agencies and consultancies. Its agent does these tasks:

- runs the billing, the month-end close and the chasing of late invoices
- calculates which clients and projects make money
- forecasts cash.

Before its first piece of work, it asks which country the business is in, which service keeps the books and how each client is billed.

It prepares invoices, reminders and payments as drafts. It never sends, pays or files anything without your approval. It is not an accountant, so it passes tax questions to yours with the figures ready. Until you connect a service such as Harvest or QuickBooks Online, it works from files that you export, such as bank statements and time reports. QuickBooks Online needs an app of your own on Intuit's developer site. So you add it from its own card with its keys.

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

Each agent has a **Skills** tab, laid out like its **Connectors** tab. At the top, **Switched on for …** lists the skills that the agent has.

If the agent has more than six skills, use **Next** and **Previous** to see six at a time. Choose **View all included skills** above the list to see every skill, including those from the workspace. **Back to pages** returns you to the same page.

**Switch off** removes the agent's own copy of a skill. To remove a shared skill, change the skill in the workspace.

Below the list, **Add a skill** is the same directory as Catervas Skills & Connectors, with only its skills. Search, or browse the rows and the categories, and press a skill to add it to this agent.

Skills that you wrote yourself are under the category **Made by you**. A skill that the agent has through its workspace says so, and you switch it off on the workspace's screen.

### Read a skill before you use it

Press any skill to open its card, in the **Skills** tab, in Catervas Skills & Connectors or in a workspace's list. The files of the skill are on the left. The open file is on the right. The card starts with `SKILL.md`, the instructions that the agent reads.

- Press a file to read it. A link in a text to another file of the skill opens that file.
- The card shows texts, programs and pictures. For another kind of file, such as a font or a sound, it shows only the kind and the size.
- The up and down arrow keys move through the files. **Esc** closes the card.

### Skills that an agent made

An agent can make a skill of its own. The skill is a folder in the agent's home folder, and the agent can use it at once. **Skills** shows such skills first, under the agent's name. They are always on.

Only that agent has the skill until you share it. There are two ways to share it:

- Press **Share** beside the skill.
- Ask the agent to add it to Catervas Skills & Connectors.

The skill is then under **Yours** in Catervas Skills & Connectors, with all its files and the name of the agent that made it. Give it to another agent from there. No agent gets it by itself.

If the agent changes its skill later, the button says **Update**. Press it to put the newer skill in place of the shared one. An agent cannot do this itself. Agents that already have the skill keep their copy.

Catervas does not share a skill in these cases:

- It has the name of a ready-made skill, or of another shared skill.
- It has no description at the top of `SKILL.md`.
- It holds a `.env` file, because such a file usually keeps keys.
- It is larger than 25 MB, or it holds more than 500 files.

Warning: Read a skill before you give it to an agent of another project. It can hold names or addresses from the project where it was made.

To delete an agent's own skill, open its card and press **Delete**. A shared copy stays.

### When a change to a skill takes effect

A skill change reaches the agent the next time it starts. While the agent runs, the tab offers **Restart now**.

### The four skills every agent starts with

Every agent starts with four of the ready-made skills already switched on: **pdf**, **docx**, **xlsx** and **pptx**. They teach the agent to read and change PDF, Word, Excel and PowerPoint files, such as the ones that you attach in the chat. Some agents were made before Catervas gave these skills. Such an agent gets them one time, the first time Catervas starts after an update of Catervas.

You can switch any of them off in the agent's **Skills** tab with **Switch off**, like any other skill. Then Catervas does not add it again. An agent whose program has no place for skills does not get them.

These skills use small Python programs, which the agent installs the first time that a skill needs them. A few tasks also need LibreOffice, a free office program. These tasks are:

- work on the older kinds `.doc`, `.xls` and `.ppt`
- recalculate an Excel workbook's formulas after a change
- change a Word or PowerPoint file into a PDF.

Catervas does not install LibreOffice for you. When a task needs LibreOffice and it is not there, the agent says so and tells you what to install.

## Writing your own skill

On the **Catervas Skills & Connectors** page, press **Add** and choose **A skill you write**. You can also press **Write a skill** at the end of the page. Then give the skill these parts:

- a name
- one sentence that says when to use it
- the instructions.

The agent reads that one sentence to decide whether the skill applies, so make it specific.
