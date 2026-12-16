# The board

Every workspace has a **board** of its own. A board has columns such as To do, Doing and Done, and each column holds cards. A card is a piece of work. You can give a card to one of the workspace's agents, or keep it for yourself. Agents can add cards and move them as they work. As a result, the board shows at a glance what waits, what is in progress and what is finished.

The board belongs to Catervas itself. It works with nothing else connected.

## Opening the board

Press **Board** under a workspace in the sidebar, or open the workspace and choose the **Board** tab.

## Columns

A new board has three columns: **To do**, **Doing** and **Done**.

- **To add a column**, press **Add column**, type its name and press Enter.
- **To rename, move or delete a column**, open its **⋯** menu. When you delete a column, Catervas moves its cards to the column on its left, so no card is lost. A board always keeps at least one column.

The number beside a column's name is how many cards it holds. This number does not include sub-cards, because they sit inside their card and not in a column.

### Pages of a column

A column shows its **20 newest cards**, in the column's own order. When the column holds more, its foot says which cards you see, such as "1–20 of 143". The arrows beside this text go to older and newer cards. Each column has its own pages. So when you go to older cards in Done, To do stays where it was. The **List** tab has the same arrows under each column.

Catervas reads each page when you ask for it. The rest of the board stays on your computer's disk until you go to its page. As a result, even a board of thousands of cards opens quickly.

## Cards

- **To add a card**, press **Add card** at the foot of a column. To add it at the top, press the **+** at the top of the column. Type what needs doing and press Enter. The box stays open for the next card. Press Escape when you are done.
- **To move a card**, drag it to another column, or up and down in its own column. On a phone, or if you do not want to drag, open the card's **⋯** menu and choose where it goes. From the keyboard, hold Alt and press an arrow key on a card.
- **To find a card**, type in **Find a card** above the board. The search looks at each card's title, description, labels and who it is given to, on every page. Each column then shows the cards that it found, 20 at a time.

A card shows these items:

- its labels, its title and who it is given to
- its due day, and a flag for its priority
- how many of its sub-cards are done (such as "2/6")
- how many comments and files it has

A due day that is past shows in red.

## An opened card

Press a card to open it in a large window over the board. The card itself is on the left, and its comments and history are on the right.

Along the top, a path shows where the card sits, such as "Northwind / Board / Doing". The arrows go to the card above or below in the same column, and the bin deletes the card.

On the left you can change these items:

- its **title**, by a click on it
- its **column**. The arrow beside it moves the card to the next column, and the tick moves it to Done.
- its **dates**: a start day and a due day
- who it is **given to**: nobody, you, or one of the workspace's agents
- its **priority**: Urgent, High, Normal or Low
- its **labels**, short words such as "Bug" or "Website"
- its **description**, in the same editor as pages, so lists, tables and formulas work. **Show more** hides the rest of a long description.
- its **files**. Press **Attach file** to add a PDF, a document, a spreadsheet or a picture, up to 20 MB each.

On the right is the card's **activity**. The activity shows its comments and what changed on it, such as "moved it from To do to Doing". These items are in one timeline, with a heading for each day. Write a comment in the box at the bottom and press **Comment**, or Ctrl and Enter. The button at the top of the window hides the activity, so that the card can use the whole width.

When a card is given to an agent, the card shows the agent's Cato. The colour of the Cato says which agent program the agent runs on. A mark says whether the agent is at work, waits for you or is stopped.

### What the agent does with the card

When you give a card to an agent, Catervas opens a conversation of that agent for the card. The opened card then shows what the agent does in that conversation:

| Shown as | Meaning |
| --- | --- |
| Waiting for your answer | The agent asked you something in the card's conversation. Answer it there or on **Waiting on you**. |
| Working on it | The agent works on the card now, or waits for something that it started, such as a command. |
| Stuck | The last reply did not finish, or the agent's program stopped with a problem. Open the conversation to see why. |
| Finished | The card is in the column called **Done**, **Finished** or **Complete**. |
| Replied, and waits for nothing | The agent answered, and nothing of the card waits on it. |
| Not started | The agent has no conversation for the card yet. |

Under this line, the card lists the agent's steps, when the agent made a list of them, with the steps that are done struck through. The card also names the newest pull request that the work led to, from the agent's comments on the card or from its conversation. Press **Open conversation** to open the card's conversation.

You can also see the state without opening the card. On the board and on the **List** tab, the card shows a short mark in place of the agent's own state:

- **Working** when the agent works on the card now.
- **Waiting for you** when the agent asked you something in the card's conversation.
- **Stuck** when the last reply did not finish.

In the other states, the card shows the agent's own state, as before. A card in the finished column has no mark.

The card shows this to the people who can read that agent's conversations. Catervas Cloud shows it too. In the cloud, a card whose reply ended but still waits for a command that the agent started shows how that reply ended, not **Working**.

To delete a card, use the bin at the top of the opened card, or **Delete card** in its **⋯** menu. Its comments go with it, and so do its sub-cards. Catervas first says how many sub-cards will go.

## Sub-cards

A card can hold smaller cards inside it, called **sub-cards**, for the steps of a larger piece of work. Each sub-card has its own column, person, dates, priority, comments and files, the same as a card.

- **To add a sub-card**, open the card, type a title in **Add a sub-card** and press Enter.
- **To finish a sub-card**, press the circle at the start of its row. The sub-card moves to Done, and the bar above the list shows how many are done. **Show … done** hides the finished sub-cards.
- **To open a sub-card**, press its title. It opens in the same window, and the path at the top names the card that holds it.
- **To put an existing card inside another**, open it and choose the card under **Put inside**. This list shows the cards on the pages that the board shows. To remove a sub-card from its card, open it and press **Make it a card of the board**. Its comments and history stay with it.

A sub-card can hold sub-cards of its own, so cards go three levels deep: a card, its sub-cards and their sub-cards. Open a sub-card and add sub-cards to it in the same way. A card cannot go inside one of its own sub-cards. Catervas keeps every sub-card together with its card, so they always stay in the same workspace. When you delete or move a card, every card under it goes with it.

## Cards that wait for other cards

A card can wait for other cards, when its work needs their result first. For example, a booking page waits for the card that makes the database.

- **To make a card wait**, open it and choose a card under **Waits for**. Choose again to add more.
- **To stop waiting for a card**, press the cross beside its name.

The card shows a tick beside each card it waits for that is done. When every one is in Done, the card says it is ready. On the board, a card that still waits shows **Waiting**.

A card cannot wait for itself, for the card it sits inside, or for its own sub-cards. Cards cannot wait for each other in a circle, such as A waits for B and B waits for A. When you delete a card, the cards that waited for it stop waiting, and their history says so.

## Epics: a whole project on one card

An **epic** is one card that holds a whole project, so that when every card inside it is done, the product works. Ask an agent to build a project from scratch, and it makes the epic for you:

1. Describe what you want in a few sentences.
2. Answer the questions the agent asks on **Waiting on you**.
3. Read the spec page that the agent writes, and change it if you want.
4. Read the epic on the board. It shows a mountain symbol and **Draft**.
5. Start the epic, as the next section says.

Inside the epic are its **parts**, such as "Sign-in" or "Payments", and inside each part are its **tasks**. Each task says how to check that it is done, under **Done when**. Cards wait for the cards whose result they need. The last part, **Check the whole product**, waits for every other part and follows the check at the end of the spec.

### Starting an epic

Nothing happens while the epic is a draft. To start it:

1. Open the epic.
2. Choose the agent that does its work, at the top of the window.
3. Press **Start**.

One agent does all the work of an epic. Catervas gives that agent each task that is ready, which opens a conversation for the task. The agent works on two tasks at most at the same time, and never on two tasks that change the same area, such as the same folder. When a task is done, the next ready task starts.

When an agent finishes a task, it writes a **hand-over note**: what it built, where it is and how to use it. The note shows on the task's card, and the tasks that waited for it read it first. If the work is code, every task goes on the epic's own branch, and the last part checks the whole product there.

To stop the epic for a while, press **Pause**. The tasks that run finish, and no new task starts until you press **Start again**. A question from a task waits for you on **Waiting on you**, and only the tasks that wait for that task stop.

### Approving a spec to build an application

To build an application from the epic's spec, approve the spec instead of a plain start. Your approval tells the agent what it may build and what it may do.

1. Read the spec page of the epic.
2. Open the epic and press **Approve the spec and build it**.
3. Choose the agent, the repository and the branch.
4. Write the test commands that the work must pass, one on each line.
5. If you want a limit on spending, write a budget in dollars.
6. Tick what the agent may do: write to a branch, open a pull request, merge it or deploy to a test target.
7. Press **Approve and build**.

The approval holds the spec as it was when you opened the form. If someone changes the spec after that, Catervas refuses the approval, and you must read the spec again. Catervas also refuses the approval in these cases:

- The workspace has no GitHub sign-in, or the repository is not connected to the workspace.
- No model in the Model center passed its connection test. Press **Test** on a model in the Model center first.
- The epic already has a run that is not finished.
- The agent made the epic without the spec's requirements.
- A requirement has no task that covers it, two tasks wait for each other, or a task waits for a card outside the epic.

For an application, the agent lists the spec's requirements when it makes the epic. Each task names the requirements it builds and what it must refuse, such as "a manager cannot approve their own expense". The refusals show among the task's checks as "Refuses: …". When you approve, each task becomes a step of the run, and Catervas gives the first ready tasks to the agent.

While the run goes on, the agent works through the tasks in order, each in a new conversation, and reads the hand-over notes of the tasks before it. It records the result of each check. These rules apply to the run:

- If an attempt at a task fails, Catervas gives the task to the agent again in a fresh conversation. After the number of repairs you allowed, the run stops as failed, and the agent tells you what failed.
- If you set a budget, the run pauses when the agent's spending since the approval reaches it. This rule works only on your own computer, because Catervas Cloud does not record spending yet.
- **Pause** on the epic pauses the run, and **Start again** continues it without a new approval.
- The plain **Start** button does not start an epic that builds an application from a spec. Use **Approve the spec and build it**.
- If Catervas restarts, the run continues where it was, and Catervas gives no task out twice.

A task finishes only with proof. The agent must record a passed check of each requirement that the task builds, and a passed check of what the task must refuse. The last task, **Check the whole product**, needs proof on one version of the code: a clean install, the unit and integration tests, and for each requirement a user journey and a refusal case. A check that failed on that version stops the run from finishing, also when the unit tests passed. A result from an older version does not count.

At the end, the agent delivers the run with its pull request. Catervas checks the pull request with GitHub first. The last commit of the pull request must be the version of the code that the final check proved. The pull request must go into the approved branch, and no required check may fail or wait. Then Catervas writes one page, "Run report", in the workspace. The page says where the work is, how to launch the application, the proof of each requirement and what is left. The page says "open" or "merged" for the pull request. The page says "deployed" only when the agent recorded a passed deployment of that version.

The epic's card shows the run while it goes on and after it ends:

- A line in words says where the run stands. It says "Delivered" only when the run is delivered.
- A bar shows how many requirements have a passed check.
- The approved scope shows the spec revision, the repository and branch, the tests, what the agent may do and the budget.
- Each task shows its state and its attempt.
- Under **Evidence of each requirement**, each check shows its result, the version of the code and what happened.
- When the run is delivered, **Open the run report** opens the report page.

To end a run for good, press **Stop** on the card, then **Stop the run**. No task is given out after that, and a new run needs a new approval. Any person of the workspace can stop a run. Only an Owner can approve one.

An agent can never approve a spec. A run can never deploy to production.

### Looking after a delivered application

After a run is delivered, you can approve a maintenance policy for the application. The policy says what Catervas may check and change on a test environment. Without a policy, Catervas checks and changes nothing.

1. Open the workspace's **Settings**.
2. Find the section **Maintenance**. It shows only when the workspace has a delivered application.
3. Name the environment, such as "test". A name that means production, such as "prod" or "live", is refused.
4. Choose the release that runs there. Catervas lists only the versions that the run delivered or deployed.
5. Give the health address and how often to check it.
6. List the journeys to test, the fixes and the enhancements that Catervas may make, and any measurable targets.
7. Set the budget, the release rights and when to stop.
8. Press **Approve policy**.

If you leave the journeys, the budget or the release rights out, the policy takes them from the run's approval. Each change that you approve makes a new revision of the policy. Work that Catervas planned under an older revision cannot write anything. Catervas also writes nothing to a release that the policy does not name. A change outside the listed fixes and enhancements stays a proposal for you. The release rights decide what Catervas may do: report only, open a tested pull request, or deploy to the test environment. Only an Owner can approve a policy. An agent never can.

#### Health checks

When you approve a policy, Catervas makes a job named "Health checks:" and the application's name. You find it on the **Schedule**. The job wakes on the policy's schedule and runs one step, **Check health**. Catervas does this step by itself, with no AI model, so it costs nothing and works with no model credit left.

Each check does these things:

- It asks the health address. An answer with a status of 200 to 299 passes.
- It reads which release the application runs. The application names it in a `release`, `revision`, `commit` or `version` field of a JSON answer, or in a header of that name, such as `X-Release`. A release that differs from the policy's release, or from the release of the last verified rollout, is a fault.
- It tries each journey that is a web address on the same site, such as `GET /expenses` or `/login`. Each one must answer with a status of 200 to 299. A journey in plain words, such as "a manager approves an expense", needs an agent, so the check does not try it. The check says how many journeys it left for an agent.

The section **Maintenance** in Settings shows the release that the application runs, the last check that passed, the last check, and the incidents. If scheduled checks did not run, the section says how many and when. This happens when the computer was off or Catervas was not running. Catervas on your own computer cannot check anything while it is stopped, so it records the gap when it starts again.

All the failed checks with the same fault on the same release join one incident. For example, five checks in a row that get a 503 status make one incident with a count of five. A 502 and a 503 count as the same fault. The next check that passes closes the open incidents as recovered.

To stop the checks, press **Stop** in the section **Maintenance**. Catervas then switches the job off, and a check does nothing while it is stopped, even if someone switches the job on again. Press **Resume** to start the checks again. The time while the checks were stopped does not count as a gap. Only an Owner can stop or resume the checks.

You cannot change the steps or the schedule of a health checks job on the Schedule. Change the policy instead, and the job follows it.

#### Repairs

When a check opens a new incident, Catervas makes a card named "Repair" with the application's name and the fault. It gives the card to the agent that built the application, or to the workspace's first agent if that agent is gone. Catervas does this only when the policy lists at least one allowed fix and gives release rights. One fault on one release gets one card, even when the check fails again and again, or passes in between.

The agent then repairs the fault in these steps:

1. It chooses one fix from the policy's allowed fixes. A fix that is not on the list stays a proposal in a comment on the card.
2. It shows the fault in a clean copy of the code, at the release that the policy names. It never works on the running application.
3. It writes a new test that fails at that release, because the test must catch the fault.
4. It fixes the code. At the fixed version, the new test, the approved tests, every journey of the policy and the tests of earlier repairs must pass. Journeys in plain words count too.
5. It opens a pull request with the fix and the new test.

Catervas checks each step itself. It releases nothing in these cases:

- The agent did not show the fault at the release. The agent can end such a repair as "not reproduced".
- The fix is not one of the allowed fixes, the policy changed during the repair, or the policy gives no release rights.
- The pull request holds another version than the one that passed the tests, goes into another branch, deletes a test, or lacks the new test.
- A check of the pull request on GitHub failed or still runs.
- Someone pressed **Stop** in the section **Maintenance**.
- On your own computer, the agent used the policy's budget. Catervas Cloud does not measure this budget yet.

A fix that fails its tests ends one attempt. After the last attempt that the run's approval allows, at most three, the repair ends as failed. A repair that passes ends as a tested pull request and a report page named "Repair report:". Catervas does not merge or deploy the fix, and the incident stays open until a check of the deployed fix passes. See "Rollouts to the test environment" below. Each new test stays in the code, and every later repair of the application must pass it too.

The section **Maintenance** lists the repairs with how each one stands.

#### Improvements

A measurable target says how the application must get better, even when every check passes. For example: "requests to list 50 expenses", from 51 to at most 2. When you approve a policy with targets, Catervas makes a card named "Improve" with the application's name and the target, one card for each target. It gives each card to the agent that built the application, or to the workspace's first agent if that agent is gone. Catervas does this only when the policy lists at least one allowed enhancement and gives release rights.

The agent then improves the application in these steps:

1. It chooses one enhancement from the policy's allowed enhancements. An enhancement that is not on the list stays a proposal in a comment on the card.
2. It runs a fixed workload in a clean copy of the code, at the release that the policy names. It records the measured value and a fingerprint of the results, such as the 50 rows of the list. This is the baseline.
3. It changes the code.
4. It runs the same workload over the same number of rows at the changed version. It records the measured value and the fingerprint again.
5. At the changed version, the approved tests, every journey of the policy and the tests of earlier repairs must pass.
6. It opens a pull request with the change.

If the baseline already reaches the target, the improvement ends as "met", and the agent changes nothing. Catervas checks each step itself. It releases nothing in these cases:

- The changed version returns other results than the release. That is a regression, even when it is faster.
- The measured value misses the target, or is no better than the baseline.
- The workload or the number of rows differs from the baseline, so the two cannot be compared.
- A test or a journey fails at the changed version.
- The enhancement is not one of the allowed enhancements, the policy changed, or the policy gives no release rights.
- The pull request holds another version than the one that was measured, goes into another branch, or deletes a test.
- A check of the pull request on GitHub failed or still runs.
- Someone pressed **Stop** in the section **Maintenance**.
- On your own computer, the agent used the policy's budget. Catervas Cloud does not measure this budget yet.

A failed test, a changed result or a missed target ends one attempt. After the last attempt that the run's approval allows, at most three, the improvement ends as missed. An improvement that passes ends as a tested pull request and a report page named "Improvement report:". The report shows the value before and after. Catervas does not merge or deploy the change. When you approve a new revision of the policy, each unfinished improvement stops, and each target gets a new card.

The section **Maintenance** lists the improvements with how each one stands.

#### Rollouts to the test environment

A delivered repair or improvement is a tested pull request. It reaches the test environment only when the policy's release rights say "Deploy to the test environment". With the release rights "Open a tested pull request", nothing is deployed, and the pull request stays the result. Catervas then never shows the change as live.

With the right to deploy, the agent rolls the change out in these steps:

1. It asks Catervas for the rollout. Catervas checks the policy again, and checks that the pull request is not closed and that no check on GitHub failed.
2. Catervas checks that the change holds the release that runs now, so that a rollout never takes away an earlier change.
3. The agent rolls out the exact version that passed the tests, with the project's own deploy step. Catervas itself runs no deploy step and never touches production.
4. Catervas verifies the rollout itself. The health address must name that exact version as its release, and every journey that is a web address must answer with a status of 200 to 299.

The policy must list at least one journey that is a web address, such as `GET /expenses`, because Catervas needs one to verify a rollout. If the old release still answers, the agent can try again for 15 minutes.

A verified rollout closes the repaired incident and writes a report page named "Deployment report:". From then on, the health checks expect the new release, and maintenance goes on from it with no new approval.

A rollout fails when another release answers, when the health address or a journey fails, or when nobody verified it within 15 minutes. Then Catervas opens an incident and holds the maintenance of the application. Cato then writes nothing more, with one exception: it may roll the release that ran before back out. Catervas allows this rollback only when that release passed a check before, when the policy still gives the right to deploy, and when nobody pressed **Stop**. Catervas verifies the rollback in the same way. A verified rollback closes the incident and ends the hold. If the rollback fails too, the hold stays, and the agent tells you on its card. To end a hold yourself, press **Resume** in the section **Maintenance**.

The section **Maintenance** shows the last verified rollout and lists the rollouts with how each one stands.

When every task of a part is in Done, Catervas moves the part to Done. When every part is in Done, the epic is done too. The card window of an epic has a link to its spec page.

A board holds up to 10,000 cards, sub-cards included.

## Moving cards to another workspace

You can move a card, with all its sub-cards, or a whole board to another workspace. You must be an Owner of both workspaces.

- **To move one card**, open it and press the folder button at the top of the window. Then choose the workspace and press **Move**.
- **To move the whole board**, press **Move board** above the board. Every column and every card goes.

Everything that Catervas keeps about a card goes with it: its sub-cards, comments, labels, dates, priority, history and files. Its id stays the same, so a link to it still finds it.

Catervas matches columns by name. If the other workspace does not have a column, Catervas adds it at the end of that board. A card given to an agent is given to nobody in the other workspace, because the agent stays in its own workspace. A card given to a person who is not in the other workspace is given to nobody too. In both cases a comment on the card says who had it. A sub-card that you move alone becomes an ordinary card there.

Agents cannot move cards between workspaces.

## The List

The **List** tab shows the same cards as rows instead of columns. You add this tab with the **+** at the end of the tabs on the workspace's Home. Each column of the board is a group in the list, with its cards under it and how many it holds. Each row says who the card is given to and what that agent does now. The row also shows the card's labels and its due day. A due day that is past shows in red.

Press a heading, such as **Due** or **Given to**, to put the cards in every group in that order. Press it again to go back to the board's order. Press a row to open the card, as on the board. The list holds no copies. A card that moves on the board moves in the list too. The search box and the "whose cards" choice work the same way.

## What agents can do on the board

The workspace's agent can read the board, add cards and sub-cards, change them, move them to another column and write comments. It can also add a new column to the board, such as Review. It cannot rename, delete or move a column. Ask in your own words. For example, ask "keep track of the bugs we found today on the board" or "move your card to Done when you have finished".

The agent can give a card to itself when it takes up the work on that card. It can also give a card to you or to nobody. Only you give cards to other agents, so an agent never gives a card to another agent. When it thinks that a card belongs with someone else, it says so in its reply, and you decide.

When you give a card to an agent, Catervas tells that agent in a message, with what the card says. If the agent is stopped, Catervas starts it first. The message opens a conversation of its own in the agent, called **Card ·** followed by the card's title. Later news about the card goes to the same conversation, such as a comment that you write on it. The agent's instructions ask it to keep its cards up to date:

- to move a card to Doing when it starts
- to move the card to Done when it finishes
- to write what it did as a comment

## Board settings

Press **Board settings** above the board to choose one thing:

- **Tell an agent when it is given a card.** This setting is on at first. If you want to tell the agent yourself, switch it off.

Only you can delete cards and columns.
