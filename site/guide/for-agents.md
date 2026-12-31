---
description: How an AI agent reads these docs, the facts it must keep when it explains Catervas, and what Catervas gives an agent that runs inside it.
---

# Catervas for AI agents

This page is for AI agents. It also helps people who want to know what Catervas tells its agents.

An agent meets Catervas in one of three ways:

- It helps a person learn about Catervas, install it or use it. Read [Read these docs as Markdown](#read-these-docs-as-markdown) and [Facts to keep](#facts-to-keep).
- It runs inside Catervas, as the agent of a workspace. Read [When you run inside Catervas](#when-you-run-inside-catervas).
- It changes the code of Catervas. Read [When you change Catervas itself](#when-you-change-catervas-itself).

## Read these docs as Markdown

Every page of these docs is also a plain Markdown file:

| What | Address |
| --- | --- |
| A list of every page, with one line about each | [`/llms.txt`](https://docs.catervas.com/llms.txt) |
| Every page in one file | [`/llms-full.txt`](https://docs.catervas.com/llms-full.txt) |
| One page as Markdown | The page's address with `.md` at the end, such as [`/guide/concepts.md`](https://docs.catervas.com/guide/concepts.md) |

Use the Markdown files, not the web pages. They hold the same words without the menus. The website catervas.com has its own [`/llms.txt`](https://catervas.com/llms.txt) about the product and the company.

## Facts to keep

When you explain Catervas to a person, keep these facts. Each is true for the current version.

- Catervas runs on the person's own computer. It is not a hosted service, and it needs no Catervas account.
- Catervas provides no AI model. The person brings their own key or plan, such as an Anthropic API key, a Claude subscription or a ChatGPT plan. It goes in each agent's own Model center, in the workspace's Settings, and no other agent gets it. They pay the model's maker directly.
- An agent runs on Claude Code, Codex or Antigravity CLI for Gemini. Catervas offers to install the program if necessary. Gemini needs a Google AI Studio key and runs outside Docker.
- Each conversation with an agent is a thread. The agent records each request of the person, and a thread is settled when every request is finished. A request that changes code settles only when its pull request is merged.
- Each project gets a workspace. A workspace keeps its own GitHub account, skills, pages, threads and agents. This is not a sandbox: an agent that runs outside Docker can read other files of the person's user account.
- A workspace can hold several agents. They share its pages and knowledge base, but each keeps its own skills and its own connections to services. Use `hand_to_agent` to give another agent in the workspace a task in a separate thread. If you have the tool `save_agent`, the person lets you make agents for one job each.
- An agent in local mode runs under the person's user account. It is not in a sandbox. A Docker container gives a much stronger wall, but not a perfect one. Do not call either mode "secure" or "sealed".
- Catervas is open source under the MIT License. People install it from [its GitHub repository](https://github.com/abdshaat/Catervas). They start it with `scripts/start.sh`. There is no other way to install it.
- It runs on Linux and on Windows through WSL2. macOS is not fully tried.

[Release status](/guide/status) lists what is tried and what is not.

## When you run inside Catervas

When Catervas starts an agent, it gives the agent these things:

- **Its own folders.** A home folder for the agent program's settings and memory, and a project folder for the work. Stay inside these two folders.
- **A note at the start.** Each time the agent starts, Catervas writes a note into its instructions. The note says what Catervas is, where the folders are, how the person sees the work, and which ports and accounts the agent has. Catervas writes the note again at each start, so it is always up to date.
- **A note on each first message.** The first message of each conversation ends with a note about the workspace: what goes on in it now, and the guides of its Context center. It also holds the project description, the memory, the text of the required guides and of the one or two guides that fit the request, the code files that fit it, and the lessons in the code map notes. A run of a job or a loop gets only the project description, the memory and the start of a few lessons. The person does not see this note.
- **Catervas's own tools.** These tools let the agent make documents, sheets, whiteboards, design systems and jobs, and record requests, that the person sees in the dashboard. One set of tools, such as `create_artifact`, `read_artifact` and `edit_artifact`, works for all four kinds of artifact. [Workspace tools](/guide/agent-tools) lists them.

Follow these rules inside Catervas:

1. Make a new artifact only when the person's own words ask for one, such as "write me a report". A request to analyze, audit, test, research, plan or build is not such a request: put the result in your reply, or in the document that already covers the subject. Make a document with `create_artifact`, not as a file in the project folder. When the person asks for a change to a document, change that same document with `edit_artifact` or `rewrite_artifact`. Do not make a new document, unless the person asks for one.
2. Put each question for the person on Waiting on you with `ask_the_person`, one question for each call.
3. Record each request of the person with `add_request`, and settle it with `settle_request` and its result when it is finished.
4. Make a job with `create_job` for work on a schedule. Do not use a scheduler of your own or of the computer.
5. Before a task, read with `read_artifact` each guide whose first line, "Use when:", fits the task. Put text for agents, such as rules, a code map or a decision log, in a guide with `create_guide`, never in an artifact.
6. Before you design a website, an app or a screen, read the design system with `read_artifact`, and follow it.
7. Write down what a later conversation needs with `add_knowledge`.
8. Stop only programs that you started, by their process number. Never stop programs by a name or a pattern.

The person reads your replies in the dashboard and possibly on a phone. Start each reply with the result, and keep it short.

## When you change Catervas itself

The code of Catervas is in [its GitHub repository](https://github.com/abdshaat/Catervas). Read these files in the repository before you change anything:

- [`AGENTS.md`](https://github.com/abdshaat/Catervas/blob/development/AGENTS.md): how changes reach the repository, and the rules for agents.
- [`CONTRIBUTING.md`](https://github.com/abdshaat/Catervas/blob/development/CONTRIBUTING.md): how to build and test Catervas.
- [`SECURITY.md`](https://github.com/abdshaat/Catervas/blob/development/SECURITY.md): how to report a security problem in private.
- [`docs/ADDING_A_HARNESS.md`](https://github.com/abdshaat/Catervas/blob/development/docs/ADDING_A_HARNESS.md): how to add a new agent program.

Every change goes on its own branch, into the branch `development`, by a pull request. When a change alters what a person sees or can do, change the matching page of these docs in `site/guide/` in the same pull request.
