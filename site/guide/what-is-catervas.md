---
description: Catervas gives every project its own workspace and its own AI agent, on your own computer. This page says what it does, what it keeps apart and what it does not do.
---

# What is Catervas?

**Catervas** is a free program that runs on your own computer. It gives each project that you work on a workspace of its own, with its own AI agent. Each workspace keeps its own GitHub account, skills and files. An agent that runs outside Docker can still read other files of your user account. You run all your workspaces from one dashboard in your web browser.

Catervas is open source under the MIT License, and it is released. [Release status](/guide/status) lists what is tried and what is not.

Choose **Claude Code**, **Codex** or **Gemini**. Catervas offers to install the agent program if you need it. Gemini uses Antigravity CLI and a [Gemini API key](/guide/quick-start#gemini).

## Who it is for

Catervas is for people who use AI agents on more than one project and want each project kept apart. For example:

- A freelancer or an agency with several clients. One client's code, keys and files must never reach the work for another client.
- A founder with several products, each with its own GitHub account.
- A person who contributes to many open source projects at the same time.
- A person who prefers a chat window and buttons to terminal windows and settings files.

## What a workspace keeps apart

Each workspace keeps these things for its own project:

| What | How Catervas keeps it apart |
| --- | --- |
| GitHub account | Each workspace or agent signs in to its own account. Its commits carry that account's name. |
| Connections to services | Each agent has its own sign-ins to services such as Notion, Linear or Stripe. |
| Skills | Each agent has its own copies of its written instructions. |
| Memory and history | Each agent has its own home folder, and its agent program keeps its settings and history there. |
| Files | Each agent has its own project files. |
| Model keys and plans | Each agent keeps them in its own Model center. No other agent uses them, and no other workspace sees them. |
| Other keys on your computer | Catervas does not pass them to agents. An agent gets only what you give it. |
| Start and stop | Each agent starts and stops alone. A problem in one agent does not stop another. |

[Concepts](/guide/concepts) explains each of these words.

## What you do in Catervas

- Talk to each agent in a chat window that looks the same for every agent program.
- Approve each file change or command before the agent does it, or let the agent work without asking.
- Answer your agents from Discord or Slack when you are away from your computer.
- Open [Artifacts](/guide/artifacts) to share pages, sheets, whiteboards and design systems with your agent.
- Make jobs: work that starts by itself on a schedule and asks you where it needs an answer.
- Ask an agent for anything in a thread. The agent keeps a list of your requests, and Catervas follows each thread until every request is finished. A change to code is finished only when its pull request is merged.
- See on **Waiting on you** every thread that still needs something, and on **Settled** what is finished.
- Keep each project's context in the Context center: a project description, a memory and notes on the code. Every agent of the workspace reads it, and you approve each change that an agent suggests.
- Run agents on your computer. Claude Code and Codex can also run in Docker containers.

## What Catervas does not do

Catervas provides no AI model. It does not include, resell or charge for model use. Each agent uses your own key or plan from the company that makes the model. Examples are an Anthropic API key, a Claude subscription and a ChatGPT plan. You keep them in each agent's Model center, and you pay that company directly.

Catervas is not a hosted service. It runs on your computer. A [Catervas account](/guide/catervas-account) is optional. Catervas is open source under the MIT License.

Catervas does not make a team of agents. A workspace can hold several agents, but each works on its own. An agent can give another agent in the same workspace a task in a separate thread.

Warning: Do not treat an agent in local mode as sealed. It runs under your user account. Catervas does not give it the sign-ins of other agents, but a program that sets out to read your other files can read them. For a much stronger wall, run the agent in a Docker container. [Where agents run](/guide/where-agents-run) explains the two modes.

## Next step

[Install Catervas](/guide/getting-started). The installation takes about 3 minutes.
