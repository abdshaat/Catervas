# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One person, self-hosting Catervas on their own computer, who keeps the work for each of their projects in a workspace of its own. Confirmed by the owner on 2026-11-12: this person is often **not a programmer**. They are a capable reader who may never have used git, a terminal or a config file. Developers use Catervas too, but the screens are written for the non-programmer first.

Their job: keep each product's work moving in its own workspace, with its own accounts, and step in only when the workspace's agent needs an answer, a sign-in or a decision. Several people sharing one Catervas may come later and must not need a rewrite (the page "Plan" in the Catervas workspace, section 1).

## Product Purpose

Catervas keeps each product's work in its own workspace on one machine: its own GitHub account, service sign-ins, skills, credentials, files and history, and nothing crosses between workspaces. A workspace holds one agent the person talks to, and beside it any number of agents that only run jobs. An agent can be any harness (Claude Code, Codex, or one described by a manifest) and can run as a local process or in a Docker container.

The dashboard is where the person creates agents, talks to them in one chat view that looks the same whichever harness is behind it, answers their approval questions, and manages skills. Success means the person can keep ten workspaces going without ten tabs to watch, and never has to edit a file, type a path, paste a credential or open a terminal for ordinary use.

## Positioning

Separation is the product: every product in its own workspace, with its own GitHub account, service sign-ins, skills and files. Catervas has no connectors of its own (owner, 25 December 2026): an agent's program connects services and keeps the sign-in in the agent's own folder. Two workspaces on the same harness are as separate as workspaces on different harnesses. Never describe Catervas as running many agents, agents side by side or a team of agents, and never claim a "secure sandbox". Catervas provides no AI model: people bring their own keys and sign-ins. One chat interface covers every harness, built from each harness's structured output rather than an embedded terminal.

## Operating Context

- Catervas is a daemon on `127.0.0.1` serving the dashboard; the browser opens on first run. It is not exposed to other devices.
- Main workflow: Home (agents grouped by state) → an agent (Chat, Settings, Terminal tabs, with its conversations in a menu above the chat) → answer approvals in the chat or under Waiting on you.
- A workspace holds one product's accounts, skills and files, and one agent the person talks to (plus any agents that only run jobs). An agent's workspace is chosen when it is made and never changes. The person can hand the workspace's agent a goal and read its report on the workspace's page.
- Away from the machine, the person reaches agents through their own Discord bot or a per-agent Slack app; the dashboard remains where setup happens.
- The person often leaves agents working and comes back later, so "what needs me now" must be findable at a glance.

## Capabilities and Constraints

- Source of truth for design decisions: the maintainers' own notes, outside this repository. A change that departs from how the dashboard works today says so in its pull request.
- Stack: React and Vite, Tailwind, a small store of its own, xterm.js for the terminal. No new dependency, service or credential requirement without the owner's agreement.
- Terminology: **workspace** means one product's place, with its accounts, skills, files and agent (called "group" in the code and API); the folder an agent works in is its **project folder** ("Files" as a short label). Sentence case everywhere.
- The interface direction, set by the owner on 2026-11-11 and confirmed on 2026-11-12: a calm work tool with a sidebar tree, a command bar, a "⋯" menu on every item and settings in side panels, in Catervas's own brand.
- Not built yet (known gaps, not to be claimed): page addresses in the URL, keyboard shortcuts, a command bar or global search.

## Brand Commitments

- Brand kit v2 in `docs/brand/` is binding (supplied by the owner on 2026-11-14, replacing the first kit): Dark Editorial Minimalism. Ink, Graphite, Steel, Ash and Bone carry the interface; Sage is the one accent, kept for the main action, focus and the active place; other colour is muted and used only for state (ready sage, working slate, waiting amber, problem red). Space Grotesk for headings and the wordmark, Geist for reading, Geist Mono for machine things. Agents are told apart by name and initials, not by bright colours. The logo rules are in `docs/brand/README.md`. No other product's names, logos, colours or artwork are copied.
- Dark theme by default, with Light (the kit's inverse, Ink on Bone) and Match my computer.
- Headline: "Every project gets its own agent." (owner, 2026-11-27), with the one set of words in `docs/brand/BRAND_KIT.md`; the older taglines are retired.
- Voice on screen: plain, friendly, complete sentences, no programmer vocabulary where a plain word exists.

## Evidence on Hand

- Brand kit and logo files: `docs/brand/`.
- Prior audits and specs: `docs/ui-audit.md` (2026-11-11 polish pass).
- There are no real users, customers, testimonials or usage numbers yet. Do not invent them.

## Product Principles

1. **Least friction.** Fewest steps and sensible defaults; an installed harness is offered and usable straight away.
2. **Separation is visible.** The person can always see which account and workspace an agent acts with.
3. **What needs me comes first.** Questions waiting for the person are never hidden behind a fold, a tab or a collapsed row.
4. **Explain, don't assume.** Every choice says in plain words what it does and what it changes, because the user may not be a programmer.
5. **Ask before throwing anything away.**

## Accessibility & Inclusion

Text at least 4.5 to 1 and meaningful borders and icons at least 3 to 1 in both themes (measured, section 9 of the page "Plan"). Motion is switched off for people whose computer asks for less. Full keyboard use and screen-reader labels are expected on every control.
