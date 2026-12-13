# Working in this repository

This file is for AI agents and people contributing to Catervas. Read `README.md` and `CONTRIBUTING.md` before changing anything; they describe what the product is and how to work on it.

## How changes reach `development` and `main`

Every change goes on its own branch and reaches `development` through a pull request. Nobody pushes to `development` or `main` directly, and GitHub's rules refuse it. The rules are in `.github/rulesets/`.

- Start from an up-to-date `development`: `git fetch origin development`, then make your branch from `origin/development`.
- Open the pull request against `development`, never against `main`.
- Keep a pull request about one thing, and keep its commits small, each with a message that says what changed and why. Several agents may be working at once, and small pull requests are what keep their work from colliding.
- Run `pnpm test` before you push, and `pnpm check-package` when you change how Catervas is built or what it depends on. Do not open a pull request for something you know is broken.
- Say in the pull request what changed, why, what was tried by running it and what was not.
- If `development` moves while your pull request is open, bring your branch up to date with it and resolve what collides. Read the other change before you resolve; do not overwrite it.
- Do not merge your own pull request unless a maintainer has said you may. Never force-push a shared branch and never rewrite its history.
- Never commit secrets: no tokens, keys, credential files or `.env` files.

A release is a pull request from `development` into `main`, merged with a merge commit. An urgent fix is a `hotfix/` branch made from `origin/main`, with its pull request into `main`; after it is merged, a pull request merges `main` back into `development`. `main` is also the code the hosted service runs. When the repository variable `PUBLISH_NEXT` is `true`, each merge into `development` also publishes a test package to npm under the tag `next`.

## Checking your work

The tests use a stand-in harness, so that they need no model and no account. The stand-in does not behave like a real harness in every way. Running real Claude Code agents through Catervas found faults the tests had passed over: an agent set to ask was not asking, and a server an agent left running outlived the agent.

So when a change touches how agents are started, stopped, talked to or signed in, also try it with a real harness where one is installed, and say in the pull request what was tried for real and what was not. When a real run shows the stand-in was too kind, teach the stand-in the real behaviour, so that the tests cover it from then on.

## Where documents live

- **The user guide**, at https://docs.catervas.com, is built from `site/` in the repository. `site/README.md` says how to work on it. When a change alters what a user sees or can do, update the matching page in `site/guide/` too, in the same pull request. Write it for someone who has never used Catervas, and leave out the record of what was tested, which belongs in the pull request.
- **Repository documents** (`README.md`, `CONTRIBUTING.md`, `AGENTS.md`, `AI_POLICY.md` and everything under `docs/`) are kept in the repository and updated in the same change as the code they describe.
- **Faults and ideas** are GitHub issues. A security problem is reported privately, as `SECURITY.md` says, and never in an issue.

## What always holds

- The maintainers keep the record of design decisions in their own notes, outside this repository. If your work departs from how Catervas works today, say so in the pull request and explain why.
- Do not skip, disable or delete a test to make checks pass.
- Do not add PNG pictures to this repository. It keeps none, and GitHub's check refuses them. Link the screenshots for a pull request from the pull request instead. The repository keeps no screenshots. The dashboard pictures that `README.md` shows, `docs/pictures/dashboard-light.svg` and `dashboard-dark.svg`, are drawings, not screenshots.
- Do not add a dependency, service or credential requirement without the maintainers' agreement.
