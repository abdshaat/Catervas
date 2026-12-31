---
title: "Context center: shared rules, guides and memory for agents"
description: How the Context center gives every agent of a workspace the same project description, memory, workflows, code map and guides.
---

# Context center

The Context center gives each agent the same project rules, guides and lessons. New agents receive the current context at the first ordinary message. Each workspace has its own context, and nothing in it reaches another workspace.

The Context center also holds the workspace's **guides**: the pages for agents, such as rules, code maps, runbooks, decision logs and the plans that agents build from. Pages for people stay in Artifacts. See [Guides](#guides) below.

The context has four kinds of file:

- **Project description**: the facts that the code does not show. Examples are what the product does, who uses it, its repositories, its base branch and the command that checks each repository. It has the largest effect on the work, so write it first.
- **Memory**: a list of items. Each item is a lasting rule from a person, or a lesson that an agent learned, such as a trap to avoid.
- **Workflows**: the steps that an agent follows to fix a bug, to build a feature and to build a new application.
- **Code map**: for each connected GitHub repository, an index of its areas and one note for each area.

## Guides

A guide is a page for the agents of the workspace, not for people. Every agent of the workspace reads guides. A guide keeps every version, as any page does.

- **Where guides show.** The Context center lists the guides under **Guides**. Press a guide to read it there. To change it, press **Open in the page editor**. Guides do not show in Artifacts or in the search that **Ctrl K** opens. When an agent makes or changes a guide, the chat, the panel beside it and **Activity** do not show it.
- **Required guides come first.** Start a guide with `Use when: every task.` to make it required. Catervas also recognises **About this workspace**, **Standing rules** and **Agent guide: standing rules**. Their text is in the first message of each conversation, up to 24,000 characters together, so keep them short. Put detailed steps in separate guides for specific tasks.
- **Other guides depend on the task.** The first message holds the text of the one or two guides that fit your request best. Catervas compares the start of your message with the name and the "Use when" line of each guide, and with the code files that the guide names. From a long guide, only the parts that fit are there. The message also includes a short list of the other guides: first those that fit the words of your message, then those that agents read last. Agents can search all guides. For example, a guide can start with `Use when: a release fails.` Keep this line short, because the list shows its first 120 characters.
- **Guides that grow old.** Each build of the code map looks for the files and names of code that a guide writes between backticks. When a name was in the code and is gone, agents see that beside the guide, so that they do not rely on it.
- **New guides.** When an agent makes a page whose first line starts with "Use when:", the page becomes a guide. A page that you or an agent make inside a guide is a guide too. A page that you write in the editor stays in Artifacts until you move it. Agents make guides for their own notes, rules and plans.
- **Moving a page.** To move a page to the Context center, open its **⋯** menu and choose **Move to Context center**. To move a guide back, choose **Move to Artifacts**. The pages inside it move with it, and it keeps its text and versions.
- **Append-only guides.** A guide can be append-only, such as a decision log. Agents can then only add text at its end, and you can still change any part of it. To switch this on or off, open the guide's **⋯** menu. A guide that moves back to Artifacts stops being append-only.

When you update Catervas, it moves each page whose first line starts with "Use when:" to the Context center one time, with the pages inside it. A page that you move back to Artifacts after that stays there.

## How agents receive changes

Catervas checks the current project context before each ordinary message. A command keeps its own arguments. If a command starts the thread, the next ordinary message receives the context.

A change to memory sends the current memory to the agent on its next ordinary message. A new guide, or a changed required guide, is named on the next ordinary message too. Older versions remain available for recovery.

The required guides are in the first message, so an agent does not have to open them. When a required guide changes, the next ordinary message shows the agent the changed lines. If the required guides are too long for the first message, or a change is too large to show, Catervas asks the agent to read the guide before it changes workspace pages or settles a request. This check applies to the workspace connection. It cannot check every local command or prove that an agent followed each instruction.

## What happens after a task

Before an agent settles a request, it must report one of three outcomes.

- **Updated** means the agent reports that it saved a fact or corrected a guide.
- **Proposed** means the agent reports that it proposed a code lesson. The usual approval rules still apply.
- **Unchanged** means the agent found no new lesson. Catervas adds nothing to project memory.

The agent can record the review before a merge. If a merge, a person or a job ends the task first, the review stays pending in the thread. The agent can check pending reviews through `read_requests` and record one through `review_request`. A review alone never adds text to shared memory.

## Opening the Context center

1. Open the workspace.
2. Press **Settings** in the sidebar.
3. Choose **Context**.

The address of the Context center is the workspace's address with `/context` at the end.

## The numbers at the top

The project description, the code map indexes and the memory load on every call to the model. A long text that always loads costs money and can make the answers worse. For this reason, these files together have a limit of 12,000 characters.

The top of the Context center shows four numbers:

- **Loads on every call**: the characters of these three kinds of file together, against the limit of 12,000.
- **Code map indexes**: the characters of the indexes of all repositories together, against their limit of 4,000.
- **Waiting proposals**: the number of changes that agents proposed and that wait for your answer.
- **Repeated faults**: the number of times that a fault came back in a later conversation of this workspace. This number goes down when the context helps agents avoid a fault.

## Finding a file in a long list

The list on the left scrolls by itself, so the file that you open stays in view. A long list of guides, or of the notes of one repository, shows its first 8 rows. Press the button at its end, such as **Show 20 more**, to see the next rows, and **Show fewer** to fold it again. When the list holds many files, type part of a name in **Find a file by its name** at its top. The list then shows every file whose name holds those letters.

On a phone, the list and the open file take turns. Press **All files** above a file to go back to the list.

## Reading a file

Choose a file or a guide in the list. It opens as formatted text, with its headings, lists, tables and code. The line under its name shows its version, who saved it and when. For a file, this line also shows its size against its limit.

A note of the code map shows its lessons first. The part that Catervas writes from the code, **Structure**, comes after them.

## Changing a file

1. Choose the file in the list on the left.
2. Press **Edit** at the top of the file. The file then shows its Markdown, which is the text that agents read.
3. Change the text. For the memory and for the notes of the code map, change, add or remove items, and choose the kind of each item.
4. Press **Save**.

To see your change formatted before you save it, press **Read**. Your text stays, and **Save** stays at the bottom.

Each save makes a new version of the file. An agent in an open conversation gets the change with your next message.

The editor shows the size of the file against its limit while you type. A number in red is over the limit. Catervas refuses a save over the file's limit, or over the limit of the text that loads on every call. The reason then shows under the editor, and your text stays in the editor, so you can make it shorter and save again.

If someone else saved the file while you edited it, Catervas refuses your save. Your text stays in the editor. Copy what you need, then press **Open the new version**.

Press **Undo changes** to go back to the saved text.

If you open another file or a guide before you save, Catervas keeps your text. When you come back to the file, your text is still in the editor. Catervas does not keep it after you reload the dashboard, or if someone saves the file in the meantime.

Each item of the memory shows its full text, its kind, the day it was written, where it came from and its evidence.

When the project description is empty, the page says what to write in it. Press **Start from an outline** to fill the editor with one heading for each subject. Then write under each heading and press **Save**.

### Before you finish

Give the project description a section with the heading `## Before you finish`. Write there what an agent must do at the end of each change: each check with its exact command, and each file to update, such as the changelog or the docs. Catervas puts this section last in what agents read. When there is no such section, Catervas tells the agent to run the checks that the project description names.

## The base branch and the workflows

Each workflow tells the agent which branch new work starts from. Catervas reads this branch from the project description:

- For one branch in the whole project, write a line such as ``Base branch: `development` ``.
- When repositories use different branches, write one line for each repository, such as ``- `catervas/shop`, base branch `development` ``.

When the project description names no branch, the workflow tells the agent to look for it in the repository's own rules.

The three workflows start with a text from Catervas. When an update of Catervas brings a better text, a workflow that you never changed gets it. A workflow that you changed stays as you wrote it.

## Earlier versions

The **History** under the editor lists each version of the file, the newest first. Each line says who saved the version and when. A version that came from an approved proposal says "from a proposal". Press a version to read its text, formatted, under its line.

## Proposals from agents

In a thread with a request that changes code, an agent can propose one change to the context when it learns something. A proposal adds, changes or removes one item of the memory or of a code map note, or one section of the project description. Two jobs of Catervas also propose changes: one that keeps the files small, and one that looks each week for faults that repeat.

Press **Waiting proposals** in the list to see them. Each proposal shows:

- what it changes and in which file,
- why the agent proposes it,
- the evidence, such as a test, a pull request or a run,
- the text now and the text after the change, both formatted.

An agent names the place as it knows it, such as a folder of the code. Catervas finds the file that takes the lesson, for example the note of that area, and tells the agent where the lesson went.

For each proposal, do one of these:

- Press **Approve** to apply the change. The file gets a new version.
- Press **Change, then approve** to change the text first. Then press **Approve**.
- Press **Refuse** to leave the file as it is.

In a conversation that you start with a plain message, an agent proposes a change only when you ask it to remember something. For example, write "Remember this", "Keep this lesson for later agents" or "Save what we learned". Questions, research and other short requests never change the context.

### When a file is full

The memory holds 6,000 characters, and a code map note holds 6,000. When a new lesson finds no room, Catervas keeps it as a waiting proposal and starts a clean-up of the file. Once there is room, Catervas adds the lesson by itself if **Accept lessons by themselves** is on. If it is off, you can approve the lesson then. If a clean-up fails, for example because your plan reached its limit, Catervas tries it again after six hours.

Catervas refuses a new lesson that says nearly the same as one that is there, and tells the agent which one to change.

### Accept lessons by themselves

When this setting is on, Catervas approves a proposal that has evidence, and you do not need to answer it. These proposals still wait for you:

- a rule from a person,
- a change to the project description,
- a proposal that removes more than one fifth of a file.

The setting is off at first. Only a person who can change the workspace's settings can switch it.

## The code map

The code map shows the agents where the code of each connected repository is. Catervas builds the index and the "Structure" part of each note from the code, with no model. Agents add the "Notes" part, such as traps and the reasons for a design, through proposals.

To build the code map, press **Build the code map** under the repository's name. If the map exists, the button says **Build again**. The workspace needs a GitHub account and a chosen repository first. See [GitHub](/guide/github). If Catervas cannot build the map, the reason shows under the button.

Each note names the main files of its area with the names in their code, and then the other files by their names. An agent finds a file there before it searches.

When a repository moves to a new owner and you connect it under its new name, its code map and its lessons move with it.

After a merge to the base branch, Catervas checks the code map. A note whose folder changed is marked **Old**. An agent proposes new items for an old note the next time its work touches that area. Each build makes every note current again.

## What agents see

Press **What agents see** to learn what each agent of the workspace receives from the Context center.

Every agent receives the project description, the memory and the text of the guides that the work needs, in the note on the first message of each conversation. From the code map, the note names up to eight code files that fit your request, each with a test and files that use it. The list is a start for the agent's own search. Under it are the lessons that agents added to the code map notes. Those that fit your request have their whole text, and the others show their start. The note also names each workflow that you changed. A run of a job or a loop receives only the project description, the memory and the start of a few lessons that fit its step. The code map notes and the workflows are Markdown files in the folder `~/.catervas/context` of the agent's home folder, and the note says where they are. Catervas writes nothing in the agent program's own folders, settings or skills: the agent reads these files only when it needs them.

This part also shows the size of the project description and of the memory, in characters.
