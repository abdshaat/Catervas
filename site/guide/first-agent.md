# Your first agent

## The first question, and your checklist

While you have no workspace, the dashboard opens on **Set up your first project**. Every project gets its own workspace and its own agent, so give each product or client a project of its own. The page has three parts:

1. **What is the project called?** Type the name of one product or one client, such as "Acme Studio". The workspace takes this name, and you can rename it later.
2. **What kind of project is it?** Choose one of six kinds: **Software product**, **Financial management**, **Content generation**, **Marketing**, **Client work** or **Something else**. The first four are [ready-made spaces](/guide/workspaces#ready-made-spaces): the workspace starts with board columns, starter pages and a job for that kind of work.
3. **Connect**, with GitHub's logo. After you press **Make the workspace**, this part signs the new workspace in to GitHub on the same page. GitHub is where code is kept. The workspace's agents then work as your GitHub account.

For **Something else**, you can describe the project in a few words. Catervas keeps those words to remember what the project is for.

Above **Make the workspace**, a yellow figure shows the workspace's agent: **Cato**, Catervas's own agent, built on Goose. If Cato is not on your computer yet, Catervas installs it for you when it makes the workspace, a download of about 11 MB. To choose another agent program, press **Other agent programs**. **Make the workspace** makes the workspace and its agent. Then sign the workspace in to GitHub in the third part:

- On your own computer, choose one of the GitHub accounts that this computer is signed in to.
- In Catervas Cloud, press **Sign in**, with GitHub's logo. GitHub shows a short code. Press the copy symbol to copy the code, then press **Open**. Type the code on GitHub and confirm. The page sees by itself when you are done.

**Open the workspace** takes you to the workspace's Home. You can also connect GitHub later, from the GitHub button at the right of the workspace's tabs. Each later product or client gets a new workspace, from the switcher at the top left.

The kind you chose gives you a short checklist on your workspace's Home, under the message box, called **First steps**. The checklist takes you to a first finished piece of work and shows you the main places. Every checklist starts with three steps: make the workspace, add an agent to it and sign the agent in. Then the checklist shows you **Waiting on you**, a place on the dark bar on the left. In this place, agents ask for your yes before they act.

The last steps depend on the kind of project. For **Client work**, the agent writes a brief for the client into a page. For **Software product**, you connect GitHub and ask for one small change. For **Financial management**, you connect the service that keeps your books, such as QuickBooks or Harvest, and give the agent a first task with it. For **Content generation**, the agent writes a first draft into a page. For **Marketing**, you switch on the weekly content plan in **Schedule**. Each step has a button that takes you to the place where you do it, or does the step where it is, such as **Connect** with GitHub's logo. The step ticks itself when the work is really done. A **First steps** row at the foot of the list beside the dark bar shows your progress from any page.

The **×** at the top right of the checklist hides it from Home. The **First steps** row stays at the foot of the list beside the dark bar and says **Show**. Press it to show the checklist again. **Choose another**, on the checklist, changes the kind of project.

## Making an agent by hand

The first time you open the dashboard, it lists Cato first, then the other agent programs that Catervas found on your computer under **Other agent programs**, each with its logo. Catervas installs Cato itself when you start a Cato agent. The small **i** beside a name shows its version, and the round arrow looks for the programs again. Catervas lists the programs that it did not find under **Not installed on this machine**. To install one of these programs, do these steps:

1. Press **Install**.
2. Check the command that Catervas shows you.
3. Confirm. Catervas installs the program and finds it at once.

**How to install** opens the makers' own instructions instead. To make an agent, you make a few choices, and you do not type file paths.

## 1. Choose an agent program

Press **Start an agent** next to the program that you want, such as Cato. Your first agent always goes into a workspace. This workspace is the one that you made on **Set up your first project**. Every new workspace that starts with an agent gets one Cato, whatever program your other agents use. If Catervas cannot make it at once, it makes it when it starts again. It never makes a second one, and it never adds one to a workspace that you made earlier.

An agent made with a new workspace takes its name from the workspace, such as "My first workspace-agent". The new workspace starts with a page called **Welcome** that introduces the main places. A workspace made on **Set up your first project** gets a Cato agent on this computer at once, unless you chose another program. The checklist's step **Add an agent to it** then ticks itself.

You cannot move an agent into a workspace later, and only agents in a workspace can use pages, the board and jobs. A workspace can hold several agents. Later, you can make another agent with one of these controls:

- the **+** on the workspace's row in the list beside the dark bar
- **New agent** on a workspace's Home

[Workspaces](/guide/workspaces#several-agents-in-one-workspace) explains what the agents of one workspace share.

If the program that you want is not in the list, it is not installed or Catervas cannot find it. Run `catervas doctor` to see why.

## 2. Choose where it runs

Catervas asks **Where should this agent run?**

- **In a container**, marked **Recommended**, runs the agent inside its own Docker container, separated from your files and from your other agents. This choice needs Docker. When Docker does not run, Catervas disables this choice and shows the reason.
- **On this computer** starts the agent at once as an ordinary program. It can use the programs and tools that you already have. But it is not separated from your own files or from your other agents on this computer. Choose it only for an agent that you trust.

[Where agents run](/guide/where-agents-run) explains the difference in more detail. The choice applies to this agent only.

## 3. Bring over your existing setup, or start fresh

If you already use that agent program yourself, Catervas asks whether to copy your existing setup. It also tells you what it found, for example "It has instructions, 2 skills".

- **Bring it over** copies your instructions, settings, skills and connectors into the new agent.
- **Start fresh** gives an agent with nothing of yours in it.

Catervas makes the copy one time only. What the agent learns or changes after that stays with the agent, and nothing that it does changes your own setup.

## 4. Give it a model

The agent needs an AI model, because Catervas provides none. You pay the model's maker directly. The model goes in the workspace's Model center, and every agent of the workspace uses it. No agent has a key or account of its own. A new Cato agent asks for a model in its chat, in the box **Connect Cato to a model**. The box takes a ChatGPT plan, an Anthropic API key, a Claude subscription token or an OpenRouter key. [Giving agents a model](/guide/signing-in#connect-cato-to-a-model) tells each way. You can also add keys in the workspace's **Settings**, in the Model center.

## 5. Talk to it

Type in the box at the bottom of the chat and press Enter. The agent's replies, each tool that it uses and each request for your permission all show in the same conversation.

## What to do next

- [Connect GitHub](/guide/github) so the agent can work on your repositories as its own GitHub account.
- [Add connectors and skills](/guide/connectors-and-skills), such as Notion or a code review skill.
- [Choose how often it asks for permission](/guide/chat-and-approvals#approvals).

## Other ways to make an agent

**Duplicate** an existing agent from its ⋯ menu. The copy has the same settings, connectors and skills, with a new history and an empty project folder. Catervas does not copy sign-ins made in the browser, so the copy signs in for itself.

**Start from a saved file.** You can save any agent as a file from its Settings, under **Manage**, with **Save as a file**. The file holds the agent's settings, connectors and skills, and never a key or a sign-in. To make an agent from the file, choose **Start from a saved file** on the first screen, or **From a saved file** under New.

::: warning Only open saved files you trust
Warning: Open a saved agent file only if you trust it. A saved agent can include connectors that are programs, and the agent runs them when it starts.
:::
