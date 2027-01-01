---
title: "Commands: start, stop, update and back up"
description: The scripts that start, stop, update, check, back up and remove Catervas, and what each one does.
---

# Commands

You use Catervas from the dashboard. A few scripts in the `Catervas` folder start it, stop it and manage its data. Open a terminal in that folder before you run one.

| Script | What it does |
| --- | --- |
| `scripts/start.sh` | Installs what Catervas needs, builds it, starts it and opens the dashboard. You can safely run it again. When Catervas runs already, it prints a new link. If the build brought new code, it also starts Catervas again, and agents that work continue to work. Add `--no-open` to print only the link. |
| `scripts/stop.sh` | Stops every agent and Catervas, and removes the Docker containers and networks that Catervas created. Work that breaks off waits for you after the next start. See [Threads](/guide/threads#work-that-a-restart-stopped). |
| `scripts/update.sh` | Installs the newest release of Catervas. It shows what is new, stops Catervas, installs the release and starts Catervas again. Agents that run at that time continue to run. The **Update** button in the dashboard does the same. See [Updating Catervas](/guide/getting-started#updating-catervas). |

You seldom need the next scripts, because the dashboard does the same in **Settings**. Only a restore needs the terminal.

| Script | What it does |
| --- | --- |
| `scripts/catervas.sh status` | Says whether Catervas runs, and lists your agents. |
| `scripts/catervas.sh autostart on` | Starts Catervas when you sign in to your computer. `off` removes this again, and `status` says which it is. See [Start with this computer](/guide/settings#start-with-this-computer). |
| `scripts/catervas.sh doctor` | Checks the setup and says what needs a fix. |
| `scripts/catervas.sh stop` | Stops Catervas only. Agents that run at that time continue to run. |
| `scripts/catervas.sh backup` | Makes a backup of Catervas's data. |
| `scripts/catervas.sh backups` | Lists the backups. |
| `scripts/catervas.sh restore <name>` | Restores a backup. Stop Catervas first. |

## Removing Catervas

1. Run `scripts/catervas.sh autostart off`, if you switched on **Start with this computer**.
2. Run `scripts/stop.sh`.
3. Delete the `Catervas` folder.

Your data stays in place. [Your data and backups](/guide/data-and-backups) says where it is.
