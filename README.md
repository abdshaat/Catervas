<h1 align="center">
  <a href="https://catervas.com/products/catervas">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/brand/lockup.svg">
      <img src="docs/brand/lockup-light.svg" alt="Catervas" height="96">
    </picture>
  </a>
</h1>

<p align="center">
  <a href="https://catervas.com/products/catervas"><strong>Visit the Catervas website</strong></a>
</p>

<h3 align="center">Every project gets its own GitHub connection, connectors, skills and private context.</h3>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-303840?labelColor=161A1E"></a>
  <a href="package.json"><img alt="Node.js 22+" src="https://img.shields.io/badge/node-%3E%3D22-303840?labelColor=161A1E"></a>
  <a href="https://docs.catervas.com/guide/status"><img alt="Status: released" src="https://img.shields.io/badge/status-released-169B66?labelColor=161A1E"></a>
</p>

<p align="center">
  <a href="https://docs.catervas.com"><strong>Docs</strong></a> ·
  <a href="https://docs.catervas.com/guide/getting-started">Get started</a> ·
  <a href="https://github.com/abdshaat/Catervas/issues">Issues</a>
</p>

Catervas runs on your computer. Give each project a workspace and connect the accounts that belong to it. Agents in that workspace share the project’s guides, decisions and skills. Each agent keeps its own conversations.

## See it in two minutes

https://github.com/user-attachments/assets/6e32b6b8-bda0-4411-a2d2-e15bbef6a898

The video has sound. The clients and their accounts in it are made up.

---

## Same services, separate accounts

Each workspace chooses its own accounts for each service. For example, two clients can both use Vercel and Cloudflare on the same computer:

| What belongs to the workspace | Orchard storefront | Harbor website |
| --- | --- | --- |
| GitHub account | Orchard’s GitHub account | Harbor’s GitHub account |
| Vercel account | Orchard’s Vercel account | Harbor’s Vercel account |
| Cloudflare account | Orchard’s Cloudflare account | Harbor’s Cloudflare account |
| Supabase connection | Orchard’s database | None |
| Shared project context | Orchard’s rule: check the database before release. | Harbor’s rule: send the preview to the editor. |

Ask “What needs to happen before release?” in either workspace. All agents in Orchard can use Orchard’s release rule. All agents in Harbor can use Harbor’s rule. Each workspace keeps its project context private from other workspaces.

## What stays with the project

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/dashboard-dark.svg">
  <img src="docs/pictures/dashboard-light.svg" width="100%" alt="A drawing of the Catervas dashboard with a workspace called Catervas website, which has the Catervas logo. On the left, one sidebar with the places Home, Waiting on you, Settled, Artifacts and Schedule, and the workspace's agents. On the right, the workspace's Home: a greeting, a box to ask the agent to do something, two questions waiting on you and the newest changes, a document and a settled thread.">
</picture>

- **GitHub and service accounts.** Connect the project’s repositories and services once. Its agents can open pull requests under the project’s GitHub identity.
- **Skills.** Give Orchard a workspace skill for release checks. Any agent in Orchard can follow that checklist. Field Notes can keep a different one.
- **Private project context.** Save a decision or a guide in the workspace’s Context center. Another agent in the same workspace can use it without access to the original conversation.
- **Threads and documents.** Track a change through review and merge in its thread. Keep editable release notes beside the work.
- **Schedules and approvals.** Schedule a weekly issue review for one project. Answer an agent’s approval request in the dashboard, on Slack or on Discord.
- **Agent choice.** Use Claude Code or Codex. Each agent has its own settings, and you can restart it independently.

Catervas is free under the MIT License. Bring your own model key or plan and pay the model provider directly. Run agents as local programs or choose Docker for stronger isolation.

## Get started

You need Node.js 22 or newer and Git, on macOS, Linux or Windows (through WSL). Catervas builds two of its parts on your computer. If the build tools for them are missing, `scripts/start.sh` names them and offers to install them.

```bash
git clone --branch main https://github.com/abdshaat/Catervas.git
cd Catervas
scripts/start.sh
```

Catervas opens the dashboard in your browser. Keep its link private, because anyone with the link can use your dashboard. To get the link again, run `scripts/start.sh` again. To stop Catervas, run `scripts/stop.sh`.

### Prepare a Mac

Do these steps first if your Mac does not have Node.js and Git yet. To open a terminal, press **Command (⌘) and Space**, type `Terminal`, and press **Enter**.

1. Paste this command, press **Enter**, and choose **Install** in the window that opens. It installs Git and the build tools that Catervas needs. If the terminal says that the tools are already installed, go to step 2.

   ```bash
   xcode-select --install
   ```

2. Open [nodejs.org/en/download](https://nodejs.org/en/download), choose version **24** and **macOS Installer**, and open the downloaded file.
3. When both installations are finished, open a new Terminal window and run `node --version`. A number that starts with `v22` or higher is correct.
4. Run the three commands under [Get started](#get-started).

To start Catervas again later, run `cd ~/Catervas`, then `scripts/start.sh`. If a step fails, read [When setup goes wrong](https://docs.catervas.com/guide/getting-started#when-setup-goes-wrong).

### Prepare Linux or Windows

The [step-by-step guide](https://docs.catervas.com/guide/getting-started) starts from zero, also for someone who is new to the terminal.

## Is it safe?

A local agent runs as your user account, so it can read your files. A container agent is kept apart from your files and from other agents. [Where agents run](https://docs.catervas.com/guide/where-agents-run) explains the difference. To report a security problem, follow [`SECURITY.md`](SECURITY.md).

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`AGENTS.md`](AGENTS.md). Every change goes through a pull request.

## License

[MIT](LICENSE). The ready-made skills that ship with Catervas keep their own licences, listed in [`NOTICE`](NOTICE).

The names and logos of other services in the video belong to their owners. These companies do not sponsor or endorse Catervas.

## FAQ

<details>
<summary><b>Can I use a different GitHub account for each project?</b></summary>

Yes. Each workspace connects its own GitHub account, so your client work, your own products and your open source work stay separate. Commits and pull requests carry the name of the account that belongs to that workspace. You do not sign out of one account to work in another.

Before you connect a second account, switch to it on github.com, because the approval goes to the account that your browser uses. [Connect GitHub](https://docs.catervas.com/guide/github) has the steps.

</details>

<details>
<summary><b>Why not run Claude Code or Codex in a separate folder for each project?</b></summary>

A folder separates the code, but not the accounts. Claude Code and Codex normally keep one sign-in for your whole computer, and `gh` uses one active GitHub account at a time. When you change clients, you must change these accounts too.

In Catervas, each agent has its own settings, sign-ins, skills and history. Agents for different clients can work at the same time, each in the accounts of its own project. You see all of them in one dashboard.

</details>

<details>
<summary><b>Can I use the Claude or ChatGPT plan that I already pay for?</b></summary>

Yes. Claude Code takes a Claude plan or an Anthropic API key, and Codex takes a ChatGPT plan. Catervas is free and adds no charge for model use. The limits of your plan still apply.

Each agent has its own sign-in. Use one ChatGPT plan in one agent only, because two agents on the same plan sign each other out. [Give agents a model](https://docs.catervas.com/guide/signing-in) explains the choices.

</details>

<details>
<summary><b>Do my code and conversations go to Catervas?</b></summary>

No. Catervas runs on your computer and keeps your projects, conversations and sign-ins there. The sign-ins are encrypted, and you do not need a Catervas account.

Your agents send their work to the company that makes the model, such as Anthropic or OpenAI, and to the services that you connect. Some sign-ins, such as Google and Slack, go through catervas.com, which does not keep them. [What passes through catervas.com](https://docs.catervas.com/guide/own-apps#what-passes-through-catervas-com) gives the details.

</details>

## Thanks

Catervas stands on the work of many open-source projects. Thank you to the people who make them:

- [BlockNote](https://www.blocknotejs.org): the editor for documents
- [Lucide](https://lucide.dev): the symbols in the dashboard
- [xterm.js](https://xtermjs.org) and [node-pty](https://github.com/microsoft/node-pty): the terminal of an agent
- [Fastify](https://fastify.dev): the local server
- [SQLite](https://www.sqlite.org) and [better-sqlite3](https://github.com/WiseLibs/better-sqlite3): the storage on your computer
- [Zod](https://zod.dev): the checks of incoming data
- [discord.js](https://discord.js.org): the connection to Discord
- [docx](https://docx.js.org) and [pdfmake](https://pdfmake.github.io/docs/): documents as Word and PDF files
- [VitePress](https://vitepress.dev): the documentation website

The [`package.json`](package.json) files in this repository name every package that we use.
