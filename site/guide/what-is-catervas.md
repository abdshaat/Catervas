---
description: Catervas gives every project its own workspace and its own AI agent, on your own computer. This page says what it does, what it keeps apart and what it does not do.
---

# What is Catervas?

**Catervas** is a free program that runs on your own computer. It gives each project that you work on a workspace of its own, with its own AI agent. Nothing from one project reaches another project. You run all your workspaces from one dashboard in your web browser.

Catervas is open source under the MIT License, and it is released. [Release status](/guide/status) lists what is tried and what is not.

Every new workspace gets **Cato**, an agent program built on the open-source program Goose. Catervas installs Cato by itself. On your own computer, you can also choose Claude Code, Codex or Hermes.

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
| Files | Each agent has its own project folder. |
| Model keys and plans | Each workspace keeps them in its own Model center. The agents of that workspace share them, and no other workspace sees them. |
| Other keys on your computer | Catervas does not pass them to agents. An agent gets only what you give it. |
| Start and stop | Each agent starts and stops alone. A problem in one agent does not stop another. |

[Concepts](/guide/concepts) explains each of these words.

## What you do in Catervas

- Talk to each agent in a chat window that looks the same for every agent program.
- Approve each file change or command before the agent does it, or let the agent work without asking.
- Answer your agents from Discord or Slack when you are away from your computer.
- Keep pages, spreadsheets, whiteboards and a board of cards that you and the agent both read and change.
- Make jobs: work that starts by itself on a schedule and asks you where it needs an answer.
- Give a card to an agent. The agent works on it and checks its work. A change to code ends as a pull request.
- Build a whole application from a spec as an epic. You approve the spec, and Cato works through the tasks, proves each one and delivers a pull request.
- Keep each project's context in the Context center: a project description, a memory and notes on the code. Cato reads it, and you approve each change that Cato suggests.
- Let Cato look after an application that it delivered. You approve a maintenance policy. Then Cato checks the application's health, repairs faults and makes it better. Cato releases each change only as a tested pull request.
- Run an agent as a normal program on your computer, or inside its own Docker container.

## What Catervas does not do

Catervas provides no AI model. It does not include, resell or charge for model use. Each workspace uses your own key or plan from the company that makes the model. Examples are an Anthropic API key, a Claude subscription, a ChatGPT plan and an OpenRouter account. You keep them in the workspace's Model center, and you pay that company directly.

Catervas is not a hosted service. It runs on your computer, and only that computer can open the dashboard. You do not need a Catervas account. A version of Catervas in the cloud is in testing with invited people only, and nobody can sign up for it yet.

Catervas does not make a team of agents. A workspace can hold several agents, but each works on its own. They reach each other only through comments on board cards.

Warning: Do not treat an agent in local mode as sealed. It runs under your user account. Catervas does not give it the sign-ins of other agents, but a program that sets out to read your other files can read them. For a much stronger wall, run the agent in a Docker container. [Where agents run](/guide/where-agents-run) explains the two modes.

## Next step

[Install Catervas](/guide/getting-started). The first time takes about 20 minutes.
