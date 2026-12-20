<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/lockup.svg">
    <img src="docs/brand/lockup-light.svg" alt="Catervas" height="96">
  </picture>
</h1>

<h3 align="center">Every project gets its own agent.</h3>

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

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/dashboard-dark.svg">
  <img src="docs/pictures/dashboard-light.svg" width="100%" alt="A drawing of the Catervas dashboard with a workspace called Catervas website, which has the Catervas logo. On the left, one sidebar with the places Home, Waiting on you, Settled, Artifacts and Schedule, and the workspace's agents. On the right, the workspace's Home: a greeting, a box to ask the agent to do something, two questions waiting on you and the newest changes, a document and a settled thread.">
</picture>

---

Catervas gives each of your projects its own workspace, with its own AI agent, on your own computer. Each workspace has its own GitHub account, connections, skills and files. Nothing crosses from one workspace to another.

Catervas runs only on your own computer, and it needs no Catervas account. It is open source under the MIT License.

Catervas provides no AI model. You bring your own AI keys or plans, put them in each agent's own Model center, and pay the model's maker directly.

## What you get

- **A workspace for each project**, with its own sign-ins, files and agent.
- **Cato**, the agent of every new workspace, built on Goose. Catervas installs it for you. Claude Code, Codex and Hermes are other choices.
- **One dashboard** in your browser for every workspace's chat, tool calls and approvals.
- **Pages and a board of cards** that you and the agent share.
- **Jobs** that wake the agent on a schedule.
- **Epics** that build a whole application from a spec that you approve, task by task, with proof for each task and a pull request at the end.
- **A Context center** for each project: the description, memory and notes on the code that Cato reads.
- **Maintenance** of a delivered application: health checks, repairs and improvements, each released only as a tested pull request.
- **Connectors and skills**, such as Notion, for one agent or a whole workspace.
- **Local or Docker**: run an agent on your computer, or in a container for stronger separation.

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
