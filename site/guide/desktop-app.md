---
description: Install Catervas as an app on Windows or a Mac, connect your Claude or ChatGPT plan with one press, and give your agent its first task. You need no terminal.
---

# The desktop app

::: info Not available yet
The app has no signature yet, so the releases of Catervas do not hold it. Until then, [install Catervas from its repository](/guide/getting-started). This page describes the app for the time when it is available.
:::

The desktop app is the quickest way to start. It brings everything that Catervas needs, so you install no Node.js and type no command.

## What you need

| Requirement | Details |
| --- | --- |
| Computer | Windows 10 or 11 with WSL 2 (a free part of Windows that runs Linux), or a Mac with an Apple chip. |
| Linux inside Windows | Ubuntu 22.04, Debian 12 or newer. The app finds it by itself. |
| An AI plan of your own | A Claude or ChatGPT plan, or an API key from Anthropic. Catervas provides no AI model. |
| Git | For work on code. Most Linux systems have it. A Mac offers to install it at the first use. |

If Windows has no WSL, the app shows one button that installs it. Windows asks for your permission, and the computer restarts one time.

## Install it and give your agent a task

1. Download the app from [Catervas releases](https://github.com/abdshaat/Catervas/releases).
2. Open the downloaded file. The app opens by itself after the installation. On a Mac, drag Catervas to **Applications** first.
3. Type what your agent must do first, or press one of the ideas.
4. Choose **Claude** or **ChatGPT**. The app offers first the one that you use on this computer.
5. Press **Connect Claude** or **Connect ChatGPT**. Your browser opens.
6. Approve on the page of Claude or ChatGPT, then come back to the app.

**You see:** the chat with your agent, with your task in it, and then its answer.

Catervas makes a workspace for the project while you approve. To give the project a name, type it beside **Project** before you connect.

If Claude Code or Codex is not on your computer, the button says **Install Claude Code and connect** or **Install Codex and connect**. Catervas updates a program that is too old in the same step.

## If the browser does not come back

- For Claude, press **The page shows a code**. Open the page, copy the code that it shows, and paste it in Catervas.
- For ChatGPT, press **Use a code instead**. Catervas shows a code, and you type it on the page.
- To use an API key from Anthropic, choose **Claude** and press **Use an API key instead**.

## When you close the window

Your agents continue to work. On Windows, Catervas stays beside the clock. Click its symbol to open the window again.

To stop Catervas, click the symbol with the right button and choose **Quit Catervas**. If an agent is at work, Catervas asks you first.

Scheduled jobs run only while Catervas runs. To start it with the computer, choose **Start with Windows** or **Start at login** in the same menu.

## Where your work is

On Windows, Catervas runs inside your Linux system, and your workspaces are in the folder `.catervas` of your Linux home folder. On a Mac, they are in the folder `.catervas` of your home folder. The app itself holds none of your work.

If you have several Linux systems, the app uses the main one. To choose another one, open the menu beside the clock and choose **Runs in**.

If you started Catervas from the repository before, the app opens that Catervas with your workspaces. It never starts a second one on the same data.

## Remove it

1. Click the symbol of Catervas with the right button, and choose **Remove Catervas…**.
2. To delete your work too, tick **Also delete my workspaces, conversations and sign-ins**.
3. Press **Remove**.
4. On Windows, remove **Catervas** in the list of apps that opens. On a Mac, move Catervas from **Applications** to the bin.

Without the tick, your workspaces stay on the computer, in the folder `.catervas` of your home folder. On Windows, that is the home folder of your Linux system.

Warning: Do not tick the box if you want to keep your work. Nobody can bring deleted workspaces back.

If you started Catervas from the repository yourself, the menu does not show **Remove Catervas…**, because that Catervas does not belong to the app.

## Is it safe?

- Catervas listens only on your own computer.
- The window shows only Catervas. It cannot open a website, and links open in your own browser.
- Each agent gets its own sign-in to your plan. Catervas does not read or change the sign-in that you already have on the computer.
- The app checks the copy of Catervas that it carries before it starts it.

An agent without a container runs as you, so it can read your files. [Where agents run](/guide/where-agents-run) explains the difference.

## Update it

Catervas tells you when a new release is available. Download the newest app and open it. Your workspaces stay as they are, and agents that run continue to run.

If you started Catervas from the repository yourself, the app shows that Catervas. Then the line has the button **Update**, which updates it with one press.

Before a new version opens your data, Catervas copies it. If the Catervas of the newest app does not work on your computer, the version from before goes on with your work as it was, and the app says so. It does not try that new version again by itself. To try it again, choose **Update Catervas to…** in the menu of its symbol.
