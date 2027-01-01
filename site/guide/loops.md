---
title: "Loops: repeat a task until it is done"
description: How to make an agent repeat one piece of work in rounds, when a loop stops to ask you, and which limits hold it.
---

# Loops

A loop is one piece of work that an agent does again and again. After each time, the agent checks whether to go on. A good example is "fix one failing test, as long as a test still fails". Each time through is called a round.

A loop sits between the two other ways an agent works by itself. A job wakes up on a schedule, such as every weekday at 09:00, and goes through its steps once. A [goal](/guide/workspaces#give-the-workspace-s-agent-a-goal) keeps the workspace's agent at work until the agent reports that the goal is reached. A loop starts when you press **Start** and runs one round after another with no schedule. It ends by itself when the answer to its question is no.

## The Loops tab

Open an agent and press **Loops**, beside **Skills** at the top of its page. When the bar has less room, some or all tabs show only their symbols. The agent's loops come first:

- **Running now** or **Waiting for you** is at the top. It holds the loop that runs, or the loop that needs your answer.
- **Other loops** holds the rest. The loop that you used last is first. The list shows six loops, and **Show all** shows the rest.
- **New loop** and the templates come after the loops. The **New loop** button at the top takes you there.

Each row shows these items:

- the loop's name, which opens the loop
- how it stands: **Stopped**, **Running**, **Waiting for the agent**, **Waiting for you**, **Finished** or **Failed**
- which round it is on, how long it worked and when it will ask you
- what the agent did in the last round
- the list of its rounds, when each round has its own conversation

A blue bar under a running loop shows how near the loop is to its limit. The bar does not show how much work is left, because nobody knows that before the loop ends.

The **⋯** button on a row holds the actions that you use less often: **Change**, **Make a copy**, **Save as template**, **Stop now** and **Delete**. **Make a copy** opens a new loop with the same words, which you change and save.

## Making a loop

If the agent has no loops yet, the tab opens on a box where you can describe one. You can start in three ways, all on that one screen.

**From a template.** A template is a ready-made loop that you read and change before you save it. Catervas comes with seven:

| Template | What it does |
| --- | --- |
| Investigate bug reports | Finds the cause of each new bug report on GitHub without changing code. Writes the cause on the issue, for whoever fixes it. |
| Write release notes | Writes a short note for customers about each merged pull request, on a page of release notes. |
| Make the tests pass | Fixes one failing test each round until every test passes. |
| Work through GitHub issues | Fixes the open issues with one label, one pull request each. |
| Review open pull requests | Reviews each open pull request that it did not review yet, and merges nothing. |
| Map the project | Reads the project one folder at a time. Writes on the knowledge page Where things are what each folder holds, so that later conversations know where to look. |
| Tidy the knowledge base | Reads the knowledge pages one at a time, merges lines that repeat, settles lines that disagree, and splits pages that grew too long. |

Some templates ask a question or two first, such as which GitHub label marks a bug report. The template then puts your answer in each place where it belongs. Each template says what it needs to be of use, such as a GitHub account for the agent. After the questions, you see the whole loop. You can change anything before you press **Save the loop**, or **Save and start** to run it at once.

**By drawing.** Press **Write it yourself**, under the box. The loop shows as its two steps side by side: **Do the work**, then **Go on?**. An arrow goes back to the work when the answer is yes. An arrow goes to **Finished** when the answer is no. Press a box to write its words:

- **Do the work** says what the agent does in one round, such as "Run the tests and fix one test that fails."
- **Go on?** is the yes-or-no question that the agent answers after each round, such as "Does a test still fail?" Yes starts the next round. No finishes the loop.

**In words.** Write what you want in the box at the top of the tab, such as "fix the failing tests one at a time, until they all pass". Then press Enter or **Ask … to write it**. The agent writes the name, the work and the question in a new thread with the name "New loop:" and your words. **Open the conversation** takes you there. Then the loop appears on the tab. If the agent finishes without a saved loop, the box says so, also when the agent itself says that it saved one. The box still says so when you leave the tab and come back, until you press **Dismiss**.

Read the loop, and press its name to correct anything before you start it. You can also ask the agent for a loop in any chat. An agent that ran before the update of Catervas learns to write loops after a restart.

A saved loop is stopped. Nothing runs until you press **Start** or **Save and start**.

If you leave a loop before you save it, Catervas keeps your words in this browser. Open the loop again to continue, or press **Discard them**. **Cancel** closes the loop and forgets the changes. If somebody else changed the same loop meanwhile, Catervas does not save over that change. It says so, and **Show the newest version** shows the loop as it is now.

## Your own templates

You can keep a loop that works well as a template of its workspace. To do this, follow these steps:

1. Press **⋯** on the loop's row, then **Save as template**.
2. Give the template a name and a line that says what it is for.
3. Pick a symbol from the row of symbols under them.

Every agent of the same workspace then finds the template on the **Loops** tab, above the seven that come with Catervas. Agents in no workspace share their templates with each other. Nothing crosses from one workspace to another.

A template keeps the loop's work, its question, its limits and how hard it thinks. It does not keep whether the loop ran or stopped, its rounds, its conversations or its choice of conversations. A loop made from a template gets a new conversation for each round, and you can change that before you save it. The pencil on a template's row changes its name, description or symbol. To change what the template fills in, change a loop and save it as a new template. The bin removes the template, and loops that you made from it stay as they are.

## While a loop runs

Each round of a new loop happens in a new conversation of the same agent, named after the loop and the round, such as "Make the tests pass, round 3". The conversations of a loop are [threads](/guide/threads#jobs-and-loops) too. Press the number of rounds on the loop's row, such as **12 rounds**, to see what the agent did in each one. Press a round to open its conversation. The speech bubble on the row opens the conversation of the current round, or of the last round.

In the list of conversations, the rounds of one loop take one row. **Earlier rounds** under that row shows the others. When a round ends, its thread is settled, so finished rounds do not appear in **Waiting on you**.

## One conversation for each round, or one for all

A loop has a choice under **Conversations** when you make or change it:

- **A new conversation for each round** is the choice for a new loop. Each round starts clean, without the words of earlier rounds. As a result, a long loop stays quick and costs less with the model's maker. The agent learns what earlier rounds did from the pages, GitHub and git, so a round must write there what a later round needs.
- **One conversation for all rounds** keeps every round in one conversation, named "Loop ·" and the loop's name. The agent reads what earlier rounds did. A long loop fills this conversation, and the agent then keeps only a summary of the earlier rounds.

A loop that you made before this choice existed keeps one conversation for all rounds. You can change the choice when the loop is stopped. The change applies from the next start. Either way, the same agent does each round, with the same files, settings and effort. The limits count all rounds together, and a round that the agent cannot do is tried again in the conversation of that round.

**Stop after this round** ends the loop when the current round is finished, so no work is left half done. If you pressed it by mistake, press **Keep going** before the round ends. **Stop now**, behind **⋯**, ends the loop at once and cuts the round short.

**Delete**, behind **⋯**, removes the loop from the Loops tab for good, after you confirm it. A loop that is going is stopped first. The conversations of its rounds stay in the agent's chat.

If the agent cannot do a round, the loop does not try again by itself. It waits for you at the top of the **Loops** tab and in **Waiting on you**, with what went wrong. Then you choose **Try again** or **Stop**.

An agent runs one loop at a time, and does one thing of this kind at a time. While a loop runs, a job of the same agent that wakes up waits until the loop ends, and then runs. A loop that waits for your answer still holds its agent. So answer the loop or stop it when you want the agent's jobs to go ahead.

A loop starts at once, even while the agent answers you in another conversation. The loop works in a new conversation of its own, beside the other open conversations, and lets them finish. Both work on the same project files. Remember this when you ask the agent to change the same files at the same time. A job that wakes up still waits until the agent is free.

## When a loop stops to ask you

So that a loop never runs for ever, it stops after **20 rounds or 2 hours of work**, whichever comes first. Then it asks you at the top of the **Loops** tab and in **Waiting on you** whether to go on. **Go on** lets it run for as many rounds and hours again. **Stop** ends it.

Time that the loop waits for your answer does not count as work. When the time ends in the middle of a round, the loop pauses that round's work. The loop continues the round if you say go on.

You can change both numbers for every loop in **Settings**, under **Loops**. For one loop, change them under **When it stops to ask you** when you change the loop. A loop set to **As in Settings** follows Settings from its next start.

## When a step waits for your yes

At first a loop does not wait for your yes to a step, also when the agent's mode asks in a chat. A line at the top of the **Loops** tab says so before you press **Start**. **Change when it asks** opens **Settings**, [**Questions**](/guide/settings#questions). There you can choose that a loop stops only before a dangerous step, or each time the agent's mode asks. The loop then waits until you answer, also at night.

While a round waits, the loop shows **Waiting for you** with the step and its answer buttons. The step also waits in **Waiting on you**. The agent reads and changes the documents of the workspace in a loop without a question. [Approvals in a job or a loop](/guide/chat-and-approvals#approvals-in-a-job-or-a-loop) lists what it can do alone.

## How hard it thinks

A loop's rounds think as hard as the agent is set to, unless you choose another level under **How hard it thinks**. A job is different, because its runs are at low effort unless you choose otherwise. The reason is that a loop usually does real work round after round, such as one fix after another. A higher level takes longer and costs more with the model's maker.
