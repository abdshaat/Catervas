---
description: Install Catervas from its GitHub repository and open the dashboard. The steps also prepare a computer that has never run a terminal.
---

# Install Catervas

This page takes you from nothing to Catervas on your computer, with the dashboard open in your browser. Catervas is released, and you install it from its repository on GitHub.

::: tip Windows or a Mac?
[A desktop app](/guide/desktop-app) that needs none of these steps will come later. It is not available yet.
:::

## What you need

| Requirement | Details |
| --- | --- |
| Operating system | Linux or macOS. On Windows, use WSL2 (Windows Subsystem for Linux). |
| Node.js | Version 22 or newer. |
| pnpm | Needed to build Catervas from its repository. |
| Build tools | Python 3, `make` and a C++ compiler, which two of Catervas's parts need while they are installed. If one is missing, `scripts/start.sh` names it and offers to install it. |
| An agent program | Claude Code or Codex. Catervas finds the programs that are already on your computer, and offers to install one that is not there. |
| An AI account of your own | Catervas provides no AI model. For Claude Code, have an Anthropic API key or a Claude subscription ready. For Codex, have a ChatGPT plan ready. You pay the model's maker directly. Each agent keeps these in its own Model center. |
| Docker | Optional. Needed only for agents that run in containers. |
| A web browser | To open the dashboard. |

::: tip Not sure what is missing?
Once Catervas is installed, `scripts/catervas.sh doctor` in the `Catervas` folder checks your setup and says in plain words what is fine and what needs fixing.
:::

## New to the terminal? Prepare your computer first

If you already have Node.js 22, the build tools and Git, skip to [the quickest way](#the-quickest-way-run-it-from-the-repository). Otherwise, these steps prepare your computer. You do not need to know how to program, and the first time takes about 20 minutes.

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

## The quickest way: run it from the repository

One command installs what Catervas needs, builds it and starts it:

```bash
git clone --branch main https://github.com/abdshaat/Catervas.git
cd Catervas
scripts/start.sh
```

When Catervas starts, it prints a link to the dashboard and opens the dashboard in your browser.

`scripts/start.sh` installs and rebuilds everything each time, so it is safe to run again.

To stop Catervas and everything it started:

```bash
scripts/stop.sh
```

This stops every agent and Catervas itself, then removes the Docker containers and networks that Catervas created. It leaves Docker images in place, so the next start is quick.

## Or: install the `catervas` command

To use `catervas` from anywhere on your computer, build a package and install it. First do [Install the build tools](#install-the-build-tools). Then run these lines in the `Catervas` folder:

```bash
npx --yes pnpm@10.28.0 install
npx --yes pnpm@10.28.0 package
npm install -g ./release/catervas-*.tgz
catervas start
```

If npm says `EACCES: permission denied`, Node.js is in a folder that belongs to the administrator. Run the third line again with `sudo` in front of it. Do not use `sudo` for the other lines.

The `./` before `release/` matters. Without it, npm reads the path as the name of a repository and fails.

Catervas is not published to npm yet, so for now the package is built from the repository first. The package named `catervas` on npm is empty. If you installed it, remove it with `npm uninstall -g catervas`.

## Updating Catervas

Catervas tells you when a new release is available. You do not need Git to install it.

Once a day, Catervas asks GitHub for the newest release. When a newer one exists, the dashboard shows a line at the top: "Catervas 0.1.3 is available". **What is new** opens the release note and the command that installs the release. `catervas start`, `catervas status` and `catervas doctor` print the same command. Catervas never installs a release by itself.

To install the release:

1. Copy the command from the dashboard.
2. Paste it in a terminal and press Enter.

If you run Catervas from the repository, the command is `scripts/update.sh` in the `Catervas` folder. If you installed the `catervas` command, it is `catervas update`.

If you installed the package for version 0.1.9 or earlier, `catervas update` can report that a release has no package. These versions only accept downloads from the former repository address. For the first update after the transfer, use the package for a newer release.

1. Open [Catervas releases](https://github.com/abdshaat/Catervas/releases).
2. Download the `catervas-<version>.tgz` file from the newer release.
3. In the download folder, run `npm install -g ./catervas-<version>.tgz` with the exact file name.
4. Restart Catervas.

The command shows what is new, then stops Catervas, installs the release and starts Catervas again. Agents that run at that time continue to run. When it finishes, reload the dashboard in your browser.

The command does not change a copy of the repository that you changed yourself, or that follows a branch other than `main`. In that case it says so and changes nothing. Update such a copy with Git, as before.

The daily question to GitHub carries nothing about you or your work. To stop it, set the environment variable `CATERVAS_UPDATE_CHECK=off` and restart Catervas.

If your `Catervas` folder has no `scripts/update.sh`, your copy is older than this command. Update it one last time with Git:

1. Open a terminal in the `Catervas` folder.
2. Run `git pull`.
3. Run `scripts/start.sh`.

## Keep the dashboard link private

The link Catervas opens contains a secret that lets your browser in. Anyone who has the link can use your dashboard, so do not share it or paste it anywhere public. If you close the tab or lose the link, open a terminal in the `Catervas` folder and run:

```bash
scripts/catervas.sh open
```

If you installed the `catervas` command, run `catervas open`.

## When setup goes wrong

Find the last lines that the terminal printed in this table.

| What the terminal says | What to do |
| --- | --- |
| `Catervas needs Node.js 22 or newer, and Node.js is not installed on this computer.` | Do [Install Node.js](#install-node-js), open a new terminal, and run `scripts/start.sh` again. |
| `Catervas needs Node.js 22 or newer, and this computer has Node.js 20…` | Do [Install Node.js](#install-node-js) again to get version 24. |
| `Catervas needs pnpm, and could not fetch it…` | Install pnpm from [pnpm.io/installation](https://pnpm.io/installation), then run `scripts/start.sh` again. |
| `One more step: Catervas needs make and g++.` | Press **Enter** to let Catervas install them, or do [Install the build tools](#install-the-build-tools). Then run `scripts/start.sh` again. |
| `git: command not found` | Do [Check that Git is there](#check-that-git-is-there). |
| `scripts/start.sh: No such file or directory` | The terminal is not in the `Catervas` folder. Run `cd Catervas` first. |
| `Catervas is already running.` | Use the link that it prints after that line. |
| `Catervas did not start, because another program on this computer already uses port 4777.` | Stop that program, or run the command that Catervas prints. It starts Catervas on another port. |
| `Catervas did not start, because it may not write in its folder…` | Run the command that Catervas prints, then start Catervas again without `sudo`. |
| `Catervas did not start, because its data file … is damaged.` | Put a backup back with the commands that Catervas prints. |
| `Catervas did not start. The disk is full.` | Delete files that you do not need, then start Catervas again. |
| `Catervas did not start.` and a reason that is not in this table | Open the file it names, copy its last lines, and ask for help in [Catervas's issues on GitHub](https://github.com/abdshaat/Catervas/issues). |
| `Catervas could not download pnpm…` | Check your internet connection and run `scripts/start.sh` again. |
| `Catervas could not install its parts.` | A download stopped. Check your internet connection and run `scripts/start.sh` again. |
| `Catervas could not build its parts.` | Close other programs, check that the disk has free space, and run `scripts/start.sh` again. |
| `catervas: command not found` | If you run Catervas from the repository, there is no `catervas` command. Use `scripts/catervas.sh` in the `Catervas` folder in its place. For example, `scripts/catervas.sh open`. |

## Next step

The dashboard asks what your agent must do first. The [quick start](/guide/quick-start) shows the steps. An optional [Catervas account](/guide/catervas-account) is in **Settings**, and you can leave it out. [Your first agent](/guide/first-agent) explains it.
