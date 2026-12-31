---
title: "Use a separate GitHub account for each workspace or agent"
description: How to connect a different GitHub account to each workspace or agent, choose its repositories, and read and merge its pull requests.
---

# GitHub

Catervas connects a GitHub account to a workspace, so each client or project can use a different account on one computer. The agents of the workspace push and open pull requests as that account. You can also give one agent an account of its own.

## Connect a workspace

1. Select **Connect** beside the GitHub logo at the top of the workspace.
2. If Catervas lists an account, select **Use** beside it or select **Connect a different account**.
3. For a new sign-in, select **Copy code**, then **Open GitHub**.
4. Enter the code on GitHub and approve the sign-in.
5. If the Catervas app needs installation, choose the account and repositories on GitHub.
6. Review the permissions and approve the installation.

Catervas opens the installation page in the GitHub tab. If the tab closes or the browser blocks the page, select **Install Catervas** in Catervas. If your organization requires approval, an administrator must approve the installation.

When you return, Catervas checks access and updates the list. If GitHub needs more time, select **Check again**. A repository that allows only read access does not allow agents to push changes.

To limit the workspace to fewer repositories, tick them in the list. Changes on GitHub do not remove limits you already set in Catervas.

## Connect an agent

To use a different account for one agent, open the agent’s **Settings** and select **Access**. Select **Connect GitHub** and follow the same approval steps. Catervas uses the account’s name and email for the agent’s commits.

This sign-in is GitHub's device sign-in, the same way that the `gh` command line signs in. GitHub hands the credential to Catervas directly, and Catervas stores it encrypted. You never see or handle the credential. Catervas does not save it in the agent’s folder. It gives the credential to git at the moment that git needs it. A program that the agent runs can read it at that moment too.

## Pushing and opening pull requests

A connected agent can push with git and open pull requests with `gh`, GitHub's command-line tool, both as its own account. You do not need to run `gh auth login` inside the agent. Each time the agent runs `gh`, Catervas hands it the agent's sign-in for that one command. As a result, the sign-in is never saved in the agent's folder. When you disconnect the agent from GitHub, Catervas stops giving it the sign-in at once. If you think that a program copied the sign-in before, also remove the app in your GitHub settings, under **Applications**. GitHub then refuses the sign-in everywhere.

If the workspace did not choose the repository of a command, Catervas refuses the sign-in. The agent then reads one sentence that names the repository and says that you can connect it.

For this, the agent needs `gh` on the computer where it runs. For an agent on your computer, you must install `gh` on your computer. Catervas's containers do not include `gh` yet. As a result, an agent in a container can push but cannot open pull requests with `gh`.

If the agent pushed a branch and opened no pull request for it, the thread says so. The panel **Progress** then has a link that opens a pull request for this branch on GitHub.

If your app with GitHub is a **GitHub App** rather than an **OAuth App**, it also needs **Pull requests: Read and write** under its permissions on GitHub. Otherwise GitHub refuses to open the pull request.

In a workspace, Catervas follows each pull request that an agent opens for a request of a thread. The request settles when the pull request is merged. [Threads](/guide/threads#requests-that-change-code) tells how.

## See what a pull request changes

You can read the changes of a pull request beside the thread before you decide about it:

1. Open the thread, and select **Progress** if the panel is closed.
2. Under **Changed files**, select the pull request.

Each changed file shows its added lines in green with a plus sign and its removed lines in red with a minus sign. Catervas reads them from GitHub at that moment, and again when the agent replies. For a picture or a very large file, the view gives only the name.

If the pull request has no description, or if its description is only the name of a file, a red line at the top says so. Ask the agent to write the description again.

The view is in the dashboard on your computer. The phone app and the phone dashboard do not have it yet.

## Merge a pull request

You can merge the pull request at the end of the same view, without a visit to GitHub:

1. Read the changes, and look at the line beside the button **Merge**. It says which checks passed, failed or still run. A check is a test that GitHub runs on the change.
2. Select **Merge**. Catervas asks one time, and names the branch and the GitHub account.
3. Select **Yes, merge**. If you change your mind, select **Cancel**.

To merge with one press, switch off **Ask before a merge** under **Settings**, [**Questions**](/guide/settings#questions).

The thread then shows the pull request as merged, and the request that waited for it settles.

Catervas merges only the version that you saw. If the agent or a person changes the pull request in the meantime, Catervas merges nothing and shows the new changes. A failed check does not stop the merge, unless the rules of your repository need that check. The button is then red and says **Merge all the same**.

There is no button when a merge is not possible, for example for a draft, for a change with conflicts, or when a rule of your repository is not met. The line then says why. Catervas follows the rules of your repository even if your account is an administrator there.

Catervas uses a merge commit. If your repository does not allow merge commits, Catervas uses the way that it allows. You can also merge on GitHub, or tell the agent to merge.

::: warning The approval goes to the account that your browser uses
Warning: If you connect two workspaces or agents to two different GitHub accounts, switch accounts in your browser between the two sign-ins, or open the GitHub page in a private window. If you do not, both get the same account. The dashboard shows which account each agent got, so you can easily see a mistake.
:::

After you connect one agent, Catervas offers the same account to other agents with one click. The offer is a **Use** button with the account's name, next to **Connect a different account**. Ten agents on one GitHub account cost one approval, not ten.

## Pull request template

Each agent has a template for the pull requests that it opens, so every description that it writes has the same parts. A new agent starts with Catervas's template, which asks for:

- a sentence or two on what the change does and why,
- **What changed**, one line per change,
- **How it was verified**, which says what was tried and what was not,
- **Screenshots**, when something that you can see looks different.

To change the template, open the agent's **Settings**, then **General**, and find **Pull request template**. Under **Start from**, pick one of the ready-made templates:

| Template | Choose it for |
| --- | --- |
| Catervas's standard | Most changes: a summary, what changed, how it was verified, and screenshots. |
| Bug fix | Fixes: what went wrong, why, how the fix was proven, and what else it can affect. |
| New feature | Something people can now do, with steps to try it, screenshots, and the updated documentation. |
| Small change | Typos and one-line fixes: two short lines. |
| Dependency update | An update of a package or tool: the versions, and what the update changes for the project. |
| Tidy-up | Code reorganised with no change in behaviour, and how that was checked. |
| No template | The agent writes each pull request in its own way. |

When you pick a template, its text goes in the box below. You can change the text there before you save it, or you can write your own template from the start. Check it under **Preview** and press **Save**.

Nothing changes until you save. Picking a template can replace text of your own that you did not save yet. If that happens, **Undo** restores your text. The agent uses the new template from its next start. If the agent runs at that time, a line above its pages says that the change waits, and offers **Restart now**.

When a repository has a pull request template of its own, the agent follows that template. At the end, the agent adds anything that your template asks for and the repository's template lacks.

The template is part of the agent, so a duplicate and a saved file of the agent keep it.

The agent ends every pull request description with a small "Generated by Catervas" line, with the Catervas logo beside it. The agent does this with any template, and with no template at all. As a result, anyone who reads the pull request on GitHub can see that it was made in Catervas. The logo changes to its light version when the reader uses GitHub's dark theme. For a Claude Code agent, this line also replaces Claude Code's own "Generated with Claude Code" line. The agent's commits keep Claude Code's usual line that names the model.

## Which app signs you in

Catervas on your own computer carries no app of its own with GitHub. It uses Catervas's app on catervas.com, which gives the app's public ID. The code that you type goes straight to GitHub. If you prefer an app of your own, prepare one under **Settings**, **Accounts**, **Your own app**. See [Signing in to GitHub and email](/guide/own-apps#github).

GitHub ends a sign-in through Catervas's app eight hours after it was made. Catervas renews the sign-in by itself the next time an agent needs GitHub, such as for a push or a `gh` command. Catervas does this once the end is less than ten minutes away or is already past.

You sign in once and stay signed in. To renew, Catervas needs the app's secret, which only catervas.com holds. So Catervas sends GitHub's renewal key to catervas.com. Then catervas.com passes GitHub's answer directly back to Catervas and keeps nothing.

Catervas asks you to sign in again only when GitHub no longer renews the sign-in. That happens, for example, after you remove Catervas's app on github.com or after six months without any use.

## A workspace's GitHub account

A workspace can have one GitHub account that all its agents act as. The account's name sits at the right end of the bar at the top, in each place of the workspace, with GitHub's logo. While the workspace has no account, the same place says **Connect**. Press it to open the workspace's GitHub panel. In the panel, you connect an account, change it, and choose the repositories that its agents work on.

An agent can have an account of its own, set in its own **Settings**. Such an agent acts as that account instead. The workspace's choice of repositories does not apply to that agent.

## Choosing the repositories the agents work on

Until you choose, the agents of a workspace can work on every repository that its GitHub account can reach. The list of these repositories is in the GitHub panel as soon as the workspace is connected. To keep the agents to a few:

1. Press the GitHub button at the right end of the bar at the top.
2. Tick the repositories for the agents.

The first tick moves the choice from **All repositories** to **Only the ones that I tick**. Catervas saves each tick at once. The search box finds a repository by name. To try one that is not in the list, type it as owner/name, such as `catervas/website`, and tick it.

Catervas asks GitHub about each repository before it saves it. A repository that the agents cannot work on shows the reason under its name, and does not keep its tick. For example:

- GitHub does not show the repository to the account. The reason is one of these:
  - the repository does not exist
  - the account has no access to it
  - Catervas's app on GitHub did not get it.
- The account can read it but not change it.
- It is archived on GitHub, so nothing can be pushed to it.

The other repositories that you ticked are saved all the same. Each time you open the panel, Catervas checks the ticked repositories with GitHub again. Someone can remove the access to a repository on GitHub. Such a repository keeps its tick and shows the reason, until you fix it on GitHub or remove its tick.

If you remove the last tick, the agents cannot use any repository on GitHub.

After you choose, Catervas gives the GitHub sign-in to the agents' git and `gh` only for the ticked repositories. Catervas also offers only those repositories when you copy a repository into an agent. Catervas tells the agents which account and repositories they have now with your next message in each thread. You do not need to restart an agent after you connect GitHub or change the choice. An agent that needs another repository asks you to connect it. **All repositories** removes the choice again.

### The repository of a new agent

An agent whose project is still empty gets the repository from Catervas:

- If you ticked one repository, Catervas copies it before your next message arrives. A line above the message box names it. A large repository can take some minutes, and your message waits for it.
- If you ticked several, the line asks which one the agent works on. Press its name, or write your message and let the agent choose. The question goes away with your first message to the agent.
- If you ticked none, Catervas copies nothing.

If the copy fails, the line says why, and your message still arrives. Press **Try again** after you corrected the problem.

Catervas does this only while the project holds nothing. If the project holds any file, Catervas copies no repository and changes no file.

::: tip The firm limit is on GitHub
Catervas checks the repository each time git asks for the sign-in. This check keeps the agents to the connected repositories in their normal work. It is not a wall against a program that reads the sign-in and uses it by itself. GitHub itself limits only what the account, or the app that it signed in through, got there.

If you signed in through Catervas's app, the app reaches only the repositories that you gave it on GitHub when you installed it. The panel then links to the page on GitHub where you give it more. For a firm limit, give the app only the repositories that you want the agents to touch. You can also give the workspace a GitHub account that has access only to them, such as a bot account.
:::

## SSH keys

Each agent also has its own SSH settings and keys. As a result, `git clone git@github.com:…` inside an agent uses that agent's keys, never yours.
