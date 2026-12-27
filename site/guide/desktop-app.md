---
description: Install the desktop app for Windows and use Claude, ChatGPT or Gemini with it. The app for the Mac is not available yet.
---

# The desktop app

::: info Only for Windows now, and without a signature
Each release after 0.1.14 holds the app for Windows. The app has no signature from Microsoft yet, so Windows can warn you when you open the installer. If Smart App Control is on, Windows blocks the app. Then [install Catervas from its repository](/guide/getting-started). The app for the Mac is not available yet. This page is for Windows now. The words about a Mac are for the time when that app is available.
:::

The desktop app is the quickest way to start. It brings everything that Catervas needs, so you install no Node.js and type no command.

## What you need

| Requirement | Details |
| --- | --- |
| Computer | Windows 10 or 11 with WSL 2 (a free part of Windows that runs Linux), or a Mac with an Apple chip. |
| Linux inside Windows | Ubuntu 22.04, Debian 12 or newer. The app finds it by itself. |
| An AI plan or key | A Claude or ChatGPT plan, an Anthropic API key or a Gemini API key. Catervas provides no AI model. |
| Git | For work on code. Most Linux systems have it. A Mac offers to install it at the first use. |

If Windows has no Linux system yet, the app installs one for you. You type no command and choose no password:

- If WSL is missing, press **Install Linux for Windows** and choose **Yes** when Windows asks for your permission. Then press **Restart now**. After the restart, the app opens again and goes on.
- If only the Linux system is missing, press **Install Ubuntu**. The app shows how far it is.

Ubuntu then has a user with your name from Windows and no password. For a command that needs the administrator of Linux, open a terminal of Windows and type `wsl -u root`.

## Install it and give your agent a task

1. Open [Catervas releases](https://github.com/abdshaat/Catervas/releases). For Windows, download the file `Catervas-Setup` of the newest release.
2. Open the downloaded file. On Windows, a window shows how far the installation is, and then the app opens by itself. On a Mac, drag Catervas to **Applications** first.
3. Type what your agent must do first, or press one of the ideas.
4. Choose **Claude**, **ChatGPT** or **Gemini**. For Gemini, follow the [Gemini key steps](/guide/quick-start#gemini) instead of steps 5 and 6.
5. Press **Connect Claude** or **Connect ChatGPT**. Your browser opens.
6. Approve on the page of Claude or ChatGPT. The app then comes back to the front by itself.

**You see:** the chat with your agent, with your task in it, and then its answer.

Catervas makes a workspace for the project while you approve. To give the project a name, type it beside **Project** before you connect.

If Claude Code or Codex is not on your computer, the button says **Install Claude Code and connect** or **Install Codex and connect**. Catervas updates a program that is too old in the same step.

## The bar at the top

The bar at the top of the window has three buttons on Windows: the menu, **Back** and **Forward**. The menu makes the text larger or smaller, loads the page again, and holds the same choices as the symbol beside the clock.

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

1. On Windows, find **Catervas** in the list of apps of Windows and choose **Uninstall**. You can also click the symbol of Catervas with the right button and choose **Remove Catervas…**, which is the way on a Mac.
2. To delete your work too, tick **Also delete my workspaces, conversations and sign-ins**.
3. Press **Remove**. On Windows, the app then removes itself.
4. On a Mac, move Catervas from **Applications** to the bin.

If the app came from the Microsoft Store, start with the symbol beside the clock. Then remove Catervas in the list of apps that opens.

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

On Windows, the app then updates itself to the same version:

1. It downloads the new app from the release on GitHub, and checks that the file is the one of the release.
2. It waits until you do not use it for one minute, or until its window is closed. It also waits while a text on the page is not sent.
3. It closes, installs the new version and opens again. This takes about 20 seconds, and your agents continue to work.

To update it at once, open the menu of its symbol beside the clock and choose **Update the app to…**. The app does this only when the release holds an app for Windows. On a Mac, download the newest app yourself. The Microsoft Store updates an app that came from it.

Before a new version changes how your data is kept, Catervas copies its database. If the Catervas of the newest app does not work on your computer, the version from before goes on with your work, and the app says so. It does not try that new version again by itself. To try it again, choose **Update Catervas to…** in the menu of its symbol.
