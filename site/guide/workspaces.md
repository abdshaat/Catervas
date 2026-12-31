---
title: "Workspaces, jobs and goals"
description: How a workspace keeps the GitHub account, skills, files and history of one project apart, and how to add agents, jobs and a goal to it.
---

# Workspaces

A **workspace** keeps the work for one project in a place of its own. It holds the project's GitHub account, its skills, its agents, its files and its history. Catervas does not share these between workspaces. An agent that runs outside Docker can still read other files of your user account. The agents of a workspace use everything that the workspace holds. You sign in to GitHub once, on the workspace, and then its agents are signed in. Each agent keeps its own connections to other services, such as Notion.

## Several agents in one workspace

A workspace can hold several agents that you talk to. For example, on your own computer you can add a Codex agent beside a Claude Code agent and talk to each one in its own chat. A workspace can also hold agents that only run jobs. The section "An agent that only runs jobs" below describes them.

The agents of a workspace share its pages, threads, guides and files. Each agent can read, change, make and delete any of these items. Each agent also keeps its own skills, connections to services, conversations and project files. The skills that you give to the whole workspace go to every agent in it.

The agents work independently. An agent can give another agent in the workspace a task. Catervas opens a separate thread for the task and returns the result to the first thread. Each agent sees which threads of the workspace are not settled, so that it does not ask you the same question again.

To change the agent program of a workspace, add a new agent on the program that you want. Then delete the old agent. You can talk to the new agent the whole time.

## Making a workspace

The workspace switcher is at the top of the sidebar, and it shows the name of the workspace on screen. Open the switcher and choose **New workspace**. A card opens over the page, and it asks four things:

1. **Name**: the name of the workspace.
2. **Colour**: the colour of the workspace's tile and of its agents' tufts. The card first offers the colour that the fewest workspaces have. Two workspaces can have the same colour. You can change the colour later in the workspace's **Settings**, under **General**.
3. **What it is for**: Software product, Financial management, Content generation, Marketing, Client work or Something else. The first four start the workspace as a ready-made space. Client work and Something else start an empty workspace. The section "Ready-made spaces" below describes the spaces.
4. **Its agent**: **Claude Code**, **Codex**, **Gemini** or **No agent for now**. If you need the program, choose **Install**.

Press **Make workspace**. If Catervas refuses the name, the card says why. On your own computer, two workspaces cannot have the same name. Press **Cancel** or Escape to close the card.

A name can be up to 64 characters long. It can hold letters and digits of any language, spaces, and the marks `. _ - & ' ( ) ,`. So names such as "R&D" or "Sales (EU)" are allowed. A name must begin with a letter or a digit.

A new workspace comes with two things, so that you can begin at once:

- **Its own agent**, named after the workspace with "-agent" at the end, such as "Catervas-agent". You can add more agents later. On the card, **Its agent** asks which agent program the agent must use, Claude Code, Codex or Gemini. It asks because you cannot change the program after Catervas makes the agent. At first it chooses the program of your most recent agent, or else Claude Code when it is on your computer. Choose **No agent for now** to make the workspace empty and add its agent later.

  Catervas provides no AI model, so a new agent asks for one in its chat. For Claude Code, you sign in to Claude or paste an Anthropic API key. For Codex, it takes a ChatGPT plan. For Gemini, paste a Gemini API key from Google AI Studio. The key or plan goes in the agent's own Model center. You pay the model's maker directly. Read more in [Giving agents a model](/guide/signing-in#connect-a-new-agent-to-a-model).

  The agent runs in the same place (this computer or a container) as your most recent agent on the same program. It starts with an empty Model center of its own. Add a key there, or in the box in its chat. If you have no agent on that program, the new agent runs on this computer. Catervas leaves out marks that an agent's name cannot hold, such as `&` or brackets. So "R&D" gets "RD-agent". When the name is taken, Catervas adds a number, as in "Catervas-agent-2".

  If Catervas cannot make the agent, for example because its program is not installed, it makes the workspace all the same. Then the workspace's Home offers to add an agent. Each time that Catervas starts, it tries again until the workspace has an agent.

- **A page called Welcome**, which says what the workspace holds and how to begin. It is an ordinary page. You can change it or delete it as you like.

### Ready-made spaces

A ready-made space starts a workspace set up for one kind of work, so that it is not empty. There are four spaces:

| Space | Starter pages | Ready-made set of its agent | Job |
| --- | --- | --- | --- |
| **Software product** | Product brief, Release notes | Software development | Weekly progress summary, Fridays at 16:00 |
| **Financial management** | Money overview, Month-end checklist | Accounting | Monday money check, Mondays at 09:00 |
| **Content generation** | Content brief, Style guide | Writing | Weekly content ideas, Mondays at 09:00 |
| **Marketing** | Marketing brief, Brand voice | Marketing | Weekly content plan, Mondays at 09:00 |

Fill in the starter pages with the agent first, because the agent reads them before it works. The workspace's agent gets the skills of one ready-made set from **Catervas Skills**. You can add more from there.

The job is switched off. It does nothing until you switch it on in **Schedule**. You can change its time and its words first. A workspace with no agent gets the pages, but no ready-made set and no job.

To connect GitHub and add skills for everything inside the workspace, open **Settings** in the sidebar. Then choose **Shared access**.

Catervas shows one workspace at a time. To move to another workspace, open the switcher and pick it. Then the sidebar and the page change to that workspace. A pink dot on the switcher means that an agent in another workspace waits for you, and the menu shows which one. A grey ring means that work ended in another workspace, and you did not open that workspace yet. The ring goes away when you open it. Each browser keeps its own rings. To get a message while you are in another window, see [Notices](/guide/settings#notices). Agents that belong to no workspace show in the menu as **Agents in no workspace**. Catervas opens on the Home of the workspace that you looked at last.

## Finding your way: the sidebar

The sidebar on the left holds every place of Catervas. From the top down, it has these parts:

- **The workspace switcher**: the workspace's tile and name, with a down arrow. Its menu lists your workspaces, then **Agents in no workspace** when there are such agents. Then come **New workspace** and **Workspace settings**. When the menu holds more than six entries, it also has a search box.
- **The button that hides the sidebar**, at the top right of the sidebar. The section "Hiding the sidebar" below describes it.
- **Search**, with the key hint Ctrl K, which opens the command bar. Beside it, **New thread** (a pen on a square) starts a new conversation with the open agent. When no agent is open, it starts a conversation with the workspace's first agent. When that agent is stopped, **New thread** starts it first.
- **The places**, always in this order: **Home**, **Waiting on you**, **Settled**, **[Artifacts](/guide/artifacts)** and **Schedule**. **Waiting on you** shows a pink count: the number of things that need you in the workspace. **Settled** lists the threads that are finished. [Threads](/guide/threads) explains both. **Schedule** shows the number of jobs.
- **Agents**, with a row for each agent of the workspace.
- **At the foot**: **First steps** while the checklist is on, then **Catervas Skills**, **Settings** and your own row, with your initial, your name and your email.

The sidebar does not show a place that this Catervas does not offer. For agents in no workspace, only **Home** and **Waiting on you** show.

### Artifacts in the sidebar

Pages and design systems are both artifacts. Press **Artifacts** to open the Artifacts place, with every page and design system and the **Deleted** list. The sidebar does not list the artifacts one by one, so you open each one from the Artifacts place. While a page, a design system or the **Deleted** list is open, the **Artifacts** row stays marked. When you point at the **Artifacts** row, a **+** shows. Press it to make a new page. A blue dot on the row means that someone changed a page since you last looked. Press the dot to open the Artifacts place.

### Agents in the sidebar

Under the heading **Agents**, each agent has a row with its Cato and its name. The **+** beside the heading makes a new agent in the workspace. At the right end of a row, these marks can show:

- a pink count, when a question or an approval waits on you
- a blue dot that beats slowly, while the agent works.

The name of a stopped agent is grey. When you point at a row, or reach it with the Tab key, two buttons show at its right end. On a touch screen they always show:

- **New thread** (a pen on a square) starts a new conversation with that agent. When the agent is stopped, **New thread** starts it first.
- **⋯** opens the agent's menu. You can also right-click the row. The menu also holds **New thread**.

When you open an agent, its conversations show in a second sidebar, to the right of the first sidebar. The newest conversations come first, under **Today**, **Yesterday** and other days. Press a conversation to open it. The second sidebar shows only on a screen 1024 pixels wide or wider. On a narrower screen, the open agent lists its five newest conversations under its row, and **All conversations** shows the rest.

### Your own row

Press your own row, at the foot of the sidebar, to open your menu. The menu holds these items:

- the theme: **Light**, **Dark** or **Match my computer**
- **Voice typing**, where this Catervas offers it.

### The workspace's Settings

Press **Settings** at the foot of the sidebar, or **Workspace settings** in the switcher's menu, to open the workspace's Settings. The sidebar then lists the parts of Settings in place of the places. To see the places again, press **Back to** and the workspace's name, at the top. The workspace has these parts:

- **General**: the Model center, the options of the agent programs, and the workspace's name, colour and logo
- **Goal**: the workspace's goal, which the section "Give the workspace's agent a goal" below describes
- **Context**: the [Context center](/guide/context-center)
- **Shared access**: the GitHub account and skills of the whole workspace, where this Catervas offers it
- **Activity**: what the workspace's agents did.

Under the heading **Catervas** come the parts for the whole of Catervas: **Appearance**, **Accounts**, **Loops**, **Backups**, **Setup check**, **Voice typing** and **Discord**. Each part shows only where this Catervas offers it. [Settings for all of Catervas](/guide/settings) describes them. On a phone, these parts also show as a row at the top of the page.

### The bar at the top of each screen

Every screen has one thin bar at the top. In a place of a workspace, the bar shows the workspace's name, then **›** and the place, such as "Catervas › Pages". At its right end are GitHub's **Connect** button and the workspace's **⋯** menu. When the workspace has a GitHub account, the account's name shows in place of **Connect**. On **Home**, the bar also shows the model use of this month.

An agent's bar shows its Cato, its name and its state, such as **Ready** or **Stopped**. A phone does not show the state. On the **Chat** tab, the bar also shows the name of the open conversation. Press this name to see the agent's other conversations or to search them. The buttons beside it start a new conversation and show the progress panel. Then come the agent's parts as small tabs: **Chat**, **Skills**, **Loops** and **Customize**. An agent on Claude Code also has **Claude Connectors**, and an agent on Codex has **ChatGPT Connectors**. On a computer, every tab stays in sight. On a phone, swipe the tabs to the left to see the last ones. When the bar has less room, some or all tabs show only their symbols. Point at a symbol to see its name. The bar also shortens the name of the agent, the number of threads at work and the port that the agent serves. In a very narrow bar, the name of the open conversation moves to a line under the bar. **Start** or **Stop** is at the right end. To see the agent's program, point at its Cato. The agent's **⋯** menu also opens its **Terminal**, where this Catervas offers it.

### On a phone

On a phone, the sidebar fills the screen. When you choose a row, its page comes to the front. The arrow at the top left of the page brings the sidebar back. The **X** at the top right of the sidebar shows the page again.

## The workspace's name, colour and logo

The **General** part of the workspace's **Settings** also holds the Model center, with one tab for each agent: the keys and subscriptions that the agent thinks with, and their order. [Giving agents a model](./signing-in#each-agent-s-model-center) explains it.

Open **Settings** in the sidebar, then **General**. You can also choose **Settings** in the workspace's **⋯** menu, at the right end of the bar at the top.

- **Name**: type the new name and press **Save**. The sidebar, the switcher and the workspace's agent use the new name from then on. The first lines that Catervas wrote on the pages **Welcome** and **About this workspace** take the new name too, unless you changed them. **Rename** in the workspace's **⋯** menu does the same.
- **Colour**: Catervas gives every workspace one of eight colours when it makes the workspace: Teal, Violet, Moss, Plum, Indigo, Ochre, Slate or Clay, in that order. So two workspaces only share a colour when you have more than eight. The colours show as small squares. Point at a square to see its name, and press it to change the colour.

  The colour fills the workspace's tile, with its first letter in white. It also colours the tuft on the head of its agents' Cato. So you can tell at a glance which project a thread or a question belongs to. The workspace's name always shows beside its colour, so you can tell workspaces apart without the colours.

- **Logo**: press **Choose a picture…** and pick a PNG, JPEG, WebP, GIF or SVG picture. Catervas keeps a small square copy of it, 128 pixels on each side. The whole picture fits inside this copy, so a square picture fills it best. The logo then takes the place of the workspace's first letter. It shows in the switcher and in the search. The bin button beside **Choose a picture…** removes the logo and brings the letter back.

## What the workspace's agents spent this month

On the workspace's **Home**, the bar at the top shows what its agents spent on model use this month, such as "$4.12 model use this month (estimate)". Nothing shows there before the first model use. Press the amount to see each agent's part, and the months before. A freelancer can put this sum on the client's invoice.

The amount comes from the agent programs themselves. Claude Code reports what each conversation cost, with the model maker's prices, and Catervas adds up each reply's part. Codex does not report a cost, so a Codex agent adds nothing. The amount is an estimate. Catervas only shows it and never charges it, because you pay the model's maker directly. If you use a subscription, such as a ChatGPT or Claude plan, you pay the subscription instead, and the amount shows what the same use would cost. A program that does not report its cost adds nothing. An agent whose own settings name another address for its model, such as a model on your computer, adds nothing either. Catervas counts from the day that you install this version, by the month on your computer's clock.

## Putting workspaces in order

The switcher lists your workspaces in the order that you set. To change it, open the workspace's **More** menu (the **…** at the right end of the bar at the top of its page) and choose **Move up** or **Move down**. The order is the same in every tab and stays after Catervas restarts. When you move a workspace, its agents never move into another workspace.

## Hiding the sidebar

To give the page more room, press the button at the top right of the sidebar. You can also press Ctrl and the backslash key together (Cmd and backslash on a Mac). While the sidebar is hidden, a button at the top left of the page shows it again, and so do the same keys. Catervas remembers your choice in this browser. So the sidebar stays hidden after you reload the page, until you show it again.

## Going anywhere, and doing common things, with Ctrl and K

Press Ctrl and K together (Cmd and K on a Mac), or **Search** at the top of the sidebar, to open the command bar. Type a few letters to go to an agent, a page, a design system or a screen such as Settings.

The command bar searches only the workspace on screen. It lists that workspace's agents, pages, design systems and threads, and never those of another workspace. Its search box names the workspace, such as "Search Catervas website…". To search another workspace, choose that workspace in the switcher at the top of the sidebar first. When the agents in no workspace are on screen, the command bar lists only those agents.

The command bar lists pages and design systems together, in one section called **Artifacts**. Each one shows the artifacts that it sits inside. **Artifacts** under **Go to** opens the Artifacts place.

In a workspace, the command bar also searches inside the workspace's pages, design systems and threads. It finds the pages and design systems whose text holds the words that you typed, and shows the line that holds them beside each name. It also finds the threads whose title or requests hold the words, and says whether each thread is settled.

The command bar also finds words inside the messages of the threads, from the third letter. Each result shows the thread, who wrote the message and the line with the words. Choose it to open the thread at that message. The search in the thread then opens with the same words, so that you can go to the other messages that hold them. The notes that Catervas writes for an agent are not found, and a deleted thread is not found.

Choose a page or a thread to open it. The command bar also offers **New page**, which makes a page with the words that you typed as its name, and opens it. When nothing matches, the command bar says so. Then use the down arrow to choose **New page**, because Enter alone makes nothing.

Use the up and down arrows and Enter to choose. Escape closes the command bar.

## Going back, and links to a screen

Every screen of the dashboard has its own web address, which the browser shows in its address bar. These screens include an agent's chat and each of its tabs, and each place of a workspace and each part of its Settings. They also include a page, Settings and Waiting on you. As a result, the browser's Back and Forward buttons move between the screens that you opened, in the order that you opened them. Back never takes you out of Catervas while there is a screen to go back to.

When you reload the page, you stay on the same screen. You can also bookmark a screen, or paste its address into another tab of the same browser.

When you choose another conversation of the same agent, the address changes, but Back does not count this change as a step. So Back takes you to the screen before the agent.

When an address names something that is gone, Catervas opens Home instead. Examples are a deleted agent or page, or a workspace that you were removed from. An address opens only for someone who is signed in to this Catervas. Anyone else sees the page that asks them to sign in.

## The Agents page

The sidebar lists the workspace's agents under the heading **Agents**. Press the heading to open the Agents page, which lists every agent in the workspace. You can also put the **Agents** card on the workspace's **Home** with the **Customise** button (the sliders symbol). This card has **See all**, which opens the same list. Each row shows these items:

- the agent's name, and what it does now
- its agent program
- how many skills it can use
- the ready-made sets that it has, such as Writing or Research

If an agent has no sets, its row shows **Add a set**. **Add a set** opens the ready-made sets at the top of **Catervas Skills**. Press an agent to open its chat.

## The workspace's Home

**Home** in the sidebar opens a workspace's Home. Home opens with a greeting and a large message box in the middle of the page. Below them are a few cards that show at a glance how the workspace stands. The cards sit in one column, each as a quiet list. At first, Home shows two cards: **Waiting on you** and **Recent**.

To send a message to an agent from Home, do these steps:

1. Type what you want done in the message box.
2. Choose the agent beside the Send button.
3. Press Enter.

The message opens a new thread with that agent, and Catervas takes you to it. If the agent is stopped, Catervas starts it first, which takes a few seconds. The box offers the agent that you chose last time.

To give the agent files with your message, drag them from your computer anywhere onto the page. Or press the **+** button in the box and choose them. You can also copy a picture, such as a screenshot, and press Ctrl+V. While you hold files over the page, a dashed frame says which agent they will go to. Each file shows above your words, and the message goes after all the files arrive.

You can send files without words. The files are the same kinds that a chat accepts, listed in [Giving an agent a file](/guide/chat-and-approvals#giving-an-agent-a-file). If you choose another agent after you attach files, the files go to that agent instead.

Under the box, choices say what you want the agent to do with your words:

- **Ask an agent** sends your words as you wrote them.
- **Write a page** asks the agent to write a page in the workspace about what you wrote, and to tell you its name.
- **Schedule a job** asks the agent to make a job from what you wrote. If you did not say when the job must run, the agent asks you first.

At first, Home shows two cards:

- **Waiting on you** shows the first three things that need you, and their number. Questions and approvals come first, each with its answers, so you can say yes or no without opening the agent. Threads that need you and notices from Catervas follow. **See all** opens **Waiting on you** in the sidebar, which lists every one.
- **Recent** shows the five newest changes in the workspace, newest first: pages by their last change, and conversations by the last message. Each row shows when it changed. Press one to open it. **See all** opens the Artifacts place.

The **Customise** button (the sliders symbol), above the cards, removes a card from Home or adds one. Press a card's name to remove it, and find it again under **Add a card**. You can add six cards.

- **Brief** shows up to three changes in this workspace since midnight in your local time. The newest change appears first. For a thread that settled today, Brief shows the first line of the result if available. Choose **Threads**, **Artifacts** or **All** beside **Today**. This browser remembers the choice for this workspace. Press **Refresh** to read the latest changes. Press a line to open its thread or artifact.
- **Artifacts** shows the five artifacts that changed most recently, newest change first. A new artifact counts as changed when someone makes it. An old one moves to the top when you or an agent edits it. Each row shows its kind and when it was made or changed. A page shows its own emoji when it has one. Press one to open it. **Open all** opens the Artifacts place, with every artifact of the workspace. [Artifacts](/guide/artifacts) describes this place.
- **Coming up on the schedule** lists the workspace's jobs, soonest wake-up first, with how each last run went. Press one to open it in **Schedule**. The section "Schedule" below describes this place.
- **Agents** lists every agent in the workspace with what it does now, and **See all** opens the full list of agents. A workspace can have more than four agents. Then a thin bar above the list shows how many agents are in each state: waiting for you, working, ready or stopped.
- **Shared access** summarises the GitHub account and skills that the workspace shares. **Manage** opens the full controls.
- **Pinned** keeps what you open often. To add an artifact, choose **Pin to Home** in its **⋯** menu, or ask an agent to pin it. To add a link to any website, press **Pin a link**. To remove a pin, point at it and press its pin mark. The workspace keeps the pinned artifacts, so every browser shows them. This browser keeps the links. If the **Pinned** card is off, Catervas puts it on Home when you or an agent pins an artifact.

This browser remembers which cards you chose for all workspaces after Catervas restarts.

The **Home** page gives the same kind of overview for everything at once. Anything that needs you appears at the top, such as a question that an agent waits on. Beside the list of agents, Home shows a **Schedule** of every job across the workspaces, soonest first, with each workspace on one line. Home also shows the newest conversations. When you press a job there, it opens in its workspace's **Schedule**.

## Give the workspace's agent a goal

A **goal** is a larger piece of work that you want the workspace's agent to reach. An example is "a sign-up page on our website that sends each new customer a welcome email". To write the goal, open **Settings** in the sidebar, then **Goal**. Say what must exist when the work is done. Also say where the agent must put it, such as a repository on GitHub.

The written goal does not start any work by itself, because work uses the model account behind the agent. The work starts when you hand the goal to the workspace's agent. To do this, press **Save and hand to** or **Hand it to**. The agent's name follows the words on each button. The agent then works on the goal in a conversation of its own, called **Goal ·** followed by the goal's first line. As a result, each goal starts without the history of the one before. **Open the thread** opens that conversation.

Once you set a goal, the workspace's **Home** shows it in one line under the message box, with how it stands. Press the line to open **Goal**.

While it works, the agent reports how the goal stands. You read its report in **Goal**, in the workspace's Settings:

| What the agent reports | What it means |
| --- | --- |
| Working | The agent works on the goal, and its last report says how far it is |
| Done | The goal is reached. The report says what the agent made, where it is and how to try it |
| Blocked | The agent cannot go on without you, and the report says what it needs |

The agent can also end its work without a report that the goal is reached. **Goal** then says **Not worked on now**. Read the agent's answer in the thread, or press **Hand it to** again. While the agent asks you something in that thread, **Goal** says **Needs you**.

To change the goal, press the pencil button beside it. If you change the goal's text, the goal goes back to not started. Then hand it to the agent again when you are ready. When a workspace holds more than one agent that you talk to, the goal goes to the oldest of them.

## Putting agents in a workspace

You choose an agent's workspace when you make the agent, and this choice never changes after that. To make an agent in a workspace, press the **+** beside the heading **Agents** in the sidebar. You can also choose the workspace in the **New agent** menu before you pick the agent program.

You cannot move an existing agent into a workspace, take it out of one or move it to another. If an agent is in the wrong place, delete it and make it again. **Duplicate** makes the copy in the same workspace as the original. A copy of an agent that only runs jobs becomes another agent that only runs jobs.

## What an agent in a workspace uses

| What | For an agent in a workspace |
| --- | --- |
| GitHub account, and the name on its commits | Its own account if it has one, otherwise the workspace's |
| Connections to services, such as Notion | Its own only. The agent program keeps them in the agent's own folder |
| Skills | Its own, plus the workspace's |
| Project files, conversations, agent program and its options | The agent's own alone |
| The account behind the agent program | The agent's own choice |

In an agent's Settings, everything that comes from the workspace shows the workspace's name. You change these items in the workspace's own **Settings**, such as **Shared access**.

Each agent connects services itself, so two agents can use the same service with two different accounts. See [Connect a service](/guide/connectors-and-skills#connect-a-service).

## Schedule

The **Schedule** holds tasks that run on a schedule. Each one is called a job.

A job is work that wakes up on a schedule and goes through steps that you set. An agent of the workspace does the job. Each workspace has its own **Schedule**, in the sidebar under **Artifacts**, with the number of jobs beside it.

At the top of **Schedule**, the **Today** strip shows the day as a line from 00:00 to 24:00. Each wake-up of the day is a dot on the line, and a dark line marks the time now. A dot that already came takes the colour of its run: green for done, red for failed, pink when the run asks you something and blue while it runs. A wake-up that is still to come is an empty ring. Point at a dot to see the job's name. A job that wakes every few minutes shows as a thin line of ticks under the strip, so that it does not hide the other jobs. A job that wakes on a pull request comment has no time, so it is not on the strip. The head of the strip names the next job to wake up.

Under the strip, the jobs stand in four groups:

- **Needs you**: a job whose run asks you a question or waits for your yes to a step, a job whose last run failed or ended without a report from the agent, and a job that cannot run. Answer the question where it is. For a failed run, the row says which step failed and why, with **Open the run** and **Run again**.
- **Running now**: a job with a run that goes on, with the step it is on, **Watch** to open the run's conversation, and **Stop this run**.
- **Scheduled**: the other switched-on jobs, the soonest wake-up first.
- **Switched off**: the jobs that are off. This group is folded until you open it.

Each row shows the job's name, when it wakes up and the agent that runs it. Small bars show its last 10 runs, oldest first, in the same colours as the strip. A short grey bar is a wake-up that did not run, for example because the computer was off. At the right of the row are the next wake-up, the switch and a **⋯** menu with **Open the job** and **Run now**. The switch works directly from the list. Press anywhere else on a row to open the job.

**Every run**, at the top, lists the newest runs of every job together, newest first. Press a run to open its conversation. A run of code steps has no conversation, so it opens in place and shows what each step gave back.

If the agent's model refuses a step, the run ends at once as **Failed**. The model can refuse because the workspace has no model key, or because the key was refused. The run's reason says why and what to do. If something only interrupted the agent, for example a restart, the run sends the step again, a few times at most.

### When a run waits for your yes

At first a job does not wait for your yes to a step, also when the agent's mode asks in a chat. A line at the top of **Schedule** and of the job says so. **Change when it asks** opens **Settings**, [**Questions**](/guide/settings#questions). There you can choose that a job stops only before a dangerous step, or each time the agent's mode asks. The job then waits until you answer, also at night. A job that starts from a comment on a pull request always asks. A job made only of code steps asks nothing.

While a run waits, its job stands under **Needs you** with the words **Asks you**, the step and its answer buttons. **Open the run** opens its conversation, and **Stop this run** ends it. [Approvals in a job or a loop](/guide/chat-and-approvals#approvals-in-a-job-or-a-loop) lists what the agent can do in a run without a question.

### Changing a job

An open job shows its name. Under the name, one line says when the job wakes up and which agent runs it. The line also says how its last run went and when it next wakes up. Next to the name are its switch, **Run now** and a **⋯** menu. Below are its steps on the left, and two panels on the right: **Runs** and **Settings**. On a phone these are three tabs.

The steps read from top to bottom, like a recipe, from **Wakes up** to **The run ends**, with a line that joins them. Each step is a card with its number, its kind of step and a short title. A closed card also shows the first line of what the step tells the agent. In small labels, it also shows where each answer leads, such as **Yes → Step 3** and **No → End**.

To open a card, press its title or the arrow on its right. Then you can change what the step tells the agent and where each answer goes. Press the arrow again to close the card. A new step stays open, and so does a step with a problem to fix. The kinds of step are:

- **The agent does**: a task. Under it, **Then** says where the run goes next, usually the next step.
- **The agent checks**: a yes-or-no question. **If yes** and **If no** each say where the run goes.
- **It asks you**: the run waits for your answer. **If you approve** and **If you reject** each say where the run goes. So does **If you ask for changes**, when you allow that answer.
- **Catervas runs code**: a piece of code that Catervas runs by itself, with no AI model. **Then** says where the run goes when the code succeeds. Read more in [A job that runs code](#a-job-that-runs-code).

Each of those has a drop-down with these choices:

- go on to the next step
- go to any other step
- end the run
- **go back to an earlier step and repeat**

The list shows steps by number, but each answer stays with the step that it points to. So when you move steps, no answer goes somewhere else. Only a task's plain "the next step" follows the order of the list.

**Add a step** is at the end, and a small **+** is on the line between any two steps. Each one offers a task, a yes-or-no check, a question for you, a note, or **Run code**. A note is guidance that the agent reads on every run. A note is not a step. To change the order, use one of these ways:

- Drag a card by its handle.
- Use **Move up** and **Move down** in the card's **⋯** menu.
- Press **Alt** and an arrow key.

The card's **⋯** menu also has **Duplicate** and **Delete**.

Your changes do not count until you press **Save changes** in the bar at the bottom. For a new job, the bar has **Make the job**, and the job does not exist until you press it. To drop them, press **Discard**. A job saves only when you tell it to, because it runs by itself. Half-made changes can make a run do the wrong thing. Sometimes a problem will stop the job, such as a step that nothing leads to. Then Catervas writes the problem on that step, and **Save changes** stays off until you fix it.

**Settings** has:

- **Runs as**: the agent of the workspace that does the job. Each name has the same symbol as in the sidebar. A check marks the current agent. Type the first letters of a name to find it. Press Enter to choose it or Escape to keep the current agent.
- **Wakes up**: every day, weekdays, weekends, one day of the week or days you choose, and a time. Times are on the clock of the computer that Catervas runs on. A job made only of code steps can also wake every few minutes.
- **Effort**: how hard the agent thinks on each step, where its program offers a choice. The line under it says what the chosen level means. **Low** is the default and suits most jobs. A higher level thinks longer, so each run takes longer and costs more. This setting is for the job only, and the agent's own conversations keep their own setting. When the agent's program has no effort setting, the panel says so.
- **Model**: which model the job's runs use. **Same as the agent** is the default. The other choices are the models that the agent's program offers. When you change **Runs as**, the list changes at once. If the new agent does not list the selected model, the job uses **Same as the agent**. The models appear after the agent's first conversation. Like the effort, the model is for the job only.
- **Only for this job**: skills that the job's runs get, on top of the agent's own. Search all the skills under **Add a skill**. Each run gets them when it begins and loses them when it ends. So the agent's ordinary chats never see them. For services, a run uses the connections of the job's agent.

**Runs** starts with how many of the finished runs ended well and how long one run usually takes. A bar for each of the last 14 runs shows its length, red for a run that failed. Under them, the newest five runs show how each one ended, when, and how long it took. A run that still goes, or waits for you, shows the step that it is at. A run also names the files that its agent changed with its file tools. A file that a command made is not in that list. **Show all** shows the rest. Press a run to open its conversation. Each run is a thread of its own, and [Threads](/guide/threads#jobs-and-loops) tells when a run counts as settled.

### Jobs that woke when a card landed in a column

The board of cards left Catervas, so a job cannot wake when a card lands in a column. Catervas switched off each job that did, and each job that checked the health of an application. Such a job keeps its other steps and has a note that says why. To use it again, open it, choose a schedule or a pull request comment under **Wakes up**, and switch it on. [Threads](/guide/threads#the-board-before-threads) tells what happened to the board.

### A job that wakes when someone comments on a pull request

A job of a workspace can wake up each time someone comments on a pull request in one of the workspace's GitHub repositories. For example, a job can read the new review comments and change the code that they are about.

1. Connect a GitHub account to the workspace, and choose its repositories. Catervas watches only the repositories that you choose.
2. Open the job.
3. Under **Wakes up**, choose **When someone comments on a pull request**.
4. To watch one repository only, write its name, such as `catervas/website`. Leave the box empty to watch every chosen repository.

Catervas looks for new comments once a minute. The new comments on one pull request that Catervas finds in one look, such as the comments of one review, start one run together. The first message of the run gives each comment, who wrote it and a link to it. Two rules keep the job safe:

- Only a comment from the repository's owner, a member of the organisation that owns it, or a person invited to work on it wakes the job. On a public repository anyone can comment, and a stranger's comment starts no run.
- A comment from the workspace's own GitHub account never wakes the job. The workspace's agents comment as that account, so one run cannot start the next one. If the workspace uses your own account, your comments start no run either. **Wakes up** names the account.

If the agent uses your Claude or ChatGPT plan, the comments of other people use that plan. This can break the maker's rules. See [Risks for your account](/guide/signing-in#risks-for-your-account).

Comments made while Catervas is off start no run. A job starts at most 20 runs in an hour, and one run at a time.

### Jobs that woke when an email arrived

A job cannot start when an email arrives. Catervas switched off each job that did. Such a job keeps its steps and has a note that says why. To use it again, open it, choose a schedule or a pull request comment under **Wakes up**, and switch it on. For more, see [Former workspace mailbox](/guide/connectors-and-skills#former-workspace-mailbox).

### A job that runs code

A job can run a piece of code at a set time, as a cron job does on a server. Catervas runs the code by itself. It does not start the agent, open a conversation or call an AI model. As a result, a job of code steps runs even when your model credit is gone.

The easiest way to make one is to ask an agent in a chat. For example: "Every 15 minutes, check the prices on our shop page and write any change to prices.csv." The agent writes the code into a file of the project, tries the code once, and makes the job. A job that you ask an agent for is switched on at once.

To add a code step yourself, choose **Run code** under **Add a step**. Then write the code, such as `python3 scripts/backup.py`. Here is how Catervas runs it:

- The code runs with `sh` on the project files of the agent that runs the job, with that agent's own settings and sign-ins. An agent in a container gets a short-lived container that sees the same files.
- If the code ends without an error (exit code 0), the run goes on to the next step. Any other exit code ends the run as **Failed**.
- The code may run for 10 minutes. To change this limit, set **Stop the code after** on the step, up to 240 minutes. When the code runs longer, Catervas stops it, and the run fails.
- **Runs** keeps the end of what the code printed. A run of code steps has no conversation, so press the run to see the output below it.
- **Stop the run** also stops the code.
- When the code ends, Catervas also stops any program that the code left running in the background.
- An agent can set code to run only as itself. To run the code as another agent, choose that agent under **Runs as** yourself.

A job made only of code steps has these differences from other jobs:

- It can wake every few minutes. Under **Wakes up**, choose how often in the drop-down beside the days, such as **Every 5 minutes**. The wake-ups count from midnight, so every 5 minutes means 10:00, 10:05, 10:10 and so on.
- It does not wait for the agent to be free, and it does not hold up the agent's other jobs.
- It writes nothing in the agent's chat. Look in **Runs** to see how each run went.

A job can also mix code steps and agent steps, for example code that prepares a file and a task that reads it. The agent's steps still need the AI model and credit. Such a job wakes only at a time of day.

If Catervas stops while code runs, the run ends as **Failed** when Catervas is back, and the code does not run again.

Warning: Read the code of a code job before you leave it switched on. The code runs on its own with the agent's sign-ins, and nobody approves each run.

### An agent that only runs jobs

You can make an agent that does nothing but run its jobs. Tick **Runs jobs only** when you add the agent, or switch on **Only run jobs** in its settings. Such an agent is stopped while none of its runs is in progress, so it costs nothing between runs. Catervas starts it when one of its jobs wakes up, and stops it again when the run ends.

The agent has no chat of its own. While a run goes, the run's conversation shows in the conversations menu above its chat. So you can approve or deny what the agent asks. The conversation leaves the list when the run ends.

The agent's past runs are on its **Schedule** tab, under each job's **Runs**. To chat with the agent again, switch **Only run jobs** off in its settings, or press **Chat with** on its chat page.

If only one job needs a paid service, such as a search service, make a separate agent for that job. Connect the service to that agent only.

### Making a job

Press **New job** in **Schedule**. You get a message box, like a chat, with the job's settings along its bottom edge:

- **Runs as**: the agent that runs the job, with the program it runs on, such as Claude Code.
- **Model**: the model the job's runs use, or the agent's own.
- **Effort**: how hard the agent thinks on each step, where its program offers that choice.
- **Runs** and **at**: the days and the time the job wakes up.

Say in your own words what the job must do. Then send the message. An agent of the workspace writes the job's steps with your settings. The conversation stays on the left, so you can answer its questions or ask for changes. As soon as the job exists, it shows on the right as its steps. The job gets the settings that you chose, also when the agent leaves them out or chooses others. If you write in the conversation again, for example to change the time, the job gets what the agent writes from your new words.

You can leave the page while the agent works. **Schedule** then has a line at the top that says that the agent writes a new job, that it waits for your answer, or that it finished without a job. **Open the conversation** takes you there, and **Dismiss** removes the line of a job that was not made.

The new job is switched off, so that it does not run before you check it. Press **Run now** to try it once, and switch it on when it is ready. **Open the job** opens the full screen that the sections above describe. There you can change each step yourself.

If you want to write the steps yourself, press **Set it up step by step** under the message box. You get the job's screen with one empty task. Then do these steps:

1. Give the job a name.
2. Write its steps.
3. Press **Make the job**.

A job that you make this way is also switched off at first. An agent in no workspace always makes its own jobs this way.

You can also ask an agent from any chat. Open a chat with any agent in the workspace. Say in your own words what must happen and when. For example: "Every weekday at 9 in the morning, look through the new support tickets, draft a reply to each one, and check with me before anything is sent. If I want changes, redo the drafts." The agent makes the job in **Schedule** and says when it wakes up. A few things to know:

- **The agent you are talking to runs the job**, unless you name one of the workspace's agents that only run jobs.
- **A job is only saved once it is complete.** If the description lacks a part, such as where a "no" answer leads, Catervas tells the agent what to fix.
- **To change or delete a job**, open it in **Schedule**, or ask the agent. An agent asks you before it deletes a job, unless you set its approvals to **Allow everything**.
- **A job you ask an agent for is switched on**, unless you tell it to leave the job switched off.

### Running a job

A job that is switched on wakes up at its time, on the clock of the computer that Catervas runs on. Here is what happens then.

First, Catervas checks that the job's agent runs. If the agent is stopped, Catervas starts it. In that case, Catervas stops it again when the run ends, so the agent is as it was before. If the agent is in the middle of a reply to you, the run waits until that reply is finished, for up to an hour.

Catervas then opens a new conversation with the agent, named after the job, the date and the time. It sends the job's steps one at a time. You can open that conversation and read it while the run goes. The conversation has a small clock mark in the agent's conversations menu. After each step the agent reports how it went, and Catervas follows what you chose for that answer.

When the job reaches a step that asks you, the run stops and waits. The question appears under **Waiting on you**, on **Home** and in the conversation. It shows what the agent reported, and the answers **Approve**, **Reject** and, where the job allows it, **Ask for changes**. **Ask for changes** opens a box where you say what to change, and then the agent does the work again. The run waits for as long as you need.

Warning: In each step, say plainly what the agent must not do yet, such as "do not merge". The question only controls what Catervas asks the agent to do next. It does not stop an agent from doing something early.

On the job's page, the switch beside its name switches the job on or off. **Run now** starts a run at once, whatever the schedule says. **Stop the run** appears while a run goes.

A few things to know:

- **Catervas must be running at the wake-up time.** If the computer was off or asleep, the job runs once when Catervas is back, if the wake-up is less than twelve hours old. Catervas lists an older wake-up as **Missed**.
- **One run at a time.** While a run of a job still goes or waits for your answer, Catervas lists the job's next wake-up as **Skipped**. An agent with two jobs does them one after the other.
- **A run has limits**: 30 steps in one pass, 20 passes, and 4 hours of the agent's work. Time spent waiting for you does not count. When a run reaches a limit, Catervas stops it. The run then says which limit it reached.
- **A run waits for a usage limit.** When the agent's plan is at its limit, the run waits for the reset and then goes on with the same step. The Schedule says from what time. If the agent has another key that is ready, the run goes on with that key at once. The run ends with the reason in these cases: the reset is more than twelve hours away, the model's maker names no time, or one step meets a limit three times in a row. It also ends if **Continue after reset** or the agent's **Continue after a limit** is off.
- **You can give the job to another agent.** If a run waits for the agent before, that run ends. Press **Run now** to start the job with the new agent. If the new agent does not offer the job's model, the run uses the agent's own model.
- **When you delete the conversation of a run, the run stays in the list** with its result, but nothing opens the conversation any more.
- **A job that has something to fix does not run**, even when it is switched on. Its page says what to fix.
- **Jobs that were set up before Catervas could run them are switched off.** Switch each one on in the **Schedule** list.
- **Changing a job does not change a run that is already going.** The run finishes with the steps it began with.

Only agents in a workspace can make jobs this way.

## Artifacts

A workspace can also hold artifacts that you and its agents share: pages, sheets, whiteboards and design systems. Artifacts can sit inside each other, as in Notion. Catervas keeps every change to a page as a version. To add an artifact, press **Artifacts** in the sidebar, then **New artifact**. [Artifacts](/guide/artifacts) explains how they work.

## When a change takes effect

- When you change the GitHub account of a workspace, the change works at once for every agent in the workspace. This includes the agents that run now.
- When an agent connects a service itself, the new tools are there in its next thread.
- When you add a skill, each agent in the workspace gets it at once. This includes the agents that run now.
- When you remove a skill, it leaves at once too. If an agent works at that moment, the skill leaves that agent when the work ends.

## What the workspace's agents did

Each workspace keeps a record of what its agents did, and as which account. To see it, open **Settings** in the sidebar, then **Activity**. The newest entries come first.

The record notes these actions:

- a page that an agent made or changed, with **Open** to see it;
- a job that an agent made or changed, a question that it asked you, and a file that it gave you;
- each use of an outside service's tool, such as Notion;
- each push to GitHub and each pull request that an agent opened, with the GitHub account that it used.

When an agent exports a sheet, the entry names the sheet and the Excel file format. When an agent shares a skill, the entry shows the skill name without its folder path.

When an agent changes a page, the entry also shows **Before the change**. This button opens the page's version from just before that change, so that you can compare it with the page now.

For an outside service, the record names the service but not the account, because the agent program keeps the sign-in. Entries from before 25 December 2026 can also name the account.

When an agent only reads, the record notes nothing. You can show the record to a client, as proof that the workspace's agent worked only with this workspace's own pages and accounts. Each workspace keeps its newest 5,000 entries.

## Handing a workspace over to the client

When the work for a client ends, you can give the client everything in the workspace and then close the workspace. The steps are under **Hand over to the client**, in **Shared access**, in the workspace's **Settings**.

1. Press **Download for the client**. Catervas makes one zip file of the workspace: its pages as Markdown files, its sheets as Excel files, its whiteboards as SVG files and its design systems as folders. It also holds the threads with their requests and results, the jobs and the files. The zip file holds no key, password or sign-in.
2. Make sure that all code of the project is on GitHub. The zip file does not hold the project folders of the agents.
3. Give the zip file to the client.
4. Press **Close**, type the workspace's name, and press **Close the workspace**.

If the workspace holds a very large amount of text in its pages, sheets and design systems, or more files than one zip file can hold, Catervas does not make the zip file. Then the download fails in your browser. Delete what the workspace no longer needs, and try again.

Warning: Download the zip file before you close the workspace. Closing deletes the workspace's agents, with their files, connections, keys and sign-ins, and then the workspace itself. Catervas keeps nothing of it.

## Deleting a workspace

You can delete a workspace only when it has no agents in it. If it still has agents, Catervas lists them, and you delete those first. When you then delete the workspace, Catervas removes its pages, keys, sign-ins and skills for good. Catervas asks first, and the question lists what the workspace holds. When it holds pages, you type the workspace's name to confirm.
