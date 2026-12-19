---
description: The few ideas that Catervas is built on, such as workspace, agent, agent program, board, job and connector, and how they fit together.
---

# Concepts

Catervas is built on a few ideas. Each idea has one name, and the dashboard uses the same name. This page explains each name, then shows how they fit together.

## The basic ideas

### Workspace

A **workspace** holds the work for one project. A project can be a client's work, your own product or an open source project. The workspace keeps the project's GitHub account, its connectors, its skills, its pages, its board and its agent. Nothing in one workspace reaches another workspace.

Each workspace has a colour of its own. The colour shows on the workspace's tile in the sidebar and on the head of its agents' Cato. Read more in [Workspaces](/guide/workspaces).

### Agent

An **agent** is one AI helper that works for you. An agent is an agent program with everything that belongs to it. That is its settings, sign-ins, connectors, skills, conversations and the folder it works in. Two agents are always separate, also when they use the same agent program.

A workspace can have several agents that you talk to, and agents that only run its jobs. Read more in [Your first agent](/guide/first-agent).

### Agent program

An **agent program** is the program that gives an AI model its tools, such as Cato, Claude Code, Codex or Hermes. Cato is the default. Cato is Catervas's own agent program, built on the open-source program Goose, and Catervas installs it by itself. Catervas does not include the other agent programs. It runs the ones that are on your computer, and it offers to install a missing program with the command that its makers publish.

An agent needs an AI key or plan of your own, from the company that makes the model. Catervas provides no AI model, and you pay that company directly. You give the keys and plans to a workspace, in its **Model center**, and every agent of the workspace takes its model from there. Cato takes four kinds: an Anthropic API key, a Claude subscription token, a ChatGPT plan or an OpenRouter key. Read more in [Giving agents a model](/guide/signing-in).

### Cato

**Cato** is the small square with two eyes that shows each agent. The colour of its body tells the agent program: yellow for Cato, orange for Claude Code, white for Codex, pale stone for Hermes and red for OpenClaw. The small tuft on its head has the colour of the agent's workspace. The agent's name always shows beside its Cato.

## Talking to an agent

### Chat

You give an agent work in a **chat**, which is a conversation with that agent. Each agent can have many chats. Read more in [Chat, approvals and previews](/guide/chat-and-approvals).

### Thread

Each chat is also a **thread**. In a thread, the agent keeps a short list of what you asked for, and each item on the list is a **request**. A thread is **settled** when every request in it is finished. A thread that is not settled is **unsettled**. Catervas decides this by itself. Read more in [Threads](/guide/chat-and-approvals#threads).

### Waiting on you

**Waiting on you** is the one place for everything that needs your answer. Examples are a question from an agent, a request to run a command and a decision for a job. At its top, it lists every unsettled thread of the workspace. Its pink count in the sidebar on the left shows how many threads and cards wait. **Settled**, under it in the sidebar, lists the threads that are finished.

## Planning work

### Board and card

The **board** of a workspace has columns, such as To do, Doing and Done. A **card** is one piece of work on the board. You can give a card to the workspace's agent, and the agent starts on it in a new chat. Read more in [The board](/guide/board).

### Page

A **page** is a written page in the workspace, such as notes, a plan or a report. You and the agent both read and change pages. Read more in [Pages](/guide/pages).

### Job

A **job** is work that starts by itself on a schedule, such as a check of a website every weekday at 09:00. A job goes through its steps in order, and it asks you on Waiting on you where a step needs your answer. A job can also run a piece of code by itself, with no AI model, as a cron job does. You find jobs under **Schedule**. Read more in [Workspaces](/guide/workspaces).

### Loop

A **loop** is one piece of work that an agent does again and again. After each time, which is called a round, the agent answers whether to go on. A loop starts when you press **Start** and ends when the answer is no. Read more in [Loops](/guide/loops).

### Goal

A **goal** is a larger result that you want the workspace's agent to reach. You write it in **Goal**, in the workspace's **Settings**, then you hand it to the agent. The agent works on it in a chat of its own and reports how the goal stands.

## Giving an agent more abilities

### Connector

A **connector** lets an agent use an outside service or a program on your computer. Examples are Notion, a database and a web browser. About 150 connectors are ready to add from the **Library**. For people who know the term: a connector is an MCP server, and MCP (Model Context Protocol) is the common standard for extra tools for agents. Read more in [Connectors and skills](/guide/connectors-and-skills).

### Skill

A **skill** is a set of written instructions that an agent uses when a task needs it, for example how to review code. The Library holds about three hundred ready-made skills.

### GitHub account

GitHub is the website where many projects keep their code. A workspace or an agent can sign in to its own GitHub account, and its commits then carry that account's name. Read more in [GitHub](/guide/github).

## Where an agent runs

An agent runs in one of two modes:

- **Local**: as a normal program on your computer, under your user account.
- **Docker**: inside a container of its own, which is a much stronger wall around it, but not a perfect one.

Read more in [Where agents run](/guide/where-agents-run).

## How the ideas fit together

- You have one Catervas on your computer, with one dashboard.
- The dashboard holds your workspaces, one for each project.
- Each workspace has its own agents, GitHub account, connectors, skills, pages and board.
- You give the agent work in a chat, on a card, as a job, as a loop or as a goal.
- When the agent needs you, the question goes to Waiting on you.
- The agent uses an agent program, and the agent program uses your own AI account or key.
