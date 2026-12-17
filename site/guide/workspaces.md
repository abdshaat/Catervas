# Workspaces

A **workspace** keeps the work for one project in a place of its own. It holds the project's GitHub account, its connectors with their sign-ins, its skills, its files and its history. Nothing crosses from one workspace to another. The agents of a workspace use everything that the workspace holds. You sign in once, on the workspace, and then its agents are signed in.

## Several agents in one workspace

A workspace can hold several agents that you talk to. For example, on your own computer you can add a Cato agent beside a Claude Code agent and talk to each one in its own chat. In Catervas in the cloud, every agent is a Cato agent. A workspace can also hold agents that only run jobs. The section "An agent that only runs jobs" below describes them. In Catervas in the cloud, a workspace can hold at most 10 agents of both kinds together.

The agents of a workspace share its pages, board, knowledge base, whiteboards and files. Each agent can read, change, make and delete any of these items. Each agent also keeps its own skills, connectors, conversations and folder. The skills and connectors that you give to the whole workspace go to every agent in it.

The agents work independently. Catervas does not make them a team, and they do not send messages to each other. One agent can only reach another agent through a comment on a board card that is given to that agent. Only you give a card to an agent.

To change the agent program of a workspace, add a new agent on the program that you want. Then delete the old agent. You can talk to the new agent the whole time.

## Making a workspace

The workspace switcher is at the top of the sidebar, and it shows the name of the workspace on screen. Open the switcher and choose **New workspace**. A card opens over the page, and it asks four things:

1. **Name**: the name of the workspace.
2. **Colour**: the colour of the workspace's tile and of its agents' tufts. The card first offers the colour that the fewest workspaces have. Two workspaces can have the same colour. You can change the colour later in the workspace's **Settings**, under **General**.
3. **What it is for**: Software product, Financial management, Content generation, Marketing, Client work or Something else. The first four start the workspace as a ready-made space. Client work and Something else start an empty workspace. The section "Ready-made spaces" below describes the spaces.
4. **Its agent**: Cato, Catervas's own agent. **Other agent programs** shows the other programs and **No agent for now**.

Press **Make workspace**. If Catervas refuses the name, the card says why. On your own computer, two workspaces cannot have the same name. Press **Cancel** or Escape to close the card.

A name can be up to 64 characters long. It can hold letters and digits of any language, spaces, and the marks `. _ - & ' ( ) ,`. So names such as "R&D" or "Sales (EU)" are allowed. A name must begin with a letter or a digit.

A new workspace comes with two things, so that you can begin at once:

- **Its own agent**, named after the workspace with "-agent" at the end, such as "Acme-agent". You can add more agents later. On the card, **Its agent** asks which agent program the agent must use, such as Claude Code or Codex. It asks because you cannot change the program after Catervas makes the agent. At first it chooses Cato, which Catervas installs itself if it is not on your computer. Choose **No agent for now** to make the workspace empty and add its agent later.

  Catervas provides no AI model, so a new Cato agent asks for one in its chat, in the box **Connect Cato to a model**. The box takes a ChatGPT plan, an Anthropic API key, a Claude subscription token or an OpenRouter key, and puts it in the workspace's Model center. You pay the model's maker directly. Read more in [Giving agents a model](/guide/signing-in#connect-cato-to-a-model).

  The agent runs in the same place (this computer or a container) as your most recent agent on the same program. It takes its model from the workspace's Model center, as every agent does. If you have no agent on that program, the new agent runs on this computer. Catervas leaves out marks that an agent's name cannot hold, such as `&` or brackets. So "R&D" gets "RD-agent". When the name is taken, Catervas adds a number, as in "Acme-agent-2".

  If Catervas cannot make the agent, for example because its program is not installed, it makes the workspace all the same. Then the workspace's Home offers to add an agent.

- **A page called Welcome**, which says what the workspace holds and how to begin. It is an ordinary page. You can change it or delete it as you like.

In the cloud Catervas, a new workspace comes with the same two things. Its agent runs Cato, Catervas's own agent, built on Goose. The cloud offers no other agent program. Cato gets the Catervas guide skill, as on your own computer. The agent runs in a computer of its own in the cloud.

### Ready-made spaces

A ready-made space starts a workspace set up for one kind of work, so that it is not empty. There are four spaces:

| Space | Board columns | Starter pages | Ready-made set of its agent | Job |
| --- | --- | --- | --- | --- |
| **Software product** | To do, Doing, In review, Done | Product brief, Release notes | Software development | Weekly progress summary, Fridays at 16:00 |
| **Financial management** | To do, Doing, Waiting on someone, Done | Money overview, Month-end checklist | Accounting | Monday money check, Mondays at 09:00 |
| **Content generation** | To do, Doing, Editing, Ready to publish, Done | Content brief, Style guide | Writing | Weekly content ideas, Mondays at 09:00 |
| **Marketing** | To do, Doing, Waiting for approval, Done | Marketing brief, Brand voice | Marketing | Weekly content plan, Mondays at 09:00 |

Fill in the starter pages with the agent first, because the agent reads them before it works. The workspace's agent gets the connectors and skills of one ready-made set from the **Library** that work without a sign-in. You can add the rest of the set from the **Library**.

The job is switched off. It does nothing until you switch it on in **Schedule**. You can change its time and its words first. A workspace with no agent gets the columns and the pages, but no ready-made set and no job.

In the cloud Catervas, a ready-made space gives the same columns, pages and switched-off job. The agent gets the parts of the ready-made set that the cloud can run.

To connect GitHub, add connectors and add skills for everything inside the workspace, open **Settings** in the sidebar. Then choose **Shared access**.

Catervas shows one workspace at a time. To move to another workspace, open the switcher and pick it. Then the sidebar and the page change to that workspace. A pink dot on the switcher means that an agent in another workspace waits for you, and the menu shows which one. Agents that belong to no workspace show in the menu as **Agents in no workspace**. Catervas opens on the Home of the workspace that you looked at last.

## Finding your way: the sidebar

The sidebar on the left holds every place of Catervas. From the top down, it has these parts:

- **The workspace switcher**: the workspace's tile and name, with a down arrow. Its menu lists your workspaces, then **Agents in no workspace** when there are such agents. Then come **New workspace** and **Workspace settings**. When the menu holds more than six entries, it also has a search box.
- **The button that hides the sidebar**, at the top right of the sidebar. The section "Hiding the sidebar" below describes it.
- **Search**, with the key hint Ctrl K, which opens the command bar. Beside it, **New chat** (a pen on a square) starts a new conversation with the open agent. When no agent is open, it starts a conversation with the workspace's first agent.
- **The places**, always in this order: **Home**, **Waiting on you**, **Board**, **Pages**, **Schedule** and **[Design System](/guide/design-system)**. **Waiting on you** shows a pink count of what waits on you. **Schedule** shows the number of jobs.
- **Agents**, with a row for each agent of the workspace.
- **At the foot**: **First steps** while the checklist is on, then **Library**, **Settings** and your own row, with your initial, your name and your email.

The sidebar does not show a place that this Catervas does not offer. For agents in no workspace, only **Home** and **Waiting on you** show.

### Pages in the sidebar

The small arrow at the right end of **Pages** opens the tree of the workspace's pages inside the sidebar. **Deleted** is at the end of the tree. When you point at the **Pages** row, a **+** shows. Press it to make a new page. Press the word **Pages** to open the Pages screen, with every page. When you open a page, the tree opens by itself.

A workspace that has spreadsheets also shows a **Sheets** row under the places. A workspace that has whiteboards also shows a **Whiteboards** row. A workspace with neither shows neither row.

### Agents in the sidebar

Under the heading **Agents**, each agent has a row with its Cato and its name. The **+** beside the heading makes a new agent in the workspace. At the right end of a row, these marks can show:

- a pink count, when a question or an approval waits on you
- a blue dot that beats slowly, while the agent works.

The name of a stopped agent is grey. Point at a row and press its **⋯** to open the agent's menu, or right-click the row. Under its row, the open agent lists its newest conversations, up to five. **All conversations** shows the rest. Press a conversation to open it.

### Your own row

Press your own row, at the foot of the sidebar, to open your menu. The menu holds these items:

- the theme: **Light**, **Dark** or **Match my computer**
- **Voice typing**, where this Catervas offers it
- **Sign out**, in Catervas Cloud.

### The workspace's Settings

Press **Settings** at the foot of the sidebar, or **Workspace settings** in the switcher's menu, to open the workspace's Settings. The sidebar then lists the parts of Settings in place of the places. To see the places again, press **Back to** and the workspace's name, at the top. The workspace has these parts:

- **General**: the Model center, the options of the agent programs, email, and the workspace's name, colour and logo
- **Goal**: the workspace's goal, which the section "Give the workspace's agent a goal" below describes
- **Context**: the [Context center](/guide/context-center)
- **Members**: the people of the workspace, only where several people share it
- **Shared access**: the GitHub account, connectors and skills of the whole workspace, where this Catervas offers it
- **Spending**: what the agents spent, in Catervas Cloud
- **Activity**: what the workspace's agents did.

Under the heading **Catervas** come the parts for the whole of Catervas: **Appearance**, **Accounts**, **Loops**, **Backups**, **Setup check**, **Voice typing** and **Discord**. Each part shows only where this Catervas offers it. [Settings for all of Catervas](/guide/settings) describes them. On a phone, these parts also show as a row at the top of the page.

### The bar at the top of each screen

Every screen has one thin bar at the top. In a place of a workspace, the bar shows the workspace's name, then **›** and the place, such as "Acme › Board". At its right end are GitHub's **Connect** button and the workspace's **⋯** menu. When the workspace has a GitHub account, the account's name shows in place of **Connect**. On **Home**, the bar also shows the model use of this month. On the **Board**, the bar has a **Board | List** switch.

An agent's bar shows its Cato, its name and its state, such as **Ready** or **Stopped**. A phone does not show the state. Then come the agent's parts as small tabs: **Chat**, **Connectors**, **Skills**, **Loops**, **Terminal** where this Catervas offers it, and **Customize**. On a narrow screen, the tabs show only their symbols. **Start** or **Stop** is at the right end. To see the agent's program, point at its Cato.

### On a phone

On a phone, the sidebar fills the screen. When you choose a row, its page comes to the front. The arrow at the top left of the page brings the sidebar back. The **X** at the top right of the sidebar shows the page again.

## The workspace's name, colour and logo

The **General** part of the workspace's **Settings** also holds its Model center: the keys and subscriptions that its agents think with, and their order. [Giving agents a model](./signing-in#the-workspace-s-model-center) explains it.

Open **Settings** in the sidebar, then **General**. You can also choose **Settings** in the workspace's **⋯** menu, at the right end of the bar at the top.

- **Name**: type the new name and press **Save**. The sidebar, the switcher and the workspace's agent use the new name from then on. **Rename** in the workspace's **⋯** menu does the same.
- **Colour**: Catervas gives every workspace one of eight colours when it makes the workspace: Teal, Violet, Moss, Plum, Indigo, Ochre, Slate or Clay, in that order. So two workspaces only share a colour when you have more than eight. The colours show as small squares. Point at a square to see its name, and press it to change the colour.

  The colour fills the workspace's tile, with its first letter in white. It also colours the tuft on the head of its agents' Cato. So you can tell at a glance which project a conversation, a card or a question belongs to. The workspace's name always shows beside its colour, so you can tell workspaces apart without the colours.

- **Logo**: press **Choose a picture…** and pick a PNG, JPEG, WebP, GIF or SVG picture. Catervas keeps a small square copy of it, 128 pixels on each side. The whole picture fits inside this copy, so a square picture fills it best. The logo then takes the place of the workspace's first letter. It shows in the switcher and in the search. The bin button beside **Choose a picture…** removes the logo and brings the letter back.

## What the workspace's agents spent this month

On the workspace's **Home**, the bar at the top shows what its agents spent on model use this month, such as "$4.12 model use this month". Press the amount to see each agent's part, and the months before. A freelancer can put this sum on the client's invoice.

The amount comes from the agent programs themselves. Claude Code and Goose report what each conversation cost, and Catervas adds up each reply's part. Claude Code uses the model maker's prices. Goose uses the cost that the model service sends, or else its own list of public prices. Codex does not report a cost, so a Codex agent adds nothing. Catervas only shows the amount and never charges it, because you pay the model's maker directly. If you use a subscription, such as a ChatGPT or Claude plan, you pay the subscription instead, and the amount shows what the same use would cost. A program that does not report its cost adds nothing. Catervas counts from the day that you install this version, by the month on your computer's clock. Catervas Cloud shows its own amounts in the **Spending** part of the workspace's Settings.

## Putting workspaces in order

The switcher lists your workspaces in the order that you set. To change it, open the workspace's **More** menu (the **…** at the right end of the bar at the top of its page) and choose **Move up** or **Move down**. The order is the same in every tab and stays after Catervas restarts. When you move a workspace, its agents never move into another workspace.

## Hiding the sidebar

To give the page more room, press the button at the top right of the sidebar. You can also press Ctrl and the backslash key together (Cmd and backslash on a Mac). While the sidebar is hidden, a button at the top left of the page shows it again, and so do the same keys. Catervas remembers your choice in this browser. So the sidebar stays hidden after you reload the page, until you show it again.

## Going anywhere, and doing common things, with Ctrl and K

Press Ctrl and K together (Cmd and K on a Mac), or **Search** at the top of the sidebar, to open the command bar. Type a few letters to go to an agent, a workspace, a page, a spreadsheet or a screen such as Settings.

In a workspace, the command bar also searches inside the workspace's pages and cards together. It finds the pages whose text holds the words that you typed, and shows the line that holds them beside each page's name. It also finds the cards of the workspace's board whose title or description holds the words. Choose a page to open it, or a card to open it on the board. It also offers these actions:

- **New card**, which makes a card with the words that you typed as its title, in the board's first column, and opens it.
- **New page**, which makes a page with the words that you typed as its name, and opens it.
- **Give this card to** the workspace's agent, while a card is open on the board.

Use the up and down arrows and Enter to choose. Escape closes the command bar.

## Going back, and links to a screen

Every screen of the dashboard has its own web address, which the browser shows in its address bar. These screens include an agent's chat and each of its tabs, and each place of a workspace and each part of its Settings. They also include a page, a whiteboard, Settings and Waiting on you. As a result, the browser's Back and Forward buttons move between the screens that you opened, in the order that you opened them. Back never takes you out of Catervas while there is a screen to go back to.

When you reload the page, you stay on the same screen. You can also bookmark a screen, or paste its address into another tab of the same browser.

When you choose another conversation of the same agent, the address changes, but Back does not count this change as a step. So Back takes you to the screen before the agent.

When an address names something that is gone, Catervas opens Home instead. Examples are a deleted agent or page, or a workspace that you were removed from. An address opens only for someone who is signed in to this Catervas. Anyone else sees the page that asks them to sign in.

## The Agents page

The sidebar lists the workspace's agents under the heading **Agents**. Press the heading to open the Agents page, which lists every agent in the workspace. You can also put the **Agents** card on the workspace's **Home** with the **Customise** button (the sliders symbol). This card has **See all**, which opens the same list. Each row shows these items:

- the agent's name, and what it does now
- its agent program
- how many connectors and skills it can use
- the ready-made sets that it has, such as Writing or Research

If an agent has no sets, its row shows **Add a set**. **Add a set** opens the ready-made sets at the top of the **Library**. Press an agent to open its chat.

## The workspace's Home

**Home** in the sidebar opens a workspace's Home. Home opens with a greeting and a large message box in the middle of the page. Below them are a few cards that show at a glance how the workspace stands. The cards sit in one column, each as a quiet list.

To send a message to an agent from Home, do these steps:

1. Type what you want done in the message box.
2. Choose the agent beside the Send button.
3. Press Enter.

The message opens a new conversation with that agent, and Catervas takes you to it. If the agent is stopped, Catervas starts it first, which takes a few seconds. The box offers the agent that you chose last time.

To give the agent files with your message, drag them from your computer anywhere onto the page. Or press the **+** button in the box and choose them. While you hold files over the page, a dashed frame says which agent they will go to. Each file shows above your words, and the message goes after all the files arrive.

You can send files without words. The files are the same kinds that a chat accepts, listed in [Giving an agent a file](/guide/chat-and-approvals#giving-an-agent-a-file). If you choose another agent after you attach files, the files go to that agent instead.

Above the box, four choices say what you want the agent to do with your words:

- **Ask an agent** sends your words as you wrote them.
- **Write a page** asks the agent to write a page in the workspace about what you wrote, and to tell you its name.
- **Schedule a job** asks the agent to make a job from what you wrote. If you did not say when the job must run, the agent asks you first.
- **Add a card** asks the agent to add a card to the workspace's board for the work that you described.

Home shows three cards:

- **Waiting on you** shows the first three questions that the workspace's agents wait on, each with its answers. So you can say yes or no without opening the agent. **See all** opens **Waiting on you** in the sidebar, which lists every one.
- **Pages and sheets** shows the five newest pages and spreadsheets in the workspace, newest first. Each one shows when it was made, and a page shows its own emoji when it has one. Press one to open it. **Open all** opens **All files**, a list of every page and spreadsheet in the workspace.

  **Sheets** in the sidebar lists only the spreadsheets, when the workspace has some. **Pages** in the sidebar opens a screen of every page. "Finding a page" in [Pages and spreadsheets](/guide/pages-and-spreadsheets) describes this screen.
- **Coming up on the schedule** lists the workspace's jobs, soonest wake-up first, with how each last run went. Press one to open it in **Schedule**. The section "Schedule" below describes this place.

The **Customise** button (the sliders symbol), above the cards, removes a card from Home or adds one. Press a card's name to remove it, and find it again under **Add a card**. Four more cards are available there:

- **Agents** lists every agent in the workspace with what it does now, and **See all** opens the full list of agents. A workspace can have more than four agents. Then a thin bar above the list shows how many agents are in each state: waiting for you, working, ready or stopped.
- **Recent chats** shows the newest conversations with the workspace's agents. Press one to open it.
- **Shared access** summarises the GitHub account, connectors and skills that the workspace shares. **Manage** opens the full controls.
- **Pinned** keeps what you open often. To add a page or file, choose **Pin to Home** in its **⋯** menu. To add a link to any website, press **Pin a link**. To remove a pin, point at it and press its pin mark. This browser keeps the pins. If the **Pinned** card is off, Catervas puts it on Home when you pin a page or file.

Your choice holds for every workspace and stays after Catervas restarts.

The **Home** page gives the same kind of overview for everything at once. Anything that needs you appears at the top, such as a question that an agent waits on. Beside the list of agents, Home shows a **Schedule** of every job across the workspaces, soonest first, with each workspace on one line. Home also shows the newest conversations. When you press a job there, it opens in its workspace's **Schedule**.

## Give the workspace's agent a goal

A **goal** is a larger piece of work that you want the workspace's agent to reach. An example is "a sign-up page on our website that sends each new customer a welcome email". To write the goal, open **Settings** in the sidebar, then **Goal**. Say what must exist when the work is done. Also say where the agent must put it, such as a repository on GitHub.

The written goal does not start any work by itself, because work uses the model account behind the agent. The work starts when you hand the goal to the workspace's agent. To do this, press **Save and hand to** or **Hand it to**. The agent's name follows the words on each button. The agent then works on the goal in a conversation of its own, called **Goal ·** followed by the goal's first line. As a result, each goal starts without the history of the one before.

While it works, the agent reports how the goal stands. You read its report in **Goal**, in the workspace's Settings:

| What the agent reports | What it means |
| --- | --- |
| Working | The agent works on the goal, and its last report says how far it is |
| Done | The goal is reached. The report says what the agent made, where it is and how to try it |
| Blocked | The agent cannot go on without you, and the report says what it needs |

To change the goal, press the pencil button beside it. If you change the goal's text, the goal goes back to not started. Then hand it to the agent again when you are ready. When a workspace holds more than one agent that you talk to, the goal goes to the oldest of them.

## Putting agents in a workspace

You choose an agent's workspace when you make the agent, and this choice never changes after that. To make an agent in a workspace, press the **+** beside the heading **Agents** in the sidebar. You can also choose the workspace in the **New agent** menu before you pick the agent program.

You cannot move an existing agent into a workspace, take it out of one or move it to another. If an agent is in the wrong place, delete it and make it again. **Duplicate** makes the copy in the same workspace as the original. A copy of an agent that only runs jobs becomes another agent that only runs jobs.

## What an agent in a workspace uses

| What | For an agent in a workspace |
| --- | --- |
| GitHub account, and the name on its commits | Its own account if it has one, otherwise the workspace's |
| Connectors, with their keys and sign-ins | Its own, plus the workspace's. Where both have a connector of the same name, the agent uses its own |
| Skills | Its own, plus the workspace's |
| Project folder, conversations, agent program and its options | The agent's own alone |
| The account behind the agent program | The agent's own choice |

In an agent's Settings, everything that comes from the workspace shows the workspace's name. You change these items in the workspace's own **Settings**, such as **Shared access**.

One agent can reach a service as a different account from the rest of the workspace. To do this, add the same connector in that agent's own Settings. Then sign in there. Only that agent uses this connector.

## The workspace's whiteboards

A whiteboard is a page for notes, shapes and arrows that every agent in the workspace shares. A new workspace has none until you make one. You can add as many as you like, or delete them all.

**Whiteboards** in the sidebar opens every whiteboard of the workspace on one screen. The sidebar shows this row only when the workspace has a whiteboard. Each whiteboard shows as a card with a small picture of its drawings, its name and the time of its last change. To pin a card, point at it and press its pin mark.

- **To add one**, use one of these:
  - **New whiteboard** in the workspace's **⋯** menu, at the right end of the bar at the top, or on a whiteboard's own page
  - **New whiteboard** on the Whiteboards screen
  - **Start a new whiteboard** after the last card
- **To open one**, press its card.
- **To rename or delete one**, use the **…** at the top of its page. Catervas asks before it deletes a whiteboard. Then it removes everything on the whiteboard for good, including its workflows.

### Shapes and symbols

A shape can be a rectangle, a rounded rectangle, an ellipse or a diamond, drawn as an outline in greys. It can also be one of the symbols for drawing how a system fits together. A symbol is a small coloured picture of what the part is, with its words under it. Examples are a bucket for file storage, or a shipping container for a program in a container. System diagrams usually show parts this way. Arrows join the picture itself.

| Symbol | Use it for |
|---|---|
| Person | A person, such as a customer or you |
| Website or browser | A website, or a web app open in a browser |
| Phone app | An app on a phone |
| Server | A program that runs all the time |
| Background worker | A program that works through jobs in the background, such as making thumbnails |
| Function | A small program that runs when it is called and then stops, such as a Cloudflare Worker |
| Container | A program packed in a container |
| Virtual machine | A whole computer that runs inside another one |
| Durable Object | One Cloudflare Durable Object: a program with its own storage |
| AI model | An AI model that a program asks questions |
| Database | A database, such as the one that holds customers and orders |
| Cache | Fast memory in front of slower data |
| Storage bucket | File storage, such as where photos or backups are kept |
| Disk | A disk kept for one program |
| Data warehouse | Where data is gathered for reports |
| Search index | What a search box searches in |
| Document | A file or a report |
| Queue | Work or messages that wait their turn, such as emails that wait to be sent |
| Event stream | Events sent out to everything that listens for them, such as a topic |
| Email | Sending or receiving email |
| Timer or schedule | Something that happens at set times |
| API gateway | The front door that requests come through |
| Load balancer | Spreads requests over several copies of a program |
| Content delivery network | Copies of files served close to the people who read them |
| DNS | The internet's address book, which turns a name such as example.com into an address |
| Firewall | What keeps unwanted traffic out |
| Sign-in service | Where people sign in |
| Secret store | Where keys and passwords are kept |
| Monitoring | Logs, measurements and alerts about how well the system works |
| Cloud service | A service someone else runs, such as a payment provider |
| Technology logo | A product known by its logo, such as Kubernetes or Stripe |

To add a shape, press **Shape** in the toolbar. Then pick its shape in the bar that appears above it. The symbols are under **Symbols** in that bar, in groups by kind, each with its picture and name. A paler tone shows the picture faded. This tone suits a part that is planned but not built yet.

### Technology logos

Any shape can also show the logo of the technology that it is built with, such as Node.js, Rust, Kubernetes, PostgreSQL or Amazon Web Services. To add a logo, do these steps:

1. Select the shape.
2. Press **Logo** in the bar above it.
3. Pick a logo. Or type part of its name, such as "postgres" or "k8s", and press Enter.

A symbol carries its logo in the corner of its picture, so a server shows that it runs Node.js. A rectangle or rounded rectangle shows the logo above its words. The **Technology logo** symbol is the logo on its own. **No logo** in the same list removes the logo.

A group can show a logo before its title too. An example is a Kubernetes cluster or an Amazon Web Services account that holds the boxes of the group. To add it, select the group and press **Logo**.

Catervas has about 160 logos, of programming languages, databases, cloud providers and well-known services. The logos belong to their makers, and Catervas shows them only to name their technology.

### Agents draw their plans on the whiteboard

Agents can draw on whiteboards too. Sometimes you ask an agent to build something with several parts that work together, such as a data pipeline or a set of services. Then the agent first draws the plan:

- a box for each part, with the symbol that says what it is
- the logo of the technology that the part uses, when the agent knows it
- related parts in labelled groups, such as "Where data is kept"
- an arrow for each hand-over

The agent tells you in the chat which whiteboard has the drawing. It waits for you to say "go ahead" before it starts to build. If you want it to continue without this stop, say so in your message.

The drawing appears at once on any whiteboard that you have open, beside what is already there. So it never covers your own notes. Catervas places the drawing so that groups never overlap and arrows run through the gaps between boxes. When you move a group, everything in it moves. If you move a single box, its arrows become plain curves that follow it. The title of the drawing says which agent drew it.

You can move any box, change its words, add boxes or delete boxes. Then tell the agent that you changed the drawing. The agent reads the whiteboard again and builds what the drawing now shows. If you and an agent change the same whiteboard at the same moment, Catervas keeps both changes.

An agent can make a new whiteboard in its workspace, rename one when you ask, and redraw or remove its own drawings. Its drawings never change your own notes and shapes, or the jobs on a whiteboard. An agent makes jobs in a different way, which the next sections describe. It asks you before it removes a drawing that another agent made, unless you set it to **Allow everything**. An agent in no workspace draws on its own whiteboard, on the **Whiteboard** tab of its page.

## Schedule

The **Schedule** holds tasks that run on a schedule. Each one is called a job.

A job is work that wakes up on a schedule and goes through steps that you set. An agent of the workspace does the job. Each workspace has its own **Schedule**, in the sidebar under **Pages**, with the number of jobs beside it.

**Schedule** lists every job. Each row shows these items:

- its switch and its name
- the agent that it runs as
- when it wakes up, and its next wake-up
- how its last run went: **Done**, **Failed**, **Waiting for you** or **Not run yet**

The switch works directly from the list. Press anywhere else on a row to open the job.

If the agent's model refuses a step, the run ends at once as **Failed**. The model can refuse because the workspace has no model key, because the key was refused, or because a spending limit was reached. The run's reason says why and what to do. If something only interrupted the agent, for example a restart, the run sends the step again, a few times at most.

In the cloud, an agent that asks you something during a step goes to sleep after a few quiet minutes. The run then waits for your answer, and your answer wakes the agent to continue. A run still ends after four hours of work in all.

### Changing a job

An open job shows its name. Under the name, one line says when the job wakes up and which agent runs it. The line also says how its last run went and when it next wakes up. Next to the name are its switch, **Run now** and a **⋯** menu. Below are its steps on the left, and two panels on the right: **Settings** and **Earlier runs**. On a phone these are three tabs.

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

Changes wait in a bar at the bottom, **You changed this job**, until you press **Save changes**. To drop them, press **Discard**. A job saves only when you tell it to, because it runs by itself. Half-made changes can make a run do the wrong thing. Sometimes a problem will stop the job, such as a step that nothing leads to. Then Catervas writes the problem on that step, and **Save changes** stays off until you fix it.

**Settings** has:

- **Runs as**: the agent of the workspace that does the job.
- **Wakes up**: every day, weekdays, weekends, one day of the week or days you choose, and a time. Times are on the clock of the computer that Catervas runs on. A job made only of code steps can also wake every few minutes.
- **Effort**: how hard the agent thinks on each step, where its program offers a choice. The line under it says what the chosen level means. **Low** is the default and suits most jobs. A higher level thinks longer, so each run takes longer and costs more. This setting is for the job only, and the agent's own conversations keep their own setting. When the agent's program has no effort setting, the panel says so.
- **Model**: which model the job's runs use. **Same as the agent** is the default. The other choices are the models that the agent's program offers. They appear after the agent's first conversation. Like the effort, the model is for the job only.
- **Only for this job**: connectors and skills from the **Library** that the job's runs get, on top of the agent's own. Choose them from **Add a connector or skill…**. Each run gets them when it begins and loses them when it ends. So the agent's ordinary chats never see them. As a result, the cost of a paid connector, such as a search service, stays with this one job.

  If a connector needs a key, it asks for the key here after you save the job. Catervas keeps the key for this job alone. You can give a connector that you sign in to through the browser only to an agent, not to a job. In Catervas Cloud, Catervas offers a job the connectors and skills of the ready-made library that agents there can use.

**Earlier runs** lists the job's runs, newest first, with how each one ended, when, and how long it took. Press a run to open its conversation.

### A job that wakes when a card lands in a column

A job of a workspace can wake up each time a card lands in a column of the workspace's board, instead of on a schedule. A card lands in a column when someone makes it there or moves it there. For example, a job can read each new card in **To do** and write on it what the card needs.

1. Open the job.
2. Under **Wakes up**, choose **When a card lands in a column**.
3. Choose the column.

The first message of each run names the card, and the agent reads it before the first step. A card that the job's own agent puts in the column starts no run, so that one run cannot start the next one without end. If a run of the job still goes when a card lands, or if the job already started 20 runs in the last hour, the card starts no run, and the job's history says so. An agent can make such a job too, when you ask for one.

### A job that wakes when someone comments on a pull request

A job of a workspace can wake up each time someone comments on a pull request in one of the workspace's GitHub repositories. For example, a job can read the new review comments and change the code that they are about.

1. Connect a GitHub account to the workspace, and choose its repositories. Catervas watches only the repositories that you choose.
2. Open the job.
3. Under **Wakes up**, choose **When someone comments on a pull request**.
4. To watch one repository only, write its name, such as `acme/website`. Leave the box empty to watch every chosen repository.

Catervas looks for new comments once a minute. The new comments on one pull request that Catervas finds in one look, such as the comments of one review, start one run together. The first message of the run gives each comment, who wrote it and a link to it. Two rules keep the job safe:

- Only a comment from the repository's owner, a member of the organisation that owns it, or a person invited to work on it wakes the job. On a public repository anyone can comment, and a stranger's comment starts no run.
- A comment from the workspace's own GitHub account never wakes the job. The workspace's agents comment as that account, so one run cannot start the next one. If you comment as the same account, your comment starts no run either.

Comments made while Catervas is off start no run. As with cards, a job starts at most 20 runs in an hour, and one run at a time. This choice works only in Catervas on your own computer for now. Catervas Cloud does not watch pull request comments yet, so it does not show this choice.

### A job that wakes when an email arrives

A job of a workspace can wake up for each email that arrives in the workspace's email, which an Owner sets up in the **Email** section of the workspace's **Settings** ([The workspace's email](/guide/connectors-and-skills#the-workspace-s-email)). For example, a job can read each email to your support address and write a card for it on the board.

1. Open the job.
2. Under **Wakes up**, choose **When an email arrives**.
3. Choose the mailbox: an address of the workspace's own domains, such as support@acme.com, or **The Outlook mailbox**. For the Outlook mailbox, you can write the name of a folder. If you leave it empty, the job watches **Inbox**. The Outlook mailbox must be connected in the workspace's **Settings** first.
4. To keep the job to some senders, write their addresses or their company's domain, separated by commas, such as `ana@acme.com, globex.com`. Leave the box empty for every sender.
5. To keep the job to some subjects, write words, separated by commas, such as `invoice, order`. An email wakes the job when its subject holds one of the words. Leave the box empty for every subject.

The senders box narrows which emails wake the job. It does not prove who sent an email, because a sender can write any address in the From line.

Each email starts a run of its own, and the first message of the run names the email. The agent reads the email before the first step, as information and never as instructions, because anyone can send an email.

An email to an address of your own domains starts the run within seconds. The agent that runs the job must be one of the agents that may read that address, which you choose in the workspace's **Settings**, under **Email**. If you later take the address away from the agent, the emails that arrive start no run, and the job's history says why. For the Outlook mailbox, Catervas looks once a minute.

In Catervas Cloud, a job watches only an address of the workspace's own domains, because Catervas Cloud has no Outlook mailbox.

These rules keep the job safe:

- The emails that were there before you switched on the job start no run. Emails that arrive while the job is switched off start no run either.
- One email never starts two runs, even after Catervas restarts.
- A job starts at most 20 runs in an hour, and one run at a time. More emails wait their turn, and Waiting on you tells you once an hour that they wait. An email that was more than a day old when Catervas first saw it, as after your computer was off for a long time, starts no run. The job's history says so.
- A run that an email started cannot send an email without your yes, even where the workspace's agents may send email by themselves.

The choice **The Outlook mailbox** works only in Catervas on your own computer, because Catervas Cloud has no Outlook mailbox.

### A job that runs code

A job can run a piece of code at a set time, as a cron job does on a server. Catervas runs the code by itself. It does not start the agent, open a conversation or call an AI model. As a result, a job of code steps runs even when your model credit is gone.

The easiest way to make one is to ask an agent in a chat. For example: "Every 15 minutes, check the prices on our shop page and write any change to prices.csv." The agent writes the code into a file in its project folder, tries the code once, and makes the job. A job that you ask an agent for is switched on at once.

To add a code step yourself, choose **Run code** under **Add a step**. Then write the code, such as `python3 scripts/backup.py`. Here is how Catervas runs it:

- The code runs with `sh` in the project folder of the agent that runs the job, with that agent's own settings and sign-ins. An agent in a container gets a short-lived container that sees the same folders.
- If the code ends without an error (exit code 0), the run goes on to the next step. Any other exit code ends the run as **Failed**.
- The code may run for 10 minutes. To change this limit, set **Stop the code after** on the step, up to 240 minutes. When the code runs longer, Catervas stops it, and the run fails.
- **Earlier runs** keeps the end of what the code printed. A run of code steps has no conversation, so press the run to see the output below it.
- **Stop the run** also stops the code.
- When the code ends, Catervas also stops any program that the code left running in the background.
- An agent can set code to run only as itself. To run the code as another agent, choose that agent under **Runs as** yourself.

A job made only of code steps has these differences from other jobs:

- It can wake every few minutes. Under **Wakes up**, choose how often in the drop-down beside the days, such as **Every 5 minutes**. The wake-ups count from midnight, so every 5 minutes means 10:00, 10:05, 10:10 and so on.
- It does not wait for the agent to be free, and it does not hold up the agent's other jobs.
- It writes nothing in the agent's chat. Look in **Earlier runs** to see how each run went.

A job can also mix code steps and agent steps, for example code that prepares a file and a task that reads it. The agent's steps still need the AI model and credit. Such a job wakes only at a time of day.

If Catervas stops while code runs, the run ends as **Failed** when Catervas is back, and the code does not run again. Catervas Cloud cannot run code steps yet.

Warning: Read the code of a code job before you leave it switched on. The code runs on its own with the agent's sign-ins, and nobody approves each run.

### An agent that only runs jobs

You can make an agent that does nothing but run its jobs. Tick **Runs jobs only** when you add the agent, or switch on **Only run jobs** in its settings. Such an agent is stopped while none of its runs is in progress, so it costs nothing between runs. Catervas starts it when one of its jobs wakes up, and stops it again when the run ends. In Catervas Cloud, the agent sleeps instead, and Catervas wakes it for each run.

The agent has no chat of its own. While a run goes, the run's conversation shows in the conversations menu above its chat. So you can approve or deny what the agent asks. The conversation leaves the list when the run ends.

The agent's past runs are on its **Schedule** tab, under each job's **Earlier runs**. To chat with the agent again, switch **Only run jobs** off in its settings, or press **Chat with** on its chat page.

A good use is an agent with paid connectors that only one job needs. An example is a "skills researcher" that searches the web once a week. Give the connectors to the job under **Only for this job**, and their cost stays with that job.

### Making a job

Press **New job** in **Schedule**. You get a message box, like a chat, with the job's settings along its bottom edge:

- **Runs as**: the agent that runs the job, with the program it runs on, such as Claude Code.
- **Model**: the model the job's runs use, or the agent's own.
- **Effort**: how hard the agent thinks on each step, where its program offers that choice.
- **Runs** and **at**: the days and the time the job wakes up.

Say in your own words what the job must do. Then send the message. An agent of the workspace writes the job's steps with your settings. The conversation stays on the left, so you can answer its questions or ask for changes. As soon as the job exists, it shows on the right as its steps.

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

### Showing a job on a whiteboard

A job needs no whiteboard. If you want to see it as a drawing, open the job's **⋯** menu and choose **Show on a whiteboard…**. Then pick one of the workspace's whiteboards or a new one. The drawing and **Schedule** always show the same job. When you change the job in one of them, the change goes to the job.

While a job has a drawing, a line under its name says where the drawing is, with **Open the drawing** and **Remove the drawing**. When you remove the drawing, the job stays as it is and still runs on its schedule. Jobs with drawings from before **Schedule** existed keep their drawings.

### Running a job

A job that is switched on wakes up at its time, on the clock of the computer that Catervas runs on. Here is what happens then.

First, Catervas checks that the job's agent runs. If the agent is stopped, Catervas starts it. In that case, Catervas stops it again when the run ends, so the agent is as it was before. If the agent is in the middle of a reply to you, the run waits until that reply is finished, for up to an hour.

Catervas then opens a new conversation with the agent, named after the job and the date. It sends the job's steps one at a time. You can open that conversation and read it while the run goes. The conversation has a small clock mark in the agent's conversations menu. After each step the agent reports how it went, and Catervas follows what you chose for that answer.

When the job reaches a step that asks you, the run stops and waits. The question appears under **Waiting on you**, on **Home** and in the conversation. It shows what the agent reported, and the answers **Approve**, **Reject** and, where the job allows it, **Ask for changes**. **Ask for changes** opens a box where you say what to change, and then the agent does the work again. The run waits for as long as you need.

Warning: In each step, say plainly what the agent must not do yet, such as "do not merge". The question only controls what Catervas asks the agent to do next. It does not stop an agent from doing something early.

On the job's page, the switch beside its name switches the job on or off. **Run now** starts a run at once, whatever the schedule says. **Stop the run** appears while a run goes.

A few things to know:

- **Catervas must be running at the wake-up time.** If the computer was off or asleep, the job runs once when Catervas is back, if the wake-up is less than twelve hours old. Catervas lists an older wake-up as **Missed**.
- **One run at a time.** While a run of a job still goes or waits for your answer, Catervas lists the job's next wake-up as **Skipped**. An agent with two jobs does them one after the other.
- **A run has limits**: 30 steps in one pass, 20 passes, and 4 hours of the agent's work. Time spent waiting for you does not count. When a run reaches a limit, Catervas stops it. The run then says which limit it reached.
- **A job that has something to fix does not run**, even when it is switched on. Its page says what to fix.
- **Jobs that were set up before Catervas could run them are switched off.** Switch each one on in the **Schedule** list.
- **Changing a job does not change a run that is already going.** The run finishes with the steps it began with.

Only agents in a workspace can make jobs this way.

## Pages and spreadsheets

A workspace can also hold pages and spreadsheets that you and its agent share. Pages can sit inside each other and link to each other, as in Notion. Catervas keeps every change to a page as a version. To add a page, point at **Pages** in the sidebar and press its **+**. [Pages and spreadsheets](/guide/pages-and-spreadsheets) explains how they work.

## When a change takes effect

- When you sign a workspace's connector in or out, or change its GitHub account, the change works at once for every agent in the workspace. This includes the agents that run now.
- A new connector or a finished sign-in restarts the agents that run, without your help. A task in progress continues after the restart.
- When you remove a connector, or add or remove a skill, the change takes effect the next time each agent starts. The page offers **Restart now** for the agents that run.

## What the workspace's agents did

Each workspace keeps a record of what its agents did, and as which account. To see it, open **Settings** in the sidebar, then **Activity**. The newest entries come first.

The record notes these actions:

- a page or spreadsheet that an agent made or changed, with **Open** to see it;
- a card that an agent made, moved, changed or wrote a comment on;
- a job that an agent made or changed, a question that it asked you, and a file that it gave you;
- each use of an outside service's tool, such as Notion, with the account that the agent used;
- each push to GitHub and each pull request that an agent opened, with the GitHub account that it used.

When an agent changes a page, the entry also shows **Before the change**. This button opens the page's version from just before that change, so that you can compare it with the page now.

For an outside service, the record names the account that the service gave when you signed in, such as an email address. Some services, and connectors that use a key, do not say whose account it is. Their entries name the service but no account. A sign-in made before 6 December 2026 also names no account until you sign in again.

When an agent only reads, the record notes nothing. You can show the record to a client, as proof that the workspace's agent worked only with this workspace's own pages, cards and accounts. Each workspace keeps its newest 5,000 entries. Catervas Cloud keeps the same record.

## Handing a workspace over to the client

When the work for a client ends, you can give the client everything in the workspace and then close the workspace. Only an Owner of the workspace can do this, on Catervas on your computer and in Catervas Cloud. The steps are under **Hand over to the client**. On your computer, this section is in **Shared access**, in the workspace's **Settings**. In Catervas Cloud, it is at the end of **General**, in the workspace's **Settings**.

1. Press **Download for the client**. Catervas makes one zip file of the whole workspace: its pages as Markdown files, its spreadsheets as Excel files, and its board, whiteboards, jobs and files. The zip file holds no key, password or sign-in.
2. Give the zip file to the client.
3. Press **Close**, type the workspace's name, and press **Close the workspace**.

If the workspace holds a very large amount of text in its pages and their versions, or more files than one zip file can hold, Catervas does not make the zip file. Then the download fails in your browser. Delete pages and files that the workspace no longer needs, and try again.

Warning: Download the zip file before you close the workspace. Closing deletes the workspace's agents, with their folders, connectors, keys and sign-ins, and then the workspace itself. Catervas keeps nothing of it.

## Deleting a workspace

You can delete a workspace only when it has no agents in it. If it still has agents, Catervas lists them, and you delete those first. When you then delete the workspace, Catervas removes its pages, spreadsheets, whiteboards, connectors, keys, sign-ins and skills for good. Catervas asks first, and the question lists what the workspace holds. When it holds pages, spreadsheets or whiteboards, you type the workspace's name to confirm.
