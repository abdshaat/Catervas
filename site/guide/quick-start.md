---
description: Five steps from nothing to the first task done by your own agent. Each step says what to do, what you see, and where to read more.
---

# Quick start

This page takes you from nothing to the first task done by your agent, in four steps. The first time takes about 30 minutes. Each step links to a page with more detail.

## Before you start

You need these things:

- A computer with Linux or macOS, or Windows with WSL2 (Windows Subsystem for Linux).
- Node.js 22 or newer, and Git. [Install Catervas](/guide/getting-started#new-to-the-terminal-prepare-your-computer-first) shows how to get them.
- An agent program: Claude Code or Codex. If neither is on your computer, Catervas offers to install one in step 2.
- Your own AI account or key, such as a Claude or ChatGPT account. Catervas provides no AI model, and you pay the model's maker directly.

Docker is optional. You need it only to run an agent inside its own container.

## 1. Install and start Catervas

Open a terminal, then paste these three lines, one at a time:

```bash
git clone https://github.com/ashaat-catervas/Catervas.git
cd Catervas
scripts/start.sh
```

**You see:** the terminal prints a link, and the dashboard opens in your browser.

Warning: Do not share the dashboard link. It holds a secret that lets your browser in, so anyone with the link can use your dashboard.

Read more in [Install Catervas](/guide/getting-started).

## 2. Set up your first project

A workspace holds the work for one project, such as one product or one client. Its agent works only there.

1. Under **What is the project called?**, type the name of one product or one client.
2. Under **What kind of project is it?**, choose the closest kind, such as **Software product** or **Client work**.
3. Beside **Its agent**, choose **Claude Code** or **Codex**. If neither is on your computer, press **Install** beside the program that you want, and confirm.
4. Press **Make the workspace**.
5. Under **Connect**, with GitHub's logo, sign the workspace in to GitHub. If the project has no code, skip this step.
6. Press **Open the workspace**.

**You see:** the new workspace's Home, with its agent under **Agents** in the sidebar. A checklist called **First steps** leads you through the next steps.

If the checklist shows the step **Add an agent to it**, press **Add an agent**. Then choose the agent program and where the agent runs.

Read more in [Your first agent](/guide/first-agent) and [Where agents run](/guide/where-agents-run).

## 3. Give the workspace an AI model

The agent needs your own AI key or plan. It goes in the agent's own Model center, in the workspace's Settings.

1. On the checklist, press **Add a model** at the step **Give the workspace an AI model**. The agent's chat opens.
2. In the box that asks you to connect the agent to a model, do the step for its program:
   - For Claude Code, press **Sign in to Claude** and sign in on Anthropic's page. If you have an Anthropic API key instead, paste it in the field and press **Connect**.
   - For Codex, press **Sign in with ChatGPT**.

**You see:** the box closes, and the message box takes its place. The step ticks itself on the checklist.

Read more in [Giving agents a model](/guide/signing-in).

## 4. Give the agent its first task

1. Open the agent, or use the message box on the workspace's Home.
2. Type a task, such as "Write a page that lists the tasks of this project". Then press Enter.
3. If the agent asks for your yes, answer on **Waiting on you**.

**You see:** the agent's reply, each tool that it uses, and each request for your yes, in one conversation.

Read more in [Chat, approvals and previews](/guide/chat-and-approvals).

## What next

- [Concepts](/guide/concepts) explains workspaces, agents, threads, jobs and the other ideas of Catervas.
- [GitHub](/guide/github) connects the workspace to its own GitHub account.
- [Connectors and skills](/guide/connectors-and-skills) gives the agent services such as Notion, and written instructions for tasks.
- [Threads](/guide/threads) explains how Catervas follows each request until it is finished.
