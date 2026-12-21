<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/lockup.svg">
    <img src="docs/brand/lockup-light.svg" alt="Catervas" height="96">
  </picture>
</h1>

<h3 align="center">Every project gets its own GitHub connection, connectors, skills and private context.</h3>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-303840?labelColor=161A1E"></a>
  <a href="package.json"><img alt="Node.js 22+" src="https://img.shields.io/badge/node-%3E%3D22-303840?labelColor=161A1E"></a>
  <a href="https://docs.catervas.com/guide/status"><img alt="Status: released" src="https://img.shields.io/badge/status-released-169B66?labelColor=161A1E"></a>
</p>

<p align="center">
  <a href="https://docs.catervas.com"><strong>Docs</strong></a> ·
  <a href="https://docs.catervas.com/guide/getting-started">Get started</a> ·
  <a href="https://catervas.com/products/catervas">Website</a> ·
  <a href="https://github.com/ashaat-catervas/Catervas/issues">Issues</a>
</p>

Catervas runs on your computer. Give each project a workspace and connect the accounts that belong to it. Agents in that workspace share the project’s guides, decisions and skills. Each agent keeps its own conversations.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/dashboard-dark.svg">
  <img src="docs/pictures/dashboard-light.svg" width="100%" alt="A drawing of the Catervas dashboard with a workspace called Catervas website, which has the Catervas logo. On the left, one sidebar with the places Home, Waiting on you, Settled, Artifacts and Schedule, and the workspace's agents. On the right, the workspace's Home: a greeting, a box to ask the agent to do something, two questions waiting on you and the newest changes, a document and a settled thread.">
</picture>

---

## Three projects on one computer

Two clients ask, “Can you check the latest Vercel deployment?” Open the workspace for the client who asked. Its agent uses the Vercel account you connected there.

| Example workspace | GitHub connection | Other connections | What you can ask |
| --- | --- | --- | --- |
| Orchard storefront | Orchard’s GitHub account | Orchard’s Vercel account and Supabase project | “Check the storefront preview and the database changes for this release.” |
| Harbor API | Harbor’s GitHub account | Harbor’s Cloudflare account | “Check the latest Workers deployment.” |
| Field Notes website | Field Notes’ GitHub account | Field Notes’ Vercel account | “Find the preview I can send to the editor.” |

Orchard and Field Notes both use the Vercel connector. Each workspace has its own sign-in. Harbor can use Cloudflare without a Vercel connection.

## What stays with the project

- **GitHub and service accounts.** Connect the project’s repositories and services once. Its agents can open pull requests under the project’s GitHub identity.
- **Skills.** Give Orchard a workspace skill for release checks. Any agent in Orchard can follow that checklist. Field Notes can keep a different one.
- **Private project context.** Save a decision or a guide in the workspace’s Context center. Another agent in the same workspace can use it without access to the original conversation.
- **Threads and documents.** Track a change through review and merge in its thread. Keep editable release notes beside the work.
- **Schedules and approvals.** Schedule a weekly issue review for one project. Answer an agent’s approval request in the dashboard, on Slack or on Discord.
- **Agent choice.** Start with Cato, which Catervas installs, or use Claude Code, Codex or Hermes. Each agent has its own settings, and you can restart it independently.

Catervas is free under the MIT License. Bring your own model key or plan and pay the model provider directly. Run agents as local programs or choose Docker for stronger isolation.

## Get started

You need Node.js 22 or newer and Git, on macOS, Linux or Windows (through WSL).

```bash
git clone --branch main https://github.com/ashaat-catervas/Catervas.git
cd Catervas
scripts/start.sh
```

Catervas opens the dashboard in your browser. Keep its link private, because anyone with the link can use your dashboard. To stop Catervas, run `scripts/stop.sh`.

New to the terminal? The [step-by-step guide](https://docs.catervas.com/guide/getting-started) starts from zero.

## Is it safe?

A local agent runs as your user account, so it can read your files. A container agent is kept apart from your files and from other agents. [Where agents run](https://docs.catervas.com/guide/where-agents-run) explains the difference. To report a security problem, follow [`SECURITY.md`](SECURITY.md).

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`AGENTS.md`](AGENTS.md). Every change goes through a pull request.

## License

[MIT](LICENSE). The ready-made skills that ship with Catervas keep their own licences, listed in [`NOTICE`](NOTICE).
