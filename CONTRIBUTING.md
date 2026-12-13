# Contributing to Catervas

This page is for people who want to change Catervas. [`AGENTS.md`](AGENTS.md) holds the same working rules, written for AI agents and people together, and [`AI_POLICY.md`](AI_POLICY.md) says how to use AI tools for a contribution. Before you change anything, read the user guide at [docs.catervas.com](https://docs.catervas.com), which describes what Catervas does and how a person uses it.

## What you need and how to set up

You need Node.js 22 or newer and pnpm. Docker is also needed for the tests that run agents in containers.

```
pnpm install         # fetches everything the project depends on
pnpm test            # builds the project, then runs every test
pnpm check-package   # installs the finished package into an empty folder and runs an agent from it
pnpm package         # writes release/catervas-<version>.tgz
```

`pnpm test` takes a few minutes. Run `pnpm check-package` when you change how Catervas is built or what it depends on.

## How the repository is laid out

Each folder under `packages/` is a separate piece of the product:

- `core` holds the shared types and rules that every other package uses.
- `adapters` holds the descriptions of the harnesses (the programs that wrap an AI model, such as Claude Code or Codex) and the code that translates what they say into Catervas's own events.
- `runner` is the small supervisor that starts one agent's harness and keeps it going when the daemon stops.
- `runtimes` holds the drivers that start a runner, either directly on this machine or inside a Docker container.
- `daemon` is the background process that stores state, launches agents and serves the dashboard.
- `cli` is the small `catervas` command that starts and stops the daemon and checks the setup.
- `web` is the dashboard that you open in a browser.

Outside `packages/`, `docs/` holds the guide to adding a harness, the specs and the notes on past work, `scripts/` holds the programs that build and check the installable package, and `site/` holds the user guide, published at https://docs.catervas.com, and its landing page. `site/README.md` describes how to work on it.

## How a change reaches users

The repository has three long-lived branches:

- `development` is where every change lands first. It is the branch GitHub shows first. When the maintainers switch it on, each merge also publishes a test package, `catervas@next`, on npm.
- `main` holds released code. When a new version reaches it, GitHub makes its release, and the same version is published on npm as `catervas`.
- `production` is the code the hosted service runs. It takes no pull requests.

## How to send a change

Start with an issue, before you write code. For a fault, open a "Fault" issue with the steps that make it happen. For a new feature, open an "Idea" issue and wait for a maintainer to agree. A pull request for a new feature that nobody agreed to can be closed, so this step saves your time.

Then:

1. Fork the repository on GitHub, that is, make your own copy of it.
2. In your fork, make a branch from an up-to-date `development`.
3. Make the change. Keep it about one thing, and run `pnpm test` before you push.
4. Open the pull request against `development` in this repository. Fill in the template: what changed, why, how you tested it, and the issue it is for.
5. For a change that a person can see, attach screenshots to the pull request. Never add picture files to the repository.
6. For a first contribution, a maintainer looks at the change before GitHub runs the tests on it. This is GitHub's normal rule for first-time contributors.
7. A maintainer reviews the change and can ask for changes. The owner of the project approves each outside pull request before it is merged.

Your name stays on your commits after the merge.

## How a release is made

When `development` is ready, a maintainer opens a release pull request from `development` into `main`. Once it is merged, the Release workflow makes the tag `v<version>` and the GitHub Release, and the CI run on `main` publishes the package built from that tag to npm under the tag `latest`, unless npm has that version already. An urgent fix goes on a `hotfix/` branch made from `main`, into `main`, and `main` is then merged back into `development`. Nobody pushes to `development`, `main` or `production` directly, and GitHub enforces these rules. The rules are in [`.github/rulesets/`](.github/rulesets/README.md), and the exact steps for agents are in [`AGENTS.md`](AGENTS.md).

## Checking your work

The tests use a stand-in harness, so that they need no model and no account. The stand-in does not behave like a real harness in every way, and real runs have found faults that the tests missed. When your change touches how agents are started, stopped, talked to or signed in, also try it with a real harness where one is installed. Then say in your pull request what was tried for real and what was not. If a real run shows that the stand-in was too forgiving, teach the stand-in the real behaviour. The full guidance is in the "Checking your work" section of [`AGENTS.md`](AGENTS.md).

## Where documents live

Documents about the repository are kept in the repository and updated in the same change as the code they describe. These are `README.md`, `CONTRIBUTING.md`, `AGENTS.md`, `AI_POLICY.md` and `docs/ADDING_A_HARNESS.md`. To add support for another harness, follow [`docs/ADDING_A_HARNESS.md`](docs/ADDING_A_HARNESS.md).

The user guide on the public website is kept in `site/guide/` and updated in the same change as the code it describes.

## Reporting problems and asking for features

Open an issue on GitHub for a fault or an idea, with the "Fault" or the "Idea" form. Say what you did, what you expected and what `catervas doctor` printed, and remove any keys or dashboard links from what you paste. A security problem is never reported in an issue: follow [`SECURITY.md`](SECURITY.md) instead.

## The licence of what you contribute

Catervas is licensed under the [MIT License](LICENSE). Whatever you send in a pull request is given under the same licence, unless you say otherwise in the pull request. Do not send code or text that you may not give under it.

## Rules that always apply

- The maintainers keep the record of design decisions in their own notes, outside this repository. If your change departs from how Catervas works today, say so in the pull request and explain why, so that it can be talked over before it is merged.
- Never skip, disable or delete a test to make the checks pass.
- Do not add a dependency, a service or a credential requirement without the maintainers' agreement.
- Never commit secrets: no tokens, keys, credential files or `.env` files.
