---
description: The settings for the whole of Catervas, such as appearance, notices, questions, accounts, usage, code review, loops, backups and the setup check.
---

# Settings for all of Catervas

**Settings** is at the foot of the sidebar. It opens the workspace's Settings, and the sidebar then lists their parts. Under the heading **Catervas** are the parts for the whole of Catervas, not for one workspace or one agent. Each agent has its own settings in a different place: the **⋯** menu beside its name.

This page describes the parts under **Catervas**. Each part shows only where this Catervas offers it. On a phone, these parts also show as a row at the top of the page. The workspace's own parts are in [Workspaces](/guide/workspaces).

## Appearance

Choose how Catervas looks: **Light**, **Dark**, or **Match my computer**. **Match my computer** follows your computer's own setting through the day. Each choice shows a small picture of the page in that look.

Catervas opens in Light until you choose. Catervas remembers your choice only in the browser where you made it. So another browser can look different. The menu of your own row, at the foot of the sidebar, changes the same setting.

## Start with this computer

The switch **Start with this computer** is on the **Appearance** page, below the looks. It is off until you switch it on. With it on, agents and scheduled jobs run again after a restart of your computer, and you do not need to start Catervas by hand.

- Catervas starts when you sign in to your computer, not before. It opens no browser tab.
- Agents that were at work continue, as after any [restart](/guide/chat-and-approvals#if-your-computer-restarts-or-you-restart-an-agent).
- If you stop Catervas with `scripts/stop.sh`, it stays stopped now. The next restart of your computer starts it again, while the switch is on.
- On Linux, Catervas stops when you sign out of your last session. This includes a server that you reach over the network. To keep it on, run `loginctl enable-linger` once. Catervas then starts with the computer.
- Inside Windows (WSL), Linux starts only when you open it or a program uses it. To start Catervas with Windows, use the [Catervas app](/guide/desktop-app).
- The Catervas app has its own switch, in its menu.

The terminal does the same: `scripts/catervas.sh autostart on`, `off` or `status`.

On Linux, the switch adds the file `~/.config/systemd/user/catervas.service`. On a Mac, it adds `~/Library/LaunchAgents/com.catervas.start.plist`. Switching off removes that file. If you changed the file, Catervas leaves it as it is, and the switch cannot be pressed. If you move the `Catervas` folder, start Catervas once by hand, and the file then names the new place.

The switch cannot be pressed where this cannot work, for example in a container or on a Linux without systemd. A line below the switch says why.

## Notices

Your browser can tell you when work needs you or ends while no Catervas tab is in front. Notices are off until you switch on **Notices in this browser**. Your browser then asks you for permission one time. Three more switches choose the events:

- **An agent asks you something**: a question or an approval.
- **Work fails or stops**: a reply ends in an error or at a usage limit, or the agent's program stops.
- **Work finishes**: the agent ends its reply.

A notice names the workspace and the thread. It never shows a message or a command, because another person can see your screen. The name of a thread can come from your first message. Press a notice to open its thread. Threads that finish at almost the same moment in one workspace give one notice.

Catervas sends notices from an open tab. So keep one Catervas tab open. Work that you stop yourself gives no notice. A browser that slows a tab in the background can bring a notice late.

If your browser blocks notices, the section says so. To allow them, open the site settings beside the address, allow **Notifications**, then load the page again. The Catervas app for Windows and Mac does not show notices yet, so open Catervas in your browser for them. Each browser keeps its own choice.

## Questions

Your agents ask you what their mode tells them to ask. Catervas can ask more, and each such question is one more step for you. So these questions are off at first, except the one before a merge. Switch on the ones that you want.

**Jobs and loops** sets when a run stops and waits for your yes:

- **Never**: the run does each step by itself, also a dangerous one. This is the first choice.
- **Only before a dangerous step**: the run stops only before a step for which Catervas [knows a danger](/guide/chat-and-approvals#warnings-on-a-dangerous-step).
- **Each time the agent's mode asks**: the run stops at the same steps as a chat.

::: warning
With **Never**, a run can delete files or change work on GitHub while you are not there. If your jobs or loops work on something that you cannot replace, choose **Only before a dangerous step**.
:::

A job that starts from a comment on a pull request always asks, because other people write the comments. A step of a job that you marked for your approval waits too.

**Your own work** has a switch for each other question:

| Switch | When it is off | When it is on |
| --- | --- | --- |
| **Ask again each time a dangerous step comes** | You can answer **Yes, and don't ask again** also at a dangerous step | A yes to a dangerous step counts one time |
| **Choose the mode again in each new thread** | A new thread opens in the mode that you chose last | A mode counts only for the thread where you chose it |
| **Ask before a restart in the middle of work** | **Restart** starts the agent again at once | Catervas first names the threads whose work stops |
| **Ask before a request is closed** | **Close** closes the request at once | Catervas asks first |
| **Ask before a merge** | **Merge** merges the pull request at once | Catervas first names the branch and the GitHub account |
| **Keep a thread open for a pull request that Catervas cannot see** | The thread settles by itself | The thread waits until you press **Settle** |

These choices are for the whole of Catervas, on each of your devices.

## Accounts

These Settings hold no AI model. Each agent keeps its keys and plans in its own Model center, in the workspace's **Settings**. See [Giving agents a model](/guide/signing-in).

**Catervas account** is optional. It links this computer to an account at catervas.com, so that you can see your computers in one place. **Sign in** opens a page of catervas.com in a new tab. After you sign in, the section shows your email address, the name of this computer, a link to your **Account page** and **Sign out…**. See [Catervas account](/guide/catervas-account).

**Phones and browsers** shows each device that reaches this computer through your Catervas account. Both ways are on for a computer that is signed in, where your account offers them. You can switch each way off, remove a device, or ask to say yes to each new device. See [Control your agents from your phone](/guide/phone) and [See and stop other devices](/guide/catervas-account#see-and-stop-other-devices).

**GitHub accounts** are the accounts that your agents and workspaces can act as on GitHub. Each one says which workspaces and agents use it. **Connect a GitHub account** adds one account. Catervas shows a short code, and you enter it on GitHub. Then the account appears in the list.

When you connect an account here, Catervas only knows about it. To let an agent use the account, choose it in that agent's Settings, under Access. Or choose it in **Shared access**, in the workspace's **Settings**.

Under **Your own app**, Catervas signs you in to GitHub through catervas.com. In this section, you can use a free app of your own instead. **Set up…** shows the numbered steps to register an app. **Change…** replaces its ID, and **Forget…** removes it. See [Your own GitHub app](/guide/own-apps).

**Forget…** removes an account from Catervas. **Forget…** asks first, and says how many agents and workspaces use the account, because each of them loses the account at once. Catervas also asks GitHub to end that sign-in, and GitHub can send you an email about it. If GitHub does not answer, the sign-in is still forgotten here. To be sure, remove the app in your GitHub settings, under **Applications**. An agent that loses its model account has no saved sign-in until you choose one. An agent or workspace that loses its GitHub account stops acting as it until you connect one.

## Usage

**Usage** shows how many tokens each thread draws, and on what. Choose a period, a workspace and an agent. The numbers count input, cache and output tokens together.

- **Tokens by kind of work** splits the tokens into Coding, Sub-agents, Reasoning, Connectors, Replies, Read and search, and Summaries. The totals are the numbers that the API reports. The split is an estimate, because one request can do several things.
- The bar under the kinds shows how much came from the prompt cache. Each request sends the whole context again, so cache reads are most of the tokens. They cost a fraction of the input price.
- **Threads** lists the thread that draws most first. Press a thread to see its kinds of work, its sub-agents by name and its context now. **Open thread** opens it.
- **Cost at API prices** adds what the agent programs report. It is an estimate, and on a subscription it is not a bill. A model at another address than its maker's, such as one on your computer, adds no cost. Catervas notes it from the day that you first used a version with this part.

Catervas reads the session records that Claude Code keeps on this computer. The first time takes a while, and the page says how far it is. The numbers stay when you delete a thread or its records. The line **Deleted threads and terminal use** holds them, together with the use of Claude Code in an agent's terminal.

Catervas measures Claude Code only. It does not count Codex or Gemini tokens. Their threads show **Not measured yet** and are not in the totals.

## Code review

A rule assigns an agent to pull requests into one branch. For example, a rule for `development` covers a pull request from `feature` into `development`. It leaves a pull request from `development` into `main` alone.

Each repository has its own rules. For example, select `development` for `catervas/website` and `dev/docs` for `catervas/docs`. Each rule can use a different agent. The form keeps the branch and instructions separate for each repository.

Warning: Check what you share and the model costs before you add a rule. Both locations send the repository name, target branch, code, pull request text and selected issue text to your model provider. Drafts, contributions from forks and edits to the title or description can also incur charges.

1. In **Settings**, select **Code review**.
2. Choose the workspace and a connected repository.
3. Enter the exact target branch, such as `development`.
4. Select a workspace agent.
5. Check the model provider and model name.
6. If the project has special review rules, enter them in **Review instructions**.
7. Choose **This computer** or **GitHub Actions**.

The agent uses a separate review profile. It reads code as text and cannot run commands from the pull request. Reviews do not use the agent’s chat history, connected services or personal subscriptions.

### Give the reviewer the purpose of the change

Explain the expected result in the title or description of the pull request. For example, “An order of exactly 40 units qualifies for the discount.” A test for that case also helps. Put rules that apply to every pull request for this branch in **Review instructions**.

If the code relies on an input limit, say which part of the program enforces it. For example, “The order form accepts 1 to 50 units. The price calculator receives only valid orders.” If the calculator must also reject invalid orders, state that requirement.

To include requirements from an issue, write `Fixes #42` in the description or use the GitHub issue link. Catervas reads up to three issues in the same repository. It does not follow links inside an issue. If GitHub denies access, the summary tells you that some issues were unavailable. No additional setup is necessary for a review without issues.

Catervas uses the first 6,000 characters of the description and up to 2,000 characters from each issue description. A change to the title or the part of the description that Catervas reads starts a new review. An edit to an issue alone does not start a review.

You can also ask an agent in a conversation. Name each repository and target branch, the reviewer, the provider and the model. For example, “Assign Willow to review pull requests into `development` in `catervas/website` and `dev/docs` in `catervas/docs`. Use OpenAI and `gpt-5-mini` on this computer.” Unless you gave the agent full access, Catervas asks for approval for each rule.

### This computer

Catervas selects this option first. It uses the first available API key for the selected provider in the agent’s Model center. No GitHub Actions runner is necessary.

1. Add an API key to the agent’s Model center.
2. Check that the GitHub App has **Read and write** for **Checks** and **Pull requests** and **Read** for **Contents**.
3. Select **Add rule**.

Only the app owner can request new permissions. A repository owner can then approve the new permissions for the installation.

Each GitHub account or organization has a separate installation. Approval for one account does not change the others. An agent can check each installation before it adds a rule.

Catervas checks open pull requests each minute. If the computer stops, reviews wait until Catervas restarts. Catervas checks the latest revision of each open pull request. It can miss a pull request that closes while the computer is offline.

### GitHub Actions

GitHub runs reviews even while your computer is offline. GitHub can charge for runner time. The workflow needs its own provider key.

Warning: Keep private information out of the review instructions. Anyone who can read the workflow can read the agent name, model and instructions.

1. Select **Open setup pull request**.
2. In the repository on GitHub, open **Settings**, then **Secrets and variables**, then **Actions**.
3. Add the provider key as a repository secret under the name that Catervas shows.
4. Inspect the workflow in the setup pull request.
5. Merge the setup pull request into the default branch.

The workflow starts on the next pull request event for the target branch. It reads changes through GitHub and never checks out the proposed code. The workflow runs independently of the workspace. A change to the local agent does not change the workflow.

Each workflow contains the review code from the day you added the rule. To use new review code, remove the GitHub Actions rule and merge the removal pull request. Then add the rule again.

### Results and removal

The pull request shows a check for the reviewed commit. A completed review also gives a summary and comments beside the affected lines. The agent checks suspected bugs, security issues and poor practices against the code before it posts a comment. People decide whether to merge.

The reviewer skips minor suggestions and style preferences. It compares the expected result of an example to the result of the changed code. If the reviewer reports no issues but its example shows a failure, Catervas asks for an explanation.

The reviewer checks each claim against the changed line and the stated input limits. It looks for a broken requirement, a loss of earlier behavior or an error that the code itself proves. Catervas checks quotes from the requirements and the original code against the text that the reviewer received.

If the reviewer gives a failing example and the next check rejects the claim, Catervas can request a separate check. The model must give its own example and quote the requirement and the changed code. This check can confirm up to three disputed claims. It cannot add new claims.

A review uses up to three model requests. Extra requests can increase model costs. The review shows at most three distinct issues, with the most serious first. For a deleted line, the summary gives the original line number. The check shows any additional confirmed issues.

After a new commit, Catervas checks the 100 most recent line comments. If the same reviewer already wrote the same comment on that line, Catervas keeps the original comment. The check still reports the issue.

A failed check reports confirmed issues. A successful check means that the reviewer confirmed no issues in the code it saw. The summary tells you which extra sources the reviewer used. It does not run tests.

The reviewer reads the changes and can also use the following sources.

- The first 4,000 characters of `AGENTS.md` at the root of the target branch.
- Code near the edits in up to 12 files, with a total limit of 32,000 characters. Catervas gives source files priority over tests and documentation.
- Excerpts from up to four tests and three unchanged files that the JavaScript or TypeScript code imports. In long files, Catervas looks for names from the change.
- Up to six short functions that the changed code calls, within 6,000 extra characters. Catervas can follow two levels of calls in files it already reads. It can miss a function if several definitions share a name or if the code selects the function at run time.
- Original code near suspected defects in up to four files, from the last common commit of the two branches.

If GitHub omits a patch or the change exceeds 100 files or 150,000 patch characters, the check reports an incomplete review. Split large changes or review the omitted files by hand.

- For an incomplete local review, correct the problem and select **Retry**.
- For a failed workflow, correct the problem and rerun the job on GitHub.
- To stop local reviews, select **Remove** and confirm.
- To stop GitHub Actions reviews, select **Remove** and merge the removal pull request. If the setup pull request is still open, close it instead.

## Loops

This section sets how long a loop can continue before it stops and asks you whether to continue. The loop stops after a number of rounds or a number of hours of work, whichever comes first. The limits start at 20 rounds or 2 hours. Each loop that has no limits of its own uses these limits from its next start. [Loops](/guide/loops) explains what a loop is.

## Backups

**Make a backup now** copies your agents, conversations, keys, sign-ins and skills into Catervas's own folder. You can safely make a backup while agents work. A bar shows how much of the backup is ready, and **Stop** ends it early. The list below shows every backup, newest first, with its date and size.

A backup does not include project folders or the downloads that programs keep for themselves. So push your agents' work before you rely on a backup. [Your data and backups](/guide/data-and-backups) tells more about what a backup holds.

A restore replaces what Catervas holds now. So you restore a backup from a terminal, while Catervas is stopped:

1. Stop every agent.
2. Stop Catervas with the command that the page shows.
3. Press **Copy command** beside the backup that you want.
4. Paste the command into the terminal and run it. The command looks like `scripts/catervas.sh restore 20261114-1402`.
5. Start Catervas again with the command that the page shows.

**Data on this computer** shows how much Catervas keeps on your disk, and **Delete old data** deletes what is older than 30 or 60 days. [Your data and backups](/guide/data-and-backups#deleting-old-data) tells what goes and what always stays.

## Setup check

Catervas checks your computer and says what works and what needs attention. It checks these items:

- the programs that it needs
- the program `gh`, which agents need to open a pull request
- the agent programs that it found
- GitHub sign-in
- Discord
- any agent that stopped with a problem or has no model yet.

The check changes nothing.

The check runs when you open the section. After you fix something, **Check again** runs the check once more. The list shows first each item that needs your attention, then each step that is left for you. Catervas hides the items that are fine under **Show the things that are fine**. This check is the same as the `scripts/catervas.sh doctor` command.

## An agent program's own settings file

Under **Instructions** in an agent's Settings, you can also change the agent program's own settings file for that agent. This file is `settings.json` for Claude Code and `config.toml` for Codex. Codex's file opens in a plain box, exactly as written.

Catervas checks the text before it saves it. If Catervas finds a mistake that will stop the program from starting, it says which line has the mistake. Then it saves nothing. An example of such a mistake is a quotation that is not closed.
