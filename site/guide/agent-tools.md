---
description: The tools that Catervas gives an agent in a workspace, grouped by the connection they come from, with one line about each.
---

# Workspace tools

Catervas gives each agent in a workspace a set of tools. With these tools, the agent makes and changes the documents, design systems, threads and jobs that the person sees in the dashboard. The tools come in two connections: `catervas-workspace` and `catervas-jobs`.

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
| Anything, in a conversation | A request in the thread, with `add_request`, settled with `settle_request` |
| Work on a schedule | A job, with `create_job` |
| A decision that only the person can make | `ask_the_person` on Waiting on you, or `ask_in_chat` in the open chat |
| A sign-in to a connector that the agent holds, or a new service from Catervas Skills & Connectors that needs no key | `ask_to_sign_in`, a **Sign in** button in the open chat |

## catervas-workspace

### The workspace

| Tool | What it does |
| --- | --- |
| `read_workspace_overview` | Reads the current goal, open threads, upcoming jobs, guides, project description, memory, code map and workflows. |
| `read_goal` | Reads the goal that the person set for the workspace, and how it stands. |
| `report_goal` | Reports how the goal stands: done, blocked or still in work. |
| `ask_the_person` | Asks the person one question, decision or task. It waits in the thread that asked it, on Waiting on you and in the chat. |
| `ask_in_chat` | Asks the person one to four short questions as a card in the open chat. |
| `ask_to_sign_in` | Asks the person to sign in to one of the agent's connectors, as a card with a **Sign in** button in the open chat. For a service from Catervas Skills & Connectors that the agent does not have yet, and that needs no key, the button is **Add and sign in**: it gives the agent the service, then opens the sign-in page. The agent can use the new service after its next start. |
| `give_file` | Gives the person a file from the project folder, with a download button in the chat. |

### Documents and design systems

Documents (the pages of the Artifacts place) and design systems are both artifacts. One set of nine tools works for both kinds. The agent names an artifact by its id, by its name when only one artifact has it, or by its path through the artifacts that it sits inside, such as `Plan/Brand`. Catervas reads the kind from the artifact itself.

| Tool | What it does |
| --- | --- |
| `list_artifacts` | Lists the documents and design systems of the workspace, with the kind, name, path and place of each. It can list one kind only, or only those whose name holds given words. |
| `create_artifact` | Makes a document or a design system, at the top level or inside another artifact. A new design system is empty. With `pinned`, it also pins the artifact, when the person asks for that. |
| `read_artifact` | Reads a document as Markdown, or one part of it. Reads a design system in short, or one section or item in full. |
| `edit_artifact` | Changes part of an artifact. In a document, it replaces one exact passage or adds text at the end. In a design system, it changes one section. With `pinned`, it pins an artifact or takes its pin away. |
| `rewrite_artifact` | Replaces the whole text of a document. A design system has no whole text, so the agent changes it with `edit_artifact`. |
| `rename_artifact` | Gives a document or a design system a new name. |
| `move_artifact` | Puts an artifact inside another artifact, or at the top level. A document can sit inside a design system, and a design system inside a document. |
| `delete_artifact` | Puts a document or a design system in the Deleted list, with everything inside it. With `restore`, it brings one back. |
| `artifact_versions` | Lists, reads or brings back the earlier versions of a document, or of one item of a design system. It also brings back an item that someone deleted. |

### Other tools for documents

| Tool | What it does |
| --- | --- |
| `search_pages` | Finds the documents and design systems that hold given words, best first. |
| `export_page` | Makes a Word file or a PDF file of one document, and gives it to the person with a download button in the chat. |
| `show_in_chat` | Shows a document as a card in the open chat. |
| `add_skill` | Puts a skill that the agent made in Catervas Skills & Connectors, with all its files. It gives the skill to no agent, and it never replaces a skill that is there already. |
| `add_knowledge` | Writes down a fact about the workspace or its people, such as where something is, in a guide of the Context center. A lesson about a project's code goes to `propose_context_change` instead. |
| `list_guides` | Lists the guides of the [Context center](./context-center.md#guides): the pages for agents, with the first line of each and whether it is append-only. |
| `create_guide` | Makes a guide: a page for agents, such as rules, a code map, a runbook or a decision log. It can be append-only. |
| `move_guide` | Moves a page, with the pages inside it, between Artifacts and the Context center. It keeps its id, text and versions. |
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

### Sheets in Artifacts

Use `read_artifact` for the current revision. Use `edit_artifact` on the same sheet. To change two prices, give the sheet ID, revision and `"range":"B2:B3","values":[[10],[15]]`. To clear those cells, give the range and `"clear":true`. Addresses use saved order. The first data row is row 1. New columns accept text.

For structural edits, use a separate call. Use `rows` and `columns` to add or update entries by ID. Use `removeRows` or `removeColumns` to delete entries. To insert or move entries, list each final ID once in `rowOrder` or `columnOrder`. Read all pages before you reorder rows.

The old spreadsheet, folder and whiteboard tools are no longer available.

### Links between pages

Every page stands alone, so a page holds no links to other pages, and the tool `read_page_connections` is gone. An agent names another page in plain words. If an agent still writes a page's name between double square brackets, such as `[[Cloud plan]]`, Catervas keeps the name as plain text. `read_artifact` lists the documents inside a document under its text, and `rewrite_artifact` and `edit_artifact` leave those lines out.

### Threads

Each conversation is a thread. The agent records each request of the person, and Catervas follows the thread until every request is finished. [Threads](/guide/threads) explains this for the person.

| Tool | What it does |
| --- | --- |
| `add_request` | Records one request of the person in this thread, before its work starts. A request that changes code is marked as such, and it settles only when its pull request is merged. |
| `settle_request` | Requires the result and a context review of `updated`, `proposed` or `unchanged`. Code requests wait for a merge. |
| `review_request` | Records a [context review](./context-center.md#what-happens-after-a-task) before a merge or after automatic completion. |
| `reopen_request` | Opens a finished request again, when the person says that its result is wrong or not finished. |
| `close_request` | Closes a request that the person no longer wants, only when the person asks for it. |
| `no_new_request` | Says that the person's newest message asks for nothing new, such as "thanks". |
| `read_requests` | Reads the thread's requests, their states and results, and whether the thread is settled. |
| `link_pull_request` | Links a pull request to a request by hand, only when Catervas did not find it by itself. |
| `hand_to_agent` | Gives a piece of work to another agent of the workspace. Catervas opens a new thread in that agent with the work as its request, and gives the result back to the first thread once the new thread is settled. A handed thread cannot hand work on again, and at most five handed threads can be open in a workspace at once. |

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
