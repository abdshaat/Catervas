---
description: The tools that Catervas gives an agent in a workspace, grouped by the connection they come from, with one line about each.
---

# Workspace tools

Catervas gives each agent in a workspace a set of tools. With these tools, the agent makes and changes the pages, spreadsheets, cards, jobs and drawings that the person sees in the dashboard. The tools come in three connections: `catervas-workspace`, `catervas-whiteboard` and `catervas-jobs`.

This page lists the tools, so that a person knows what an agent can do and an agent knows which tool fits a request. Each tool's own description, which the agent reads when it looks the tool up, gives the full details.

## Which tool for which request

| The person asks for | The agent uses |
| --- | --- |
| A doc, a report, notes, a plan or a summary | A page, with `create_page` |
| A list of things to track in rows | A spreadsheet, with `create_spreadsheet` |
| Slides or a deck | A PowerPoint file, made with the `pptx` skill and given with `give_file` |
| A file, or a changed copy of a file they sent | `give_file`, with the file from the project folder |
| A task or work to track | A card, with `create_board_card` |
| Work on a schedule | A job, with `create_job` |
| A decision that only the person can make | `ask_the_person` on Waiting on you, or `ask_in_chat` in the open chat |
| A sign-in to a connector that the agent holds, or a new library service that needs no key | `ask_to_sign_in`, a **Sign in** button in the open chat |
| A drawing of a plan | `draw_diagram` on a whiteboard |

## catervas-workspace

### The workspace

| Tool | What it does |
| --- | --- |
| `read_workspace_overview` | Reads what goes on in the workspace now: the goal, the cards in work, the questions that wait and the knowledge pages. |
| `read_goal` | Reads the goal that the person set for the workspace, and how it stands. |
| `report_goal` | Reports how the goal stands: done, blocked or still in work. |
| `ask_the_person` | Puts one question for the person on Waiting on you. |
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
| `add_knowledge` | Writes down a fact about the workspace or its people, such as where something is, in a knowledge page. A lesson about a project's code goes to the Context center instead. |
| `propose_context_change` | Proposes a lesson about a project's code, tests or repository for the [Context center](./context-center.md). It waits there until a person approves it. |

### Spreadsheets

| Tool | What it does |
| --- | --- |
| `create_spreadsheet` | Makes a new spreadsheet of tables, fields and records. |
| `read_table` | Reads a table's fields and records. |
| `add_table` | Adds an empty table to a spreadsheet. |
| `add_records` | Adds records to a table. |
| `update_records` | Changes values of records. |
| `delete_records` | Deletes records from a table. |
| `add_field` | Adds a field, which is a column, to a table. |
| `change_field` | Renames a field, or changes its type or its choices. |

### Slides

Slides and creatives left Catervas on 13 December 2026, and their tools, such as `create_design` and `add_slide`, went with them. An agent that calls one of these tools gets an answer that tells it what to do instead. To make slides, the agent writes a PowerPoint file with the `pptx` skill and gives it to the person with `give_file`.

### Folders and items

| Tool | What it does |
| --- | --- |
| `list_items` | Lists the pages and spreadsheets of the workspace. |
| `list_folders` | Lists the folders. |
| `create_folder` | Makes a folder for spreadsheets. |
| `rename_folder` | Renames a folder. |
| `move_folder` | Moves a folder into another folder. |
| `delete_folder` | Deletes a folder. |
| `move_item` | Moves a spreadsheet into a folder. |
| `rename_item` | Renames a page or a spreadsheet. |
| `delete_item` | Deletes a page or a spreadsheet. |

### The board

| Tool | What it does |
| --- | --- |
| `read_task_board` | Reads the board: its columns and the cards in each. |
| `read_board_card` | Reads one card in full, with its comments. |
| `create_board_card` | Makes a card, or a sub-card inside a card. |
| `change_board_card` | Changes a card's title, description, holder, days, priority or labels. |
| `move_board_card` | Moves a card to another column or place. |
| `comment_on_board_card` | Writes a short comment on a card. |
| `create_board_column` | Adds a new column to the board, at the end or at a place it names. |

### Jobs

| Tool | What it does |
| --- | --- |
| `list_jobs` | Lists the workspace's jobs and their schedules. |
| `read_job` | Reads one job and its steps. |
| `create_job` | Makes a job from steps and a schedule. A step can be code that Catervas runs by itself, with no AI model. |
| `update_job` | Changes a job. |
| `delete_job` | Deletes a job. |

### Software factory runs

A run is the work of building an application from one spec that a person approved. These tools let the agent read the run and save what its checks showed.

| Tool | What it does |
| --- | --- |
| `get_run_context` | Reads the approved scope of the run: the spec and its approved revision, the repository, the branch, the tests, the repair limit and what the agent may do. It also gives the agent's own step, which is the step whose card the agent holds. If the spec page changed after the approval, it says so. |
| `get_run_status` | Reads how the run stands: its state, how many steps wait, run or passed, and which requirements have no passed check yet. |
| `record_evidence` | Saves the result of one check for the agent's own running step. Catervas refuses the result if the step belongs to another agent, if the revision is not the approved one, or if the text holds a key. A repeated result is saved once. |
| `deliver_run` | Delivers a run when all its tasks are verified. Catervas checks the pull request with GitHub. The last commit of the pull request must be the version of the code that the final check proved, and no required check may fail or wait. Then Catervas writes one report page and marks the run delivered. |

## catervas-whiteboard

| Tool | What it does |
| --- | --- |
| `list_whiteboards` | Lists the whiteboards and the drawings on each. |
| `read_whiteboard` | Reads a whiteboard as words: its drawings, notes and arrows. |
| `create_whiteboard` | Makes a new, empty whiteboard. |
| `rename_whiteboard` | Renames a whiteboard. |
| `draw_diagram` | Draws a plan from boxes, groups and arrows. Catervas places them. |
| `redraw_diagram` | Replaces what is in one drawing. |
| `remove_diagram` | Takes a drawing off the board. |

## catervas-jobs

| Tool | What it does |
| --- | --- |
| `finish_step` | Reports that a step of a job is finished, with its result. Only in a run of a job. |
| `save_loop` | Writes or changes a loop on the agent's Loops tab. The person starts it. |
| `list_loops` | Lists the agent's loops and how each stands. |
