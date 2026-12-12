# Catervas brand kit

This is the brand the owner approved on 2026-11-16, for the website and the product alike, with the changes the owner chose since: the white light page (2026-11-25), coloured symbols on the rail (2026-11-27), the headline (2026-11-27), and on 2026-12-01 one set of words, workspace colours and the Schibsted Grotesk headings typeface. It replaced brand kit v2, "Dark Editorial Minimalism", which was near-black, graphite and sage. This file is the kit in short, for whoever changes the code.

## The idea

Catervas gives every project a workspace of its own, and nothing crosses between workspaces. The brand says the same thing. The Catervas logo is two pieces with a clear gap between them, and each workspace is drawn the same way: as its own tile in its own colour, with the same clear gap from the next, never overlapping. Everything else stays calm: a white page, Ink text, and colours that always mean the same thing wherever they appear.

### One set of words

| Use | Words |
| --- | --- |
| Headline | **Every project gets its own agent.** |
| Promise, for the footer, app listings and signatures | **Nothing from one project reaches another.** |
| What it is, in one sentence | **Catervas gives every project you work on its own workspace, with its own AI agent.** |
| Always said | **Catervas provides no AI model. You bring your own account or key.** |

These are retired and must not be used anywhere: "Many agents. Distinct identities.", "Divide the work. Keep the identity.", "Keep each product's work apart.", "Each product's agent. A workspace of its own." and "Run many AI agents from one dashboard."

Once each person has a private agent in each workspace, a project with three people has three agents, so the headline will need new words then. The promise line stays true either way, and it is the one to rely on as teams arrive.

- Positioning: each project gets its own workspace, with its own GitHub account, connections, skills, files and history, and nothing crosses between workspaces. Never describe Catervas as running many agents, agents side by side or a team of agents, and never claim a "secure sandbox". Catervas provides no AI model: people bring their own keys and sign-ins.
- The message, and what may and may not be claimed, are kept in the maintainers' own notes. When those notes and this kit disagree, the notes win.

## What we never claim

Never call Catervas a "secure sandbox", never promise a perfect wall (where a wall is described, say "a much stronger wall than local mode, but not a perfect one"), never say agents can never share anything (agents in one workspace share by the owner's choice), and never say something works against a real service when it has only been tried against a stand-in. In text for a first-time visitor, say **connections**; keep **connectors** for the guide and the product, where the term is defined. Example agents on the website each show a different GitHub account, their own connections and one or two named skills that differ from card to card.

## Colours

| Name | Value | Job |
| --- | --- | --- |
| White | `#FFFFFF` | The light page and its panels, since 2026-11-25 |
| Ink | `#14161A` | Text, the main button on light, the large piece of the logo, the dark theme's page |
| Paper | `#F7F4EE` | Text and the main button on dark, and the logo's light tiles. It was the light page until 2026-11-25 |
| Mist | `#F7F7F5` | The light theme's sidebar, a slightly grey white beside the white page, as Notion and Linear have (2026-11-25) |
| Stone | `#E4DED2` | Lines and borders on light |
| Slate | `#575B63` | Quiet text on light (6.2 to 1 on Paper) |
| Catervas yellow | `#FFC23D` | Catervas's own: the small square of the logo, and Cato where no agent is involved. Never text |
| Square edge | `#9A6600` | A thin dark amber edge drawn inside the logo's yellow square on light pages, so it stands out 4.5 to 1 from Paper. Not drawn on dark |
| Umber | `#7A7262` | Cato's edge, around the body and tuft of every Cato on light pages: 4.3 to 1 on Paper and 4.8 on White. Not drawn on dark |
| Link blue | `#2450C8` on light, `#7FA6FF` on dark | Focus ring and small coloured text |

**Program colours: Cato's body.** Cato (the program Goose) Catervas yellow `#FFC23D`, because Cato is Catervas's own agent (owner, 11 December 2026, in place of the blue of 8 December), Claude Code `#D97757`, Codex `#FFFFFF`, Hermes stone `#D0C3A8`, OpenClaw deep red `#C8322A`. On light pages every Cato has the Umber edge. A program without a colour of its own gets a quiet grey, `#C9C3B8`.

**Cato's tuft wears the workspace's colour** (see Workspace colours below). Until workspace colours were chosen, the tuft showed one of five agent colours: Mint `#2ECF9A`, Sky `#3FB6FF`, Lilac `#9C7BFF`, Moss `#5E8C1F` and Plum `#8E3B8F` (lightened to `#B76BB8` on dark pages).

**How colour is used.** Places and kinds of things have colours: each place on the rail has its coloured symbol, each kind of thing a workspace keeps (pages, spreadsheets, whiteboards, slides and creatives, folders) has a symbol in its own colour, and each workspace has its own colour. States keep their own colours, and a state always comes with a word. Catervas yellow belongs to Catervas alone. The main button of a view stays the strongest contrast on the page, Ink on light and Paper on dark, never a bright colour.

**Never colour alone.** Wherever a Cato marks an agent, the agent program's name is written beside it at least once, or is its label for the pointer and for screen readers. A workspace's colour always sits beside the workspace's name. The names tell things apart; the colours are a quick extra hint.

**State colours** are bright and plain, and each has a mark colour, a soft tint and a text colour for that tint. Ready is mint, working is sky blue, waiting for the person is pink, a problem is red, and stopped is grey. A state is always also a word or a shape, never a colour alone. The exact values for both themes are in `packages/web/src/styles.css` and `packages/web/DESIGN.md`.

Every pairing was measured: text at 4.5 to 1 or better and marks and borders at 3 to 1 or better, in both themes. The bright colours themselves are never used for text on a light page; they are too light to read.

## Workspace colours

Each workspace gets one of eight deep colours, handed out in turn as workspaces are made, in this order, so that two workspaces share a colour only after the eighth:

| Order | Name | Value |
| --- | --- | --- |
| 1 | Teal | `#007F8A` |
| 2 | Violet | `#7951CA` |
| 3 | Moss | `#5B7F1D` |
| 4 | Plum | `#973787` |
| 5 | Indigo | `#3550B3` |
| 6 | Ochre | `#9B690B` |
| 7 | Slate | `#52657A` |
| 8 | Clay | `#93573B` |

- Letters on a workspace colour are always white. White measures between 4.7 and 7.1 to 1 on each of the eight, above the 4.5 needed for easy reading.
- The colour shows on the workspace's tile beside its name (in the sidebar, the switcher and on Home, with the first letter in white), as a thin band at the top of the workspace's own pages, and on Cato's tuft.
- Yellow is never a workspace colour. It stays Catervas's own.
- The eight are deep on purpose, so they stay clear of the bright state colours by being darker, and of the program colours by hue. Clay is closest to Claude Code's orange, so it is handed out last.
- Cato's tuft wears the workspace's colour, while its body keeps showing the agent program. Each person's private agent in a workspace wears that workspace's colour, so nothing depends on there being one agent per workspace.
- On a dark page the tuft takes a lighter shade of the same colour, because the deep shades stand out only 2.5 to 3.9 to 1 from Ink there; the lighter ones stand out 4.4 to 4.5. Tiles and the band keep the deep shade, with white letters.
- An agent in no workspace keeps a colour of its own for its tuft (Mint, Sky, Lilac, Moss or Plum), so two such agents on the same program still look different.
- The person can choose another colour for a workspace in its Settings tab. A workspace with a logo shows the logo on its tile; its band and its agents still wear the colour.

## Cato

Cato is the small square of the logo with two eyes, and the slanted piece of the logo sits on its head as a tuft. Its body takes the colour of the agent's program and its tuft the colour of the agent's workspace, so a person can tell at a glance which AI is working and which project it works for.

In the dashboard, Cato is each agent's seal: it stands beside the agent's name everywhere the agent appears. Small Catos stay still. A large Cato on its own, such as at the start of an empty conversation, breathes slowly and blinks. The drawing is `Cato` in `packages/web/src/ui.tsx`, the colours are worked out in `packages/web/src/cato.ts`, and the moods and rules are in the workspace document "Cato, the Catervas character".

## Typefaces

| Role | Typeface | Where |
| --- | --- | --- |
| Display | Schibsted Grotesk (variable), Bold 700 | Large headings and the word Catervas |
| Interface | Geist, 400 to 600 | Everything people read |
| Technical | Geist Mono, 400 to 500 | Agent ids, commands, versions, logs and small capital labels |

Schibsted Grotesk replaced Space Grotesk on 2026-12-01: it is sturdy and plain, close to a newspaper's headings, and does not read as a developer tool. It comes from the npm package `@fontsource-variable/schibsted-grotesk`. Space Grotesk stays only as one of the typefaces people can choose for their own slides and creatives.

All three are open-source fonts under the SIL Open Font License that Catervas ships with itself, so nothing is fetched from the internet when the dashboard opens.

## Logo

The mark is two separate, flat fragments with a clear gap between them: a large rounded square whose lower-right corner is cut away on a diagonal, and a small rounded square sitting in that corner. The large piece is Ink on light and Paper on dark. The small square, which is Cato, is always Catervas yellow. The word Catervas is set in Schibsted Grotesk Bold. The logo files below draw it with the letters as outlines; `node scripts/make-lockups.mjs` draws them again from the typeface.

| File | What it is |
| --- | --- |
| `logo-mark.svg` | The mark alone; the large piece takes the colour of the text around it |
| `mark-dark.svg` | The mark alone for dark pages, with no tile: the large piece in Paper and the small square in Catervas yellow, on a see-through background. Use it where the text colour cannot be passed in, such as a slide, a video or another site |
| `mark-on-white.svg`, `mark-on-dark.svg` | The mark on a Paper tile and on an Ink tile |
| `lockup.svg`, `lockup-light.svg` | Mark, divider and word, for dark and light pages |
| `lockup-horizontal.svg`, `lockup-horizontal-light.svg` | Mark and word side by side, for dark and light pages |

Never rotate, stretch, outline or shadow the mark, never change the gap, and never colour the small square in a program or workspace colour. The one exception: on light pages the small square has its thin dark amber edge, `#9A6600`, drawn inside the square so the gap stays the same. The light files here (`lockup-light.svg`, `lockup-horizontal-light.svg`, `mark-on-white.svg`) carry it; the dark ones do not need it.

## Movement

Movement is slow and soft, in the spirit of Anthropic's brand, and only when it means something: a story, such as two projects being kept apart, or a state, such as an agent thinking. Things ease in and out over a few seconds; nothing flashes or spins. Everything stops for a person whose device asks for less motion, and every picture still tells its story standing still. The dashboard keeps its short functional movements (120 to 280ms) for menus and pages, described in `packages/web/DESIGN.md`.

## Voice

If Catervas were a person, it would be a careful colleague who keeps each client's papers in their own folder, explains things in plain words and tells you straight away when something cannot be done.

**Plain-spoken**
- We are: everyday words, every term explained the first time, whole sentences.
- We are not: simplified until wrong, or chatty.
- Sounds like: "A repository is the folder of code kept on GitHub."
- Does not sound like: "Configure the MCP server's bearer token header."

**Calm**
- We are: short, one thing at a time; only what needs the person is loud.
- We are not: cold, or silent when something matters.
- Sounds like: "Nothing needs you."
- Does not sound like: "Supercharge your workflow with AI agents!"

**Honest about limits**
- We are: say what does not work and where a protection stops.
- We are not: hedging every sentence, or promising walls.
- Sounds like: "A much stronger wall than local mode, but not a perfect one."
- Does not sound like: "Your agents are completely sealed off."

**On the person's side**
- We are: say what will happen before it happens, and keep their things apart.
- We are not: alarming, or blaming.
- Sounds like: "It will wait for your answer before it changes anything."
- Does not sound like: "Something went wrong."

### How the tone changes by place

| Place | Tone | Example |
| --- | --- | --- |
| Website | Confident and concrete | "Each client, product or open source project gets a workspace of its own." |
| Empty screens | An invitation to act | "No jobs yet. Tell the workspace's agent what should happen and when." |
| Waiting on you | Brief and specific | "Acme's agent asks: may it send the invoice to the client?" |
| Errors | What happened and what to do | "Writer has no AI account yet. Sign it in once, then send your message again." |
| The guide | Patient, step by step, with the limits | "And here's the trap: agents on this computer are not separated from each other…" |

### Words

| Say | Instead of |
| --- | --- |
| project | product, product or client |
| workspace | room, group |
| agent program | harness, the AI it thinks with |
| connection (for visitors), connector (inside the product) | integration, plugin, MCP server |
| ready-made set | ecosystem |
| page | document |
| memory of the work | context |
| Waiting on you | inbox, approvals |
