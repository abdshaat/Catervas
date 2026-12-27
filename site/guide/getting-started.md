---
description: Install Catervas from its GitHub repository and open the dashboard. The steps also prepare a computer that has never run a terminal.
---

# Install Catervas

This page takes you from nothing to Catervas on your computer, with the dashboard open in your browser. Catervas is released, and you install it from its repository on GitHub.

::: tip Windows or a Mac?
[A desktop app](/guide/desktop-app) that needs none of these steps is available for Windows. It has no signature yet, so Windows can warn you or block it.
:::

## What you need

| Requirement | Details |
| --- | --- |
| Operating system | Linux or macOS. On Windows, use WSL2 (Windows Subsystem for Linux). |
| Node.js | Version 22 or newer. Catervas offers to install version 24 for your account. |
| pnpm | Catervas can fetch pnpm after you approve the installation. |
| Build tools | Python 3, `make` and a C++ compiler, which two of Catervas's parts need while they are installed. If one is missing, `scripts/start.sh` names it and offers to install it. |
| An agent program | Claude Code, Codex or Antigravity CLI for Gemini. Catervas finds the programs that are already on your computer, and offers to install one that is not there. |
| An AI account of your own | Catervas provides no AI model. For Claude Code, have an Anthropic API key or a Claude subscription ready. For Codex, have a ChatGPT plan ready. For Gemini, use a key from Google AI Studio. You pay the model's maker directly. Each agent keeps these in its own Model center. |
| Docker | Optional. Needed only for agents that run in containers. |
| A web browser | To open the dashboard. |

::: tip Not sure what is missing?
Once Catervas is installed, `scripts/catervas.sh doctor` in the `Catervas` folder checks your setup and says in plain words what is fine and what needs fixing.
:::

## New to the terminal? Prepare your computer first

If you have Git, skip to [Install and start Catervas](#install-and-start-catervas). The manual steps for Node.js and the build tools are optional.

### Open a terminal

A terminal is a window where you type instructions to your computer. You paste one line, press **Enter**, and the computer does it.

- **macOS:** press **Command (⌘) and Space**, type `Terminal`, and press **Enter**.
- **Windows:** first do [Switch on WSL](#switch-on-wsl-windows-only). From then on, your terminal is the app **Ubuntu**.
- **Linux:** press **Ctrl, Alt and T**, or open **Terminal** from your applications.

To paste, use **Command (⌘) and V** on macOS, and **Ctrl, Shift and V** on Windows and Linux.

### Switch on WSL (Windows only)

Catervas runs in WSL (Windows Subsystem for Linux), a free part of Windows that runs Linux programs.

1. Press the **Windows key** and type `PowerShell`.
2. Right-click **Windows PowerShell** and choose **Run as administrator**.
3. Paste `wsl --install` and press **Enter**.
4. When the installation finishes, restart your computer.
5. Open the **Ubuntu** app, and choose a Linux user name and password. The password does not show while you type it.

If PowerShell does not know the command, run Windows Update and try again. If it says that virtualisation is off, follow Microsoft's page [Install WSL](https://learn.microsoft.com/windows/wsl/install).

### Install Node.js

For automatic installation, skip to [Check that Git is there](#check-that-git-is-there).

Node.js is the engine that Catervas runs on. Catervas needs version 22 or newer. Install version 24.

- **macOS:** open [nodejs.org/en/download](https://nodejs.org/en/download), choose version **24** and **macOS Installer**, and open the downloaded file.
- **Windows (in Ubuntu) and Linux (Ubuntu or Debian):** paste these two lines, one at a time:

  ```bash
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs
  ```

Then check it with `node --version`. Any number that starts with `v22` or higher is correct. If the terminal says `command not found`, open a new terminal and try again.

### Install the build tools

Catervas builds two of its parts on your computer. A new Ubuntu does not have the tools for that.

- **Windows (in Ubuntu) and Linux (Ubuntu or Debian):** paste this line:

  ```bash
  sudo apt-get update && sudo apt-get install -y python3 make g++
  ```

- **macOS:** paste `xcode-select --install`, and choose **Install** in the window that opens. If the terminal says that the tools are already installed, go on.

### Check that Git is there

Git is the tool that downloads Catervas. Paste `git --version`. If you see a line such as `git version 2.43.0`, Git is there.

If Git is not there, on macOS choose **Install** in the window that offers the "command line developer tools". On Ubuntu or WSL, paste `sudo apt-get install -y git`.

## Install and start Catervas

One command installs what Catervas needs, builds it and starts it:

```bash
git clone --branch main https://github.com/abdshaat/Catervas.git
cd Catervas
scripts/start.sh
```

The installation takes about 3 minutes. The terminal names each step, its number and its usual time. The full output of the steps is in the file `logs/install.log` in the folder `.catervas` of your home folder.

When Catervas starts, it prints a link to the dashboard and opens the dashboard in your browser.

If Catervas needs tools or packages, it lists them before it downloads anything.

1. If the question ends with `[Y/n]`, press **Enter** to approve the list. To cancel, type **n** first. Everything on this list goes into your own account.
2. If the question ends with `[y/N]`, type **y** and press **Enter** to approve the list. To cancel, press **Enter** alone. This list has a program for the whole computer.
3. If Linux asks for your password, enter it.
4. If macOS opens a window for the command line tools, choose **Install**.
5. If Catervas stops for the Mac tools, run `scripts/start.sh` again after the installation.

On Linux and macOS (x64 or Arm64), Catervas can install Node.js 24 in `~/.local/share/catervas/node`. Other programs keep their own version. If your system lacks a compatible download, use the manual steps above.

When the packages and build are current, `scripts/start.sh` starts Catervas without an installation prompt. A change to the required packages can cause another prompt.

To stop Catervas and everything it started:

```bash
scripts/stop.sh
```

This stops every agent and Catervas itself, then removes the Docker containers and networks that Catervas created. It leaves Docker images in place, so the next start is quick. Work that was not finished [waits for you](/guide/threads#work-that-a-restart-stopped) after the next start.

## Updating Catervas

Catervas tells you when a new release is available. You do not need to type a Git command to install it.

Once a day, Catervas asks GitHub for the newest release. When a newer one exists, the dashboard shows a line at the top: "Catervas 0.1.3 is available". **What is new** opens the release note. Catervas never installs a release by itself.

To install the release, press **Update**. Catervas builds the release in a second folder first, and you can go on with your work. Then Catervas stops for some seconds and starts again, and the page loads the new version. The second folder is beside your `Catervas` folder. Catervas deletes it at the end. Agents that run at that time continue to run.

Before a new version changes how your data is kept, Catervas copies it. The copy holds your workspaces, conversations, saved keys and sign-ins. An update needs free space on your disk for this copy. If there is not enough, the update says so, and you keep the version that you have.

If the new version cannot be built or does not work on your computer, Catervas goes back to the version that you had, with your data as it was. The dashboard then says why. What the update printed is in the file `logs/update.log` in the folder `.catervas` of your home folder. The copy stays on your computer until the next update replaces it.

You can also update in a terminal. Run `scripts/update.sh` in the `Catervas` folder, then reload the dashboard. It does the same as the button.

Catervas does not update a copy of the repository that you changed yourself, or that follows a branch other than `main`. In that case it says so and changes nothing. Update such a copy with Git, as before.

If your version has no **Update** button yet, use `scripts/update.sh` one time. The button is there after that.

The daily question to GitHub carries nothing about you or your work. To stop it, set the environment variable `CATERVAS_UPDATE_CHECK=off` and restart Catervas.

If your `Catervas` folder has no `scripts/update.sh`, your copy is older than this command. Update it one last time with Git:

1. Open a terminal in the `Catervas` folder.
2. Run `git pull`.
3. Run `scripts/start.sh`.

## Keep the dashboard link private

The link that Catervas prints lets one browser in. It works once, and only in the next 10 minutes. Do not share a link that you did not use yet, because the first browser that opens it can use your dashboard.

Your browser then stays signed in for a year, so you can open `http://127.0.0.1:4777` directly. To sign in another browser, open a terminal in the `Catervas` folder and run:

```bash
scripts/start.sh
```

When Catervas runs already, this prints a new link and opens the dashboard. It does not stop your agents.

## When setup goes wrong

Find the last lines that the terminal printed in this table.

| What the terminal says | What to do |
| --- | --- |
| `Catervas needs Node.js 22 or newer, and Node.js is not installed on this computer.` | Do [Install Node.js](#install-node-js), open a new terminal, and run `scripts/start.sh` again. |
| `Catervas needs Node.js 22 or newer, and this computer has Node.js 20…` | Do [Install Node.js](#install-node-js) again to get version 24. |
| `Catervas needs pnpm, and could not fetch it…` | Install pnpm from [pnpm.io/installation](https://pnpm.io/installation), then run `scripts/start.sh` again. |
| `One more step: Catervas needs make and g++.` | Type **y** and press **Enter** to let Catervas install them, or do [Install the build tools](#install-the-build-tools). Then run `scripts/start.sh` again. |
| `Catervas could not install its parts.` or `Catervas could not build its parts.` | Read the lines above that text for the reason. The full output is in the file that the last line names. Then run `scripts/start.sh` again. |
| `git: command not found` | Do [Check that Git is there](#check-that-git-is-there). |
| `scripts/start.sh: No such file or directory` | The terminal is not in the `Catervas` folder. Run `cd Catervas` first. |
| `Catervas is already running.` | Use the link that it prints after that line. |
| `Catervas runs with the code from before this build.` | Do nothing. Catervas starts again by itself with the new code, then prints the link. |
| `Catervas did not start, because another program on this computer already uses port 4777.` | Stop that program, or run the command that Catervas prints. It starts Catervas on another port. |
| `Catervas did not start, because it may not write in its folder…` | Run the command that Catervas prints, then start Catervas again without `sudo`. |
| `Catervas did not start, because its data file … is damaged.` | Put a backup back with the commands that Catervas prints. |
| `Catervas did not start. The disk is full.` | Delete files that you do not need, then start Catervas again. |
| `Catervas did not start.` and a reason that is not in this table | Open the file it names, copy its last lines, and ask for help in [Catervas's issues on GitHub](https://github.com/abdshaat/Catervas/issues). |
| `Catervas could not download pnpm…` | Check your internet connection and run `scripts/start.sh` again. |
| `Catervas could not install its parts.` | A download stopped. Check your internet connection and run `scripts/start.sh` again. |
| `Catervas could not build its parts.` | Close other programs, check that the disk has free space, and run `scripts/start.sh` again. |

## Next step

On **Welcome to Catervas**, choose **Sign in or create an account** or **Continue without an account**. For [browser access](/guide/catervas-account), sign in on the computer that will run your agents. Use the same email address in both places.

[Quick Start](/guide/quick-start) takes you through your first task. [Your first agent](/guide/first-agent) explains the steps for a project that needs GitHub.
