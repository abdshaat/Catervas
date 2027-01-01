---
title: "Set up your first project and agent"
description: How to name your first project, choose Claude Code, Codex or Gemini, choose where the agent runs and connect an AI model.
---

# Your first agent

## The first question, and your checklist

A new installation opens **Welcome to Catervas**. Sign in to your [Catervas account](/guide/catervas-account) or select **Continue without an account**.

To choose the project type and connect GitHub, select **Set up step by step** on [Quick Start](/guide/quick-start). To return before you create the project, select **Back to Quick Start**.

The longer setup starts on **Set up your first project**. Every project gets its own workspace and its own agent, so give each product or client a project of its own. The page has three parts:

1. **What is the project called?** Type the name of one product or one client, such as "Catervas website". The workspace takes this name, and you can rename it later.
2. **What kind of project is it?** Choose one of six kinds: **Software product**, **Financial management**, **Content generation**, **Marketing**, **Client work** or **Something else**. The first four are [ready-made spaces](/guide/workspaces#ready-made-spaces): the workspace starts with starter pages, a ready-made set of skills and connectors, and a job for that kind of work.
3. **Connect**, with GitHub's logo. After you press **Make the workspace**, this part signs the new workspace in to GitHub on the same page. GitHub is where code is kept. The workspace's agents then work as your GitHub account.

For **Something else**, you can describe the project in a few words. Catervas keeps those words to remember what the project is for.

Above **Make the workspace**, **Its agent** shows the agent program of the workspace's agent. Choose **Claude Code**, **Codex** or **Gemini**. If no program is available, choose **Install** beside the program you want. **Make the workspace** makes the workspace and its agent. Then sign the workspace in to GitHub in the third part: choose one of the GitHub accounts that this computer is signed in to.

**Open the workspace** takes you to the workspace's Home. You can also connect GitHub later, from the GitHub button at the right end of the bar at the top. Each later product or client gets a new workspace, from the switcher at the top of the sidebar.

The kind you chose gives you a short checklist on your workspace's Home, under the message box, called **First steps**. The checklist takes you to a first finished piece of work and shows you the main places. Every checklist starts with three steps: make the workspace, add an agent to it and sign the agent in. Then the checklist shows you **Waiting on you**, a place in the sidebar on the left. In this place, agents ask for your yes before they act. An answer that you give an agent in its chat finishes this step too.

For **Something else**, the checklist also shows **Connect GitHub and choose a repository**. Work on code starts from that repository. If your work has no code, press **Skip this step**.

The last steps depend on the kind of project. For **Client work**, the agent writes a brief for the client into a page. For **Software product**, you connect GitHub and ask for one small change. For **Financial management**, you connect the service that keeps your books, such as QuickBooks or Harvest, and give the agent a first task with it. For **Content generation**, the agent writes a first draft into a page. For **Marketing**, you switch on the weekly content plan in **Schedule**. Each step has a button that takes you to the place where you do it, or does the step where it is, such as **Connect** with GitHub's logo. The step ticks itself when the work is really done. A **First steps** row at the foot of the sidebar shows your progress from any page.

The **×** at the top right of the checklist hides it from Home. The **First steps** row stays at the foot of the sidebar and says **Show**. Press it to show the checklist again. **Choose another**, on the checklist, changes the kind of project.

## Making an agent by hand

The first time you open the dashboard, it lists the agent programs that Catervas found on your computer, each with its logo. The small **i** beside a name shows its version, and the round arrow looks for the programs again. Catervas lists the programs that it did not find under **Not installed on this machine**. To install one of these programs, do these steps:

1. Press **Install**.
2. Check the command that Catervas shows you.
3. Confirm. Catervas installs the program and finds it at once.

**How to install** opens the makers' own instructions instead. To make an agent, you make a few choices, and you do not type file paths.

## 1. Choose an agent program

Press **Start an agent** next to the program that you want, such as Claude Code. Your first agent always goes into a workspace. This workspace is the one that you made on **Set up your first project**. If Catervas cannot make the agent of a new workspace at once, it makes it when it starts again. It never makes a second one, and it never adds one to a workspace that you made earlier.

An agent made with a new workspace takes its name from the workspace, such as "My first workspace-agent". The new workspace starts with a page called **Welcome** that introduces the main places. A workspace made on **Set up your first project** gets its agent on this computer at once, on the program that you chose. The checklist's step **Add an agent to it** then ticks itself.

You cannot move an agent into a workspace later, and only agents in a workspace can use pages, threads and jobs. A workspace can hold several agents. Later, you can make another agent with one of these controls:

- the **+** beside the heading **Agents** in the sidebar
- **New agent** on a workspace's Home

[Workspaces](/guide/workspaces#several-agents-in-one-workspace) explains what the agents of one workspace share.

The menu shows a name for the agent, made from the name of the workspace. You can change it there, and also later.

If the program that you want is not in the list, it is not installed or Catervas cannot find it. Run `scripts/catervas.sh doctor` to see why.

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

The agent needs an AI model, because Catervas provides none. You pay the model's maker directly. The model goes in the agent's own Model center, and no other agent uses it. A new agent asks for a model in its chat. The box there also says where the agent runs, when that is this computer. For Claude Code, you sign in to Claude or paste an Anthropic API key. For Codex, it takes a ChatGPT plan. For Gemini, paste a Gemini API key from Google AI Studio. [Giving agents a model](/guide/signing-in#connect-a-new-agent-to-a-model) tells each way. You can also add keys in the workspace's **Settings**, on the agent's tab in the Model center.

## 5. Talk to it

Type in the box at the bottom of the chat and press Enter. The agent's replies, each tool that it uses and each request for your permission all show in the same conversation.

## What to do next

- [Connect GitHub](/guide/github) so the agent can work on your repositories as its own GitHub account.
- [Connect a service or add a skill](/guide/connectors-and-skills), such as Notion or a code review skill.
- [Choose how often it asks for permission](/guide/chat-and-approvals#approvals).

## Other ways to make an agent

**Duplicate** an existing agent from its ⋯ menu. The copy has the same settings and skills, with a new history and no project files. Catervas does not copy sign-ins made in the browser, so the copy signs in for itself.

**Start from a saved file.** You can save any agent as a file from its Settings, under **Manage**, with **Save as a file**. The file holds the agent's settings, connectors and skills, and never a key or a sign-in. To make an agent from the file, choose **Start from a saved file** on the first screen, or **From a saved file** under New.

::: warning Only open saved files you trust
Warning: Open a saved agent file only if you trust it. A saved agent can include connectors that are programs, and the agent runs them when it starts.
:::

## Let an agent make other agents

An agent can make other agents for you, each for one job, such as a sales researcher or a tester. The new agent is not a subagent. It appears in the sidebar and has its own chat, folder and sign-ins.

Each agent that you make can do this. In its chat, tell it which job the new agent must do.

The agent can choose the program (Claude Code, Codex or Gemini), the role, a ready-made set, skills, connectors, a loop, the model and the effort. It can also take kinds of tools away, because an agent with fewer tools reads less text in each request.

Catervas then asks you, and the question shows the full role and each connector with its address or command. Nothing is made before you press **Yes**. An agent with **Allow everything** does not ask, except when the new agent also gets **Allow everything**.

To switch this off for an agent:

1. Open the agent.
2. Press **Customize**, then **Safety**.
3. Clear the box under **Can make agents**.
4. Restart the agent.

These limits always apply:

- The new agent never gets more rights than the agent that makes it.
- The new agent cannot make agents, unless you switch that on for it yourself.
- An agent changes only agents that were made this way. It never changes an agent that you made.
- An agent makes no agent in a run of a job or a loop, or in a thread that another agent handed over.
- A workspace holds at most 10 agents that were made this way.
- An agent in a container makes agents that run in a container too.

These steps stay with you:

- Give the new agent a model in its Model center. Catervas never copies a sign-in or a key.
- Sign in to each service that asks for it.
- Start its loop on the **Loops** tab. Catervas saves a loop stopped.
- Delete an agent that you do not need.

Not every program can go without each kind of tool:

| Kind of tool | Claude Code | Codex | Gemini |
| --- | --- | --- | --- |
| Commands | Yes | No | Yes |
| Changes of files | Yes, together with commands | No | Yes, together with commands |
| Web pages and search | Yes | Yes | No |
| Subagents | Yes | Yes | No |

::: warning This choice is not a wall
Caution: Do not use this choice to protect your files from an agent. It keeps the agent to its job, but it does not separate the agent from your files. [Where agents run](/guide/where-agents-run) explains what does.
:::

To read or change the role, open the new agent, press **Customize**, then **Instructions**. For Claude Code and Gemini the role has its own box, **Role**. For Codex it is the line `developer_instructions` in the settings file.
