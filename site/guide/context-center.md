# Context center

The Context center holds what Cato knows about the project of a workspace. Cato reads these files in each conversation of the workspace, so you do not tell it the same things again. Each workspace has its own context, and nothing in it reaches another workspace.

The context has four kinds of file:

- **Project description**: the facts that the code does not show. Examples are what the product does, who uses it, its repositories, its base branch and the command that checks each repository.
- **Memory**: a list of items. Each item is a lasting rule from a person, or a lesson that Cato learned, such as a trap to avoid.
- **Workflows**: the steps that Cato follows to fix a bug, to build a feature and to build a new application.
- **Code map**: for each connected GitHub repository, an index of its areas and one note for each area.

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
- **Waiting proposals**: the number of changes that Cato proposed and that wait for your answer.
- **Repeated faults**: the number of times that a fault came back in a later conversation of this workspace. This number goes down when the context helps Cato avoid a fault.

## Changing a file

1. Choose the file in the list on the left.
2. Change the text. For the memory and for the notes of the code map, change, add or remove items, and choose the kind of each item.
3. Press **Save**.

Each save makes a new version of the file. Cato reads the new version at its next step, also in a conversation that runs now.

The editor shows the size of the file against its limit while you type. A number in red is over the limit. Catervas refuses a save over the file's limit, or over the limit of the text that loads on every call. The reason then shows under the editor, and your text stays in the editor, so you can make it shorter and save again.

If someone else saved the file while you edited it, Catervas refuses your save. Your text stays in the editor. Copy what you need, then press **Open the new version**.

Press **Undo changes** to go back to the saved text.

## Earlier versions

The **History** under the editor lists each version of the file, the newest first. Each line says who saved the version and when. A version that came from an approved proposal says "from a proposal". Press a version to read its text.

## Proposals from Cato

At the end of the work on a card, Cato can propose one change to the context. A proposal adds, changes or removes one item of the memory or of a code map note, or one section of the project description. Two jobs of Catervas also propose changes: one that keeps the files small, and one that looks each week for faults that repeat.

Press **Waiting proposals** in the list to see them. Each proposal shows:

- what it changes and in which file,
- why Cato proposes it,
- the evidence, such as a test, a pull request or a run,
- the text now and the text after the change.

For each proposal, do one of these:

- Press **Approve** to apply the change. The file gets a new version.
- Press **Change, then approve** to change the text first. Then press **Approve**.
- Press **Refuse** to leave the file as it is.

In a conversation that you start with a plain message, Cato proposes a change only when you ask it to remember something. Questions, research and other short requests never change the context.

### Accept lessons by themselves

When this setting is on, Catervas approves a proposal that has evidence, and you do not need to answer it. These proposals still wait for you:

- a rule from a person,
- a change to the project description,
- a proposal that removes more than one fifth of a file.

The setting is off at first. Only a person who can change the workspace's settings can switch it.

## The code map

The code map shows Cato where the code of each connected repository is. Catervas builds the index and the "Structure" part of each note from the code, with no model. Cato adds the "Notes" part, such as traps and the reasons for a design, through proposals.

To build the code map, press **Build the code map** under the repository's name. If the map exists, the button says **Build again**. The workspace needs a GitHub account and a chosen repository first. See [GitHub](/guide/github). If Catervas cannot build the map, the reason shows under the button.

After a merge to the base branch, Catervas checks the code map. A note whose folder changed is marked **Old**. Cato proposes new items for an old note the next time its work touches that area. Each build makes every note current again.

## Fixed steps around Cato's work on a card

Catervas runs these steps around Cato's work on a card. Cato cannot skip them, because Catervas runs them itself, on the computer where Cato works.

Cato does the code work of a card on the branch `card/` followed by the card's id, such as `card/kcard_1a2b3c4d5e`. The card's first message names this branch.

When you give a card to Cato, Catervas makes the card's acceptance checks from its description: one for each checklist line, or else one for each sentence that starts with "Done when". A card with the label **Bug** gets one more check, in first place: "A test reproduces the bug and fails before the fix".

- **Verify before a pull request.** Write the verify command of each repository in the project description, such as "Verify command: `pnpm lint && pnpm test`". When Cato asks for the card's pull request, Catervas first runs this command on the last commit of the card's branch. If the command fails, Cato gets only the lines that show the failure, at most 4,000 characters, and no pull request opens.
- **The judge.** After verify passes, and before the pull request opens, Catervas's judge compares the change with the card, its acceptance checks and its scope. The judge is a separate conversation of the same agent, with a new context: it gets the card, its checks and the change, and none of the work that led to it. If the change goes beyond the card, the judge refuses it with its reason, and Cato must take that part out. A refusal counts as a failed repair. When the judge accepts, Catervas opens the pull request, with a line from verify and a line from the judge.
- **Checks before Done.** When a card has code, Catervas does not let Cato move the card to Done while one of the card's acceptance checks is open or failed. A card has code when verify ran on it, or when its branch has commits that verify did not check yet. Verify marks a check as passed when the pull request opens, Cato names the check with its evidence, and the judge agrees that the change meets it. You can always move a card yourself.
- **The evaluator.** The judge also says which checks a person must try on a screen, such as a page or a form. After the pull request opens, Catervas's evaluator, another separate conversation of the agent, starts the app, tries each of these checks in the Chromium browser as a person does, and marks each check passed or failed. Its screenshots are on the card, under its files. The evaluator only tests: it does not change the code. A check that it marks failed counts as a failed repair.
- **A pull request that is not forgotten.** When Cato ends a reply with commits on the card's branch and no pull request, Catervas runs verify. If verify passes, Catervas opens the pull request and writes its address on the card.
- **A limit on repairs.** Each commit that fails verify counts as one repair, and so does each refusal of the judge and each check that the evaluator marks failed. A reply to Catervas's message about a failure that does not fix it also counts. After three failed repairs, Catervas stops the work on the card, writes the cause on the card and gives the card to you. Give the card to Cato again when you want the work to go on.

For a task of an epic, the pull request goes into the epic's branch.

The judge and the evaluator are jobs that Catervas makes by itself, `context-judge` and `context-evaluator`, so you see their runs in **Schedule**. They are switched off, because Catervas starts each run itself. Each run uses the agent's model, at low effort. If the judge cannot run or gives no answer, the pull request opens anyway and says so, and no check is marked.

If the project description has no verify command for a repository, Catervas opens the pull request without verify and without the judge, and says so on the pull request. Catervas then does not stop Cato from moving the card to Done, because nothing can mark its checks. A card with no code is not stopped either.

## What Cato sees

Press **What Cato sees** to see the parts of Cato's context in a conversation that runs now, and their size. The size is in tokens, the pieces of words that the model reads. Choose the conversation from the list. When no conversation of Cato runs, this part shows no numbers.
