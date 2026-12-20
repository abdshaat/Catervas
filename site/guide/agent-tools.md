---
description: The tools that Catervas gives an agent in a workspace, grouped by the connection they come from, with one line about each.
---

# Workspace tools

Catervas gives each agent in a workspace a set of tools. With these tools, the agent makes and changes the documents, design systems, cards and jobs that the person sees in the dashboard. The tools come in two connections: `catervas-workspace` and `catervas-jobs`.

This page lists the tools, so that a person knows what an agent can do and an agent knows which tool fits a request. Each tool's own description, which the agent reads when it looks the tool up, gives the full details.

## Which tool for which request

| The person asks for | The agent uses |
| --- | --- |
| A doc, a report, notes, a plan or a summary | A document, with `create_artifact` |
| A list of things to track in rows | A table in a document, with `create_artifact` and `edit_artifact` |
| A website, an app or a screen | The design system: the agent reads it with `read_artifact` first, and fills it with `edit_artifact` |
| Slides or a deck | A PowerPoint file, made with the `pptx` skill and given with `give_file` |
| A file, or a changed copy of a file they sent | `give_file`, with the file from the project folder |
| A document as a Word or PDF file | `export_page`, which gives the file in the chat |
| A task or work to track | A card, with `create_board_card` |
| Work on a schedule | A job, with `create_job` |
| A decision that only the person can make | `ask_the_person` on Waiting on you, or `ask_in_chat` in the open chat |
| A sign-in to a connector that the agent holds, or a new library service that needs no key | `ask_to_sign_in`, a **Sign in** button in the open chat |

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

### Documents and design systems

Documents (the pages in the sidebar) and design systems are both artifacts. One set of nine tools works for both kinds. The agent names an artifact by its id, by its name when only one artifact has it, or by its path through the artifacts that it sits inside, such as `Plan/Brand`. Catervas reads the kind from the artifact itself.

| Tool | What it does |
| --- | --- |
| `list_artifacts` | Lists the documents and design systems of the workspace, with the kind, name, path and place of each. It can list one kind only, or only those whose name holds given words. |
| `create_artifact` | Makes a document or a design system, at the top level or inside another artifact. A new design system is empty. |
| `read_artifact` | Reads a document as Markdown, or one part of it. Reads a design system in short, or one section or item in full. |
| `edit_artifact` | Changes part of an artifact. In a document, it replaces one exact passage or adds text at the end. In a design system, it changes one section. |
| `rewrite_artifact` | Replaces the whole text of a document. A design system has no whole text, so the agent changes it with `edit_artifact`. |
| `rename_artifact` | Gives a document or a design system a new name. |
| `move_artifact` | Puts an artifact inside another artifact, or at the top level. A document can sit inside a design system, and a design system inside a document. |
| `delete_artifact` | Puts a document or a design system in the Deleted list, with everything inside it. With `restore`, it brings one back. |
| `artifact_versions` | Lists, reads or brings back the earlier versions of a document. Design systems have no versions yet. |

### Other tools for documents

| Tool | What it does |
| --- | --- |
| `search_pages` | Finds the documents and design systems that hold given words, best first. |
| `export_page` | Makes a Word file or a PDF file of one document, and gives it to the person with a download button in the chat. |
| `show_in_chat` | Shows a document as a card in the open chat. |
| `add_knowledge` | Writes down a fact about the workspace or its people, such as where something is, in a knowledge page. A lesson about a project's code goes to the Context center instead. |
| `propose_context_change` | Proposes a lesson about a project's code, tests or repository for the [Context center](./context-center.md). It waits there until a person approves it. |

### The older page and design system tools

The tools that came before the artifact tools still work, because saved jobs, skills and agents name them. Each one does the same as an artifact tool:

| Older tool | Same as |
| --- | --- |
| `list_items` | `list_artifacts` |
| `create_page` | `create_artifact` |
| `read_page`, `read_design_system` | `read_artifact` |
| `edit_page`, `append_to_page`, `write_design_system` | `edit_artifact` |
| `write_page` | `rewrite_artifact` |
| `rename_item` | `rename_artifact` |
| `move_page` | `move_artifact` |
| `delete_item`, `undelete_page` | `delete_artifact` |
| `list_page_versions`, `restore_page_version` | `artifact_versions` |

`set_page_emoji` sets or removes a document's emoji, and `comment_on_design_system` writes a comment in a design system. These two tools have no artifact tool yet.

### Slides

Slides and creatives left Catervas on 13 December 2026, and their tools, such as `create_design` and `add_slide`, went with them. An agent that calls one of these tools gets an answer that tells it what to do instead. To make slides, the agent writes a PowerPoint file with the `pptx` skill and gives it to the person with `give_file`.

### Spreadsheets, folders and whiteboards

Agents have no tools for spreadsheets, folders and whiteboards any more. Tools such as `create_spreadsheet`, `create_folder` and `draw_diagram` are gone, and an agent that calls one of them gets an answer that tells it what to do instead. The agent keeps a list as a table in a document, puts a document inside another artifact instead of in a folder, and describes a plan in a document.

### Links between pages

Every page stands alone, so a page holds no links to other pages, and the tool `read_page_connections` is gone. An agent names another page in plain words. If an agent still writes a page's name between double square brackets, such as `[[Cloud plan]]`, Catervas keeps the name as plain text. `read_artifact` lists the documents inside a document under its text, and `rewrite_artifact` and `edit_artifact` leave those lines out.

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

## catervas-jobs

| Tool | What it does |
| --- | --- |
| `finish_step` | Reports that a step of a job is finished, with its result. Only in a run of a job. |
| `save_loop` | Writes or changes a loop on the agent's Loops tab. The person starts it. |
| `list_loops` | Lists the agent's loops and how each stands. |
