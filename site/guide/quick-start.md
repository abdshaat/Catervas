---
description: Four steps to your first task. Each step says what to do, what you see, and where to read more.
---

# Quick start

::: tip Windows or a Mac?
[A desktop app](/guide/desktop-app) that needs no terminal is available for Windows. It has no signature yet, so Windows can warn you or block it.
:::

This page takes you from nothing to the first task done by your agent, in four steps. The installation takes about 3 minutes. Each step links to a page with more detail.

## Before you start

You need these things:

- A computer with Linux or macOS, or Windows with WSL2 (Windows Subsystem for Linux).
- Node.js 22 or newer, Git and the build tools. [Install Catervas](/guide/getting-started#new-to-the-terminal-prepare-your-computer-first) shows how to get them.
- Choose Claude Code, Codex or Antigravity CLI for Gemini. Catervas offers to install the program in step 2.
- Your own AI account or key, such as a Claude or ChatGPT account. Catervas provides no AI model, and you pay the model's maker directly.

Docker is optional. You need it only to run an agent inside its own container.

## 1. Install and start Catervas

Open a terminal, then paste these three lines, one at a time:

```bash
git clone https://github.com/abdshaat/Catervas.git
cd Catervas
scripts/start.sh
```

Catervas lists what it needs. Press Enter to install it. If the list has a program for the whole computer, type `y` and press Enter instead.

**You see:** the terminal names each step and its number. At the end, it prints a link, and the dashboard opens in your browser.

Warning: Do not share the link before you open it. It works once, and the first browser that opens it can use your dashboard.

Read more in [Install Catervas](/guide/getting-started).

## 2. Say what your agent must do first

On **Welcome to Catervas**, choose **Sign in or create an account** or **Continue without an account**. Your [Catervas account](/guide/catervas-account) lets you reach this computer from another device. Your agent needs a separate AI plan or key.

On **What should your agent do first?**, give your agent a task.

1. Type a task, such as "Write a page that lists the tasks of this project". Or press one of the ideas under the box.
2. Beside **Project name**, type the name of one product or one client. If you leave it empty, the project is called **My project**.
3. Choose **Claude**, **ChatGPT** or **Gemini**. Catervas offers first the one that you use on this computer.

If Claude Code or Codex is not on your computer, the button says **Install Claude Code and connect** or **Install Codex and connect**. Catervas downloads it from its makers into your own folder when you press the button. That can take a few minutes, and Catervas needs no administrator password for it. If the installation fails, the page says why and shows a command that you can paste in a terminal.

## 3. Connect your own AI plan or key

### Gemini

1. Press **Connect Gemini**. If you need the program, press **Install Antigravity CLI and connect** instead.
2. Create a [Gemini API key in Google AI Studio](https://aistudio.google.com/apikey).
3. Paste the key into **Paste a Gemini API key**.
4. Press **Connect**. Catervas then sends your task by itself.

Gemini runs on this computer. Each agent has its own key. Google charges any fees to the account for that key.

### Claude or ChatGPT

1. Press **Connect Claude** or **Connect ChatGPT**. Your browser opens. If it does not open by itself, press **Open the sign-in page**. This is normal after an installation.
2. Approve on the page of Claude or ChatGPT, then come back.

**You see:** three steps that tick themselves, and then the chat with your agent. Your task is in it, and the agent starts to answer.

To use an API key from Anthropic, choose **Claude** and press **Use an API key instead**. The chat shows your task while it waits for the key, and you can change it there. When the key is connected, Catervas sends the task by itself. If you empty the box, Catervas sends nothing.

Read more in [Giving agents a model](/guide/signing-in).

## 4. Work with your agent

1. If the agent asks for your yes, answer in the chat or on **Waiting on you**.
2. Open the workspace's **Home**. A checklist called **First steps** leads you through the next steps, such as GitHub.

Read more in [Chat, approvals and previews](/guide/chat-and-approvals).

To name the project, choose its kind and connect GitHub before the first task, press **Set up step by step** on Quick Start.

## What next

- [Concepts](/guide/concepts) explains workspaces, agents, threads, jobs and the other ideas of Catervas.
- [GitHub](/guide/github) connects the workspace to its own GitHub account.
- [Connectors and skills](/guide/connectors-and-skills) tells how an agent connects to services such as Notion, and how you give it written instructions for tasks.
- [Threads](/guide/threads) explains how Catervas follows each request until it is finished.
