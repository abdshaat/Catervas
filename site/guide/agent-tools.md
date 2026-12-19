---
description: The tools that Catervas gives an agent in a workspace, grouped by the connection they come from, with one line about each.
---

# Workspace tools

Catervas gives each agent in a workspace a set of tools. With these tools, the agent makes and changes the pages, threads and jobs that the person sees in the dashboard. The tools come in two connections: `catervas-workspace` and `catervas-jobs`.

This page lists the tools, so that a person knows what an agent can do and an agent knows which tool fits a request. Each tool's own description, which the agent reads when it looks the tool up, gives the full details.

## Which tool for which request

| The person asks for | The agent uses |
| --- | --- |
| A doc, a report, notes, a plan or a summary | A page, with `create_page` |
| A list of things to track in rows | A table in a page, with `create_page` and `edit_page` |
| Slides or a deck | A PowerPoint file, made with the `pptx` skill and given with `give_file` |
| A file, or a changed copy of a file they sent | `give_file`, with the file from the project folder |
| A page as a Word or PDF file | `export_page`, which gives the file in the chat |
| Anything, in a conversation | A request in the thread, with `add_request`, settled with `settle_request` |
| Work on a schedule | A job, with `create_job` |
| A decision that only the person can make | `ask_the_person` on Waiting on you, or `ask_in_chat` in the open chat |
| A sign-in to a connector that the agent holds, or a new library service that needs no key | `ask_to_sign_in`, a **Sign in** button in the open chat |

## catervas-workspace

### The workspace

| Tool | What it does |
| --- | --- |
| `read_workspace_overview` | Reads what goes on in the workspace now: the goal, the threads that are not settled, the jobs that wake up soon and the knowledge pages. |
| `read_goal` | Reads the goal that the person set for the workspace, and how it stands. |
| `report_goal` | Reports how the goal stands: done, blocked or still in work. |
| `ask_the_person` | Asks the person one question, decision or task. It waits in the thread that asked it, on Waiting on you and in the chat. |
| `ask_in_chat` | Asks the person one to four short questions as a card in the open chat. |
| `ask_to_sign_in` | Asks the person to sign in to one of the agent's connectors, as a card with a **Sign in** button in the open chat. For a library service that the agent does not have yet, and that needs no key, the button is **Add and sign in**: it gives the agent the service, then opens the sign-in page. The agent can use the new service after its next start. |
| `give_file` | Gives the person a file from the project folder, with a download button in the chat. |

### Pages

| Tool | What it does |
| --- | --- |
| `create_page` | Makes a new page. |
| `read_page` | Reads a page as Markdown, or one part of it. |
| `search_pages` | Finds the pages that hold given words, best first. |
| `write_page` | Replaces the whole text of a page. |
| `edit_page` | Replaces one exact passage of a page. |
| `append_to_page` | Adds text to the end of a page. |
| `move_page` | Puts a page inside another page, or at the top level. |
| `set_page_emoji` | Sets or removes a page's emoji. |
| `read_page_connections` | Shows which pages a page sits inside, holds and links to. |
| `list_page_versions` | Lists a page's earlier versions. |
| `restore_page_version` | Brings back an earlier version of a page. |
| `undelete_page` | Brings back a deleted page. |
| `export_page` | Makes a Word file or a PDF file of one page, and gives it to the person with a download button in the chat. |
| `add_knowledge` | Writes down a fact about the workspace or its people, such as where something is, in a knowledge page. A lesson about a project's code goes to the Context center instead. |
| `propose_context_change` | Proposes a lesson about a project's code, tests or repository for the [Context center](./context-center.md). It waits there until a person approves it. |

### Slides

Slides and creatives left Catervas on 13 December 2026, and their tools, such as `create_design` and `add_slide`, went with them. An agent that calls one of these tools gets an answer that tells it what to do instead. To make slides, the agent writes a PowerPoint file with the `pptx` skill and gives it to the person with `give_file`.

### Spreadsheets, folders and whiteboards

Agents have no tools for spreadsheets, folders and whiteboards any more. Tools such as `create_spreadsheet`, `create_folder` and `draw_diagram` are gone, and an agent that calls one of them gets an answer that tells it what to do instead. The agent keeps a list as a table in a page, puts a page inside another page instead of in a folder, and describes a plan in a page.

### Listing, renaming and deleting pages

| Tool | What it does |
| --- | --- |
| `list_items` | Lists the pages of the workspace. |
| `rename_item` | Renames a page. |
| `delete_item` | Puts a page in the Deleted list. `undelete_page` brings it back. |

### Threads

Each conversation is a thread. The agent records each request of the person, and Catervas follows the thread until every request is finished. [Threads](/guide/threads) explains this for the person.

| Tool | What it does |
| --- | --- |
| `add_request` | Records one request of the person in this thread, before its work starts. A request that changes code is marked as such, and it settles only when its pull request is merged. |
| `settle_request` | Settles a finished request, with its result and links. A request that changes code waits for the merge instead, and Catervas settles it by itself. |
| `reopen_request` | Opens a finished request again, when the person says that its result is wrong or not finished. |
| `close_request` | Closes a request that the person no longer wants, only when the person asks for it. |
| `no_new_request` | Says that the person's newest message asks for nothing new, such as "thanks". |
| `read_requests` | Reads the thread's requests, their states and results, and whether the thread is settled. |
| `link_pull_request` | Links a pull request to a request by hand, only when Catervas did not find it by itself. |

### Jobs

| Tool | What it does |
| --- | --- |
| `list_jobs` | Lists the workspace's jobs and their schedules. |
| `read_job` | Reads one job and its steps. |
| `create_job` | Makes a job from steps and a schedule. A step can be code that Catervas runs by itself, with no AI model. |
| `update_job` | Changes a job. |
| `delete_job` | Deletes a job. |

### Tools that left

The board, its cards, epics and the software factory left Catervas. Their tools went with them, such as `create_board_card`, `move_board_card`, `get_run_context` and `deliver_run`. An agent that calls one of these tools gets an answer that tells it to use the thread tools above instead.

## catervas-jobs

| Tool | What it does |
| --- | --- |
| `finish_step` | Reports that a step of a job is finished, with its result. Only in a run of a job. |
| `save_loop` | Writes or changes a loop on the agent's Loops tab. The person starts it. |
| `list_loops` | Lists the agent's loops and how each stands. |
