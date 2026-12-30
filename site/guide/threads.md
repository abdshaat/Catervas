---
description: How each conversation with an agent is a thread, how Catervas knows that a thread is settled, and where Waiting on you and Settled show the threads.
---

# Threads

Each conversation with an agent is a **thread**. You ask for what you want in plain words, and the agent keeps a short list of your requests. Catervas then follows each thread until every request in it is finished. So you do not need to remember what you asked for, or check each conversation.

## Starting a thread

Press **New thread** in the sidebar (a pen on a square), then write to the agent. You can ask for anything: a question, a page, a bug fix or a whole new feature. You can also start a thread from the message box on the workspace's **Home**. A double click on **New thread** starts only one thread.

A thread gets its name from your first words. The agent's program can then give it a shorter name.

If you write nothing in a new thread and go to another place, the thread leaves the lists. It stays in the lists when the message box holds words that you did not send.

You can ask for several things in one thread. You can also add a new request to an old thread at any time, also to a thread that is settled.

## Requests

When you ask for something, the agent adds a **request** to the thread's list, such as "Fix the login page" or "Write a plan for the new screen". When the work is finished, the agent marks the request as finished and writes a short result, with links to what it made.

The list shows at the top of the **Progress** panel beside the chat, under **Requests**. Each request has a mark:

| Mark | What it means |
| --- | --- |
| ○ | Open. The agent works on it, or did not finish it yet. |
| ◐ | Waiting for merge. The agent finished the work, and its pull request is not merged yet. Words such as "PR 12 open" name the pull request. The words "PR 12 not visible to Catervas" mean that Catervas cannot learn of its merge. |
| ✓ | Settled. The request is finished. |
| ✕ | Closed by you, or closed by the agent. Nobody wants it any more. |

If a result is wrong or not finished, tell the agent in the same thread. The agent then opens the request again.

## Settled and unsettled threads

A thread is **settled** when all of these are true:

- Every request in it is finished or closed.
- Every message that you wrote has an answer.
- No question or approval waits for you.
- Nothing runs in the thread.

A thread that is not settled is **unsettled**. Catervas decides this by itself, each time something changes in the thread. You can also settle a thread by hand from **Waiting on you**, as the section "Settling a thread by hand" tells.

## Pull requests in the sidebar

A pull request icon beside a conversation shows its pull request number. Select the number to open GitHub. If the conversation has several pull requests, select the count to see each repository, number and state. A conversation without a known pull request has no icon.

The icon is the same symbol that GitHub uses, and its colour shows the state of the pull request:

| Icon | What it means |
| --- | --- |
| Grey | The pull request is a draft. It is not ready for review yet. |
| Green | The pull request is open and waits for review. |
| Purple | Somebody merged the pull request. |
| Red | Somebody closed the pull request without a merge. |
| Grey, with the words "not visible to Catervas" | Catervas cannot read the pull request on GitHub. It is possibly merged or closed already. |

If the conversation has several pull requests, the icon beside the count shows one state. It shows green if one pull request is open. Otherwise, it shows grey for a draft, then red for a closed one. It shows purple only when every pull request is merged.

Catervas shows every pull request that the thread opened, in every repository. It finds them in two ways:

- It reads the commands that the agent runs, such as `gh pr create`, and the addresses that they print.
- Every two minutes, it looks in the repositories you chose for pull requests on the thread's branches. A thread's branch is `catervas/` and the thread's id, also with an ending, such as `-docs`.

If a pull request is on another branch and no command of the agent opened it, the agent must link it.

If the agent forgot to record a request, Catervas can recover it from the pull requests that the thread opened. A later message still needs an answer.

## Requests that change code

Some requests change the code of a project, such as a new feature or a bug fix. Such a request is finished only when its pull request is merged. A pull request is a proposed change to the code on GitHub. The change becomes part of the project only when someone accepts it, which is called a merge. The merge can go into any branch.

Each thread has its own branch on GitHub, named `catervas/` and then the thread's id. Every two minutes, Catervas asks GitHub about the thread's pull requests. It finds a new pull request by itself and links it to the request, also when the agent made it with the `gh` command. Catervas waits for all open pull requests to merge. It then settles the request and includes the links in the result.

If several requests that change code are open at the same time, Catervas does not guess which one a new pull request belongs to. It shows the pull request under **More pull requests of this thread**, and the agent links it to the correct request. There is one exception. If only the newest of these requests has no pull request yet, Catervas links the new one to it.

An agent can open more pull requests after the merge of the first one settled the request. It can also open a pull request without a recorded request. The panel beside the chat lists such pull requests under **More pull requests of this thread**, or **Pull requests of this thread**. The thread then waits on **Waiting on you**, in **Waiting for merge**, until each of them is merged or closed. A new message of yours does not change this.

If someone closes the pull request without a merge, the request is open again. The thread then shows **Needs you**, because only you can say what happens next. For example, you can ask the agent for a new pull request, or close the request.

### When Catervas cannot see a pull request

Catervas can read a pull request only when GitHub shows it to the GitHub account of the workspace or of the agent. These are the usual reasons why it cannot:

- The repository is not one of the repositories that you chose for the workspace.
- The workspace has no GitHub account.
- The account has no access to the repository.

Catervas then does not know if the pull request is merged. So the thread does not wait for the merge, and it settles without a press from you. The request still shows "not visible to Catervas" beside the pull request.

To let Catervas follow the pull request, choose its repository for the workspace. The thread then waits for the merge again, and Catervas learns of the merge by itself.

You can also keep such a thread open until you settle it. Switch that on under **Settings**, [**Questions**](/guide/settings#questions). The thread then goes to **Not settled yet**, with words such as "Catervas cannot see PR 12. Settle the thread when it is merged or closed." When you press **Settle**, the result says that Catervas could not see the merge.

When GitHub does not answer for a short time, nothing changes. Catervas keeps what it knew last and asks again.

## When the agent stops too early

Sometimes an agent ends its reply while a request is still open, and nothing waits for you. Catervas then sends the agent the message "Continue", with the list of the open requests. The agent then goes on with the work.

Catervas sends "Continue" at most three times in a row while nothing moves forward. If the agent still makes no progress, Catervas stops. The thread then shows **Idle**, with the reason, such as "The agent stopped three times without progress." Open the thread and tell the agent what to do next.

## Waiting on you

**Waiting on you**, in the sidebar, lists every unsettled thread of the workspace. A thread where nobody wrote anything yet is not listed. The threads are in four groups, in this order:

- **Needs you**: the agent waits for your answer, your approval or your decision. This group also holds a thread whose pull request was closed without a merge, a thread that a restart stopped, and a thread whose last reply ended with a problem that you did not look at yet.
- **Working**: the agent works on the thread now.
- **Waiting for merge**: the work is done, and it waits for the merge of its pull request.
- **Not settled yet**: nothing happens in the thread. For example, the agent finished and recorded no request, or a request is still open. The thread that waited longest is at the top.

### What the pink number counts

The pink number beside **Waiting on you** counts only what needs you:

- each question and each approval that waits
- each thread that a restart stopped
- each thread whose pull request was closed without a merge
- each thread with a failed reply that you did not open yet
- each notice from Catervas

The card on **Home**, the workspace switcher, the title of the browser tab and the first line of **Waiting on you** count in the same way. Finished threads and threads that wait for a merge are not in the number. The first line of **Waiting on you** names the threads that wait for a merge after the number. After you open a thread with a failed reply, it moves to **Not settled yet**. Your browser keeps what you opened, so another browser can still count that thread.

Each thread shows as a card with its title, the agent's name and the time of the last change. Under them are the requests with their marks. When Catervas knows more, a short sentence follows, such as "PR 344 was closed without a merge." Press the title to open the thread. Except in **Not settled yet**, the thread with the newest change is at the top of its group.

When the agent asks you a question, the question shows on the thread's card, with its answer buttons. You answer it there, and you do not need to open the thread. The same question also shows in the chat, and an answer in either place closes it in both. If Catervas cannot tell which thread a question came from, the question gets a new thread of its own. An approval shows on the card of its thread in the same way, one time only. [Chat, approvals and previews](/guide/chat-and-approvals#questions-and-decisions-for-you) tells how to answer each kind.

## Work that a restart stopped

`scripts/stop.sh` and **Quit Catervas** in the desktop app also stop the agents. If an agent works at that moment, or waits for your approval, its work breaks off. After the next start, the thread is in **Needs you** with the words "Stopped by a restart." It also shows on **Home**.

Press **Go on** to let the agent continue in the same thread. Catervas starts the agent first if it is stopped. The agent checks what is already done, and asks again for an approval if it still needs one. You can also write in the thread, or press **Settle** if you no longer want the work.

These words do not show on a thread that you stopped yourself. They also do not show where Catervas continues the work by itself, such as in a run of a job.

## Closing a request

If you no longer want something that you asked for, press **Close** beside the open request. One press closes it. If you want a question first, switch it on under **Settings**, [**Questions**](/guide/settings#questions). Work that runs at that moment goes on, so press **Stop** in the chat if you also want to stop it. The button is on the thread's card on **Waiting on you**, and under **Requests** in the panel beside the chat. You can also tell the agent that you no longer want it, and the agent closes it for you. The agent must not close a request by its own choice. If the agent closed it, the request shows "Closed by the agent", so that you see it. An open pull request of such a request still waits on **Waiting on you**, until it is merged or closed on GitHub. A closed request no longer keeps its thread unsettled.

## Settling a thread by hand

Sometimes a thread stays on **Waiting on you** when you no longer need it. For example, the work is done somewhere else, or the thread has no request at all. Press **Settle** at the top of the thread's card on **Waiting on you**. The same button is under **Requests** in the panel beside the chat. The thread then moves to **Settled**.

When you settle a thread, each open request in it gets the result "Settled by the person". A request that waits for the merge of its pull request also settles at once, and Catervas stops waiting for that merge. The links to its pull requests stay. Catervas does not send the agent "Continue" in a settled thread.

The thread stays settled until you write in it again. A new message makes it an ordinary unsettled thread, and the agent answers as usual. If the message asks for nothing new, such as "thanks", the agent notes that, and the thread settles again. A command such as `/compact` or `/model` does not change whether the thread is settled.

**Settle all**, beside the heading **Not settled yet**, settles every thread of that group at once. Catervas asks you first. It never settles a thread that needs you, that works or that waits for a merge.

**Settle** is not on a thread in **Working**, because the agent works in it now. If a question or an approval waits for you in the thread, answer it first. Catervas refuses to settle the thread until then.

## Settled: what is finished

**Settled**, under **Waiting on you** in the sidebar, lists the settled threads of the workspace. It shows what the agents finished, day by day. The threads are in groups by the day they settled: **Today**, **Yesterday**, and then the date. The newest is at the top.

Each card shows one request at a time. If the thread has several requests, press **Show more** to see the next request in that card. Press **Previous** to return to the prior request. If the text exceeds the space in the card, scroll inside the card.

Under each request, **Settled** shows the first line of its result, with its links, such as the merged pull request. A closed request shows "Closed by you" or "Closed by the agent". Press a thread's title to open it and continue.

## Helper agents in a thread

An agent can give part of the work to a helper agent, called a subagent. A subagent works inside the same thread, as a small thread of its own. You follow it under **Subagents** in the panel beside the chat. [Subagents](/guide/chat-and-approvals#subagents) tells more.

## Work that one agent gives another

A workspace can hold several agents, each set up for its own kind of work. An agent can give a piece of work to another agent of the workspace. Catervas then opens a new thread in that agent, named "From" and the first agent's name, with the work as its request. When the new thread is settled, Catervas gives its result back to the first thread, and the first agent goes on.

The two threads name each other. In the first thread, a line says which agent got the work, how it stands and what came of it. Click the line to open the other thread. The first message of the new thread stands under "Work from" and the first agent's name, with a button that opens the thread that it came from.

Both threads show on Waiting on you while they are not settled, so you see the whole chain. A thread that came from another agent cannot pass the work on again, and at most five such threads can be open in a workspace at the same time.

## Jobs and loops

The conversation of each run of a [job](/guide/workspaces#schedule) or a [loop](/guide/loops) is a thread too. Its name holds the job, the date and the time of the run, such as "Open pull requests · 29 Dec, 14:05". Catervas gives it one request, named after the job or the loop. The request settles when the run ends as done. If you stop the run, the request is closed. If the run fails, the request stays open, so that the thread shows on **Waiting on you**.

## The board before threads

Before threads, Catervas had a board of cards in columns. The board, its cards and its epics left Catervas, and threads replaced them.

At the first start after the update, Catervas keeps each workspace's board on a page named **Board archive**. The page holds every column, card and comment. The cards that were not finished come first, as a checklist, so that you can ask an agent for each one in a new thread.

Catervas also switched off each job that woke up when a card landed in a column, or that checked the health of an application. Such a job keeps its other steps and has a note that says why. To use it again, open it under **Schedule**, give it a new way to wake up, and switch it on.

The conversations from before the update count as settled. So they do not fill **Waiting on you**. If you write in such a conversation, it becomes an ordinary thread again.
