---
name: Catervas dashboard
description: Every project gets its own agent. A quiet workbench where only what needs the person is loud.
colors:
  canvas: "#ffffff"
  sidebar: "#f7f7f5"
  surface: "#ffffff"
  raised: "#ffffff"
  active: "#ebebe8"
  input: "#ffffff"
  hover: "rgb(20 22 26 / 0.05)"
  line: "rgb(20 22 26 / 0.1)"
  line-mid: "#e3e3e0"
  line-strong: "#7a7e86"
  ink: "#14161a"
  ink-2: "#3a3e45"
  ink-3: "#575b63"
  primary: "#14161a"
  primary-hover: "#2c3038"
  primary-ink: "#f7f4ee"
  brand: "#ffc23d"
  focus: "#2450c8"
  run: "#169b66"
  run-soft: "#e1f6ec"
  run-ink: "#0b5c3b"
  wait: "#e0336e"
  wait-soft: "#ffe5ee"
  wait-ink: "#9c1846"
  work: "#1a86cf"
  work-soft: "#e0f1fc"
  work-ink: "#0a5687"
  idle-soft: "#efeae0"
  idle-ink: "#3a3e45"
  fail: "#d63a2e"
  fail-soft: "#fce6e3"
  fail-ink: "#9e2218"
  canvas-dark: "#121316"
  surface-dark: "#1d2024"
  raised-dark: "#202328"
  active-dark: "#262a30"
  input-dark: "#121316"
  hover-dark: "rgb(247 244 238 / 0.05)"
  line-dark: "rgb(247 244 238 / 0.08)"
  line-mid-dark: "#363b43"
  line-strong-dark: "#757b84"
  ink-dark: "#f7f4ee"
  ink-2-dark: "#c4c1ba"
  ink-3-dark: "#9a9ea6"
  primary-dark: "#f7f4ee"
  primary-hover-dark: "#ffffff"
  primary-ink-dark: "#14161a"
  focus-dark: "#7fa6ff"
  run-dark: "#2ecf9a"
  run-soft-dark: "#16302a"
  run-ink-dark: "#7fe3bf"
  wait-dark: "#ff5c8a"
  wait-soft-dark: "#3a1c27"
  wait-ink-dark: "#ffa3bd"
  work-dark: "#3fb6ff"
  work-soft-dark: "#162a39"
  work-ink-dark: "#93d4ff"
  idle-soft-dark: "#24282e"
  idle-ink-dark: "#c4c1ba"
  fail-dark: "#ff6b5e"
  fail-soft-dark: "#3a1f1c"
  fail-ink-dark: "#ffa89f"
  cato-claude: "#d97757"
  cato-codex: "#ffffff"
  cato-hermes: "#d0c3a8"
  cato-openclaw: "#c8322a"
  cato-goose: "#ffc23d"
  cato-other: "#c9c3b8"
  cato-edge: "#7a7262"
  brand-edge: "#9a6600"
  agent-mint: "#2ecf9a"
  agent-sky: "#3fb6ff"
  agent-lilac: "#9c7bff"
  agent-moss: "#5e8c1f"
  agent-plum: "#8e3b8f"
  agent-plum-dark: "#b76bb8"
typography:
  display:
    fontFamily: "Schibsted Grotesk Variable, Geist Variable, ui-sans-serif, sans-serif"
    fontSize: "52px"
    fontWeight: 700
    lineHeight: 1.02
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Schibsted Grotesk Variable, Geist Variable, ui-sans-serif, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: "32px"
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: "24px"
  body:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  body-strong:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.5
  label:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.5
  label-mono:
    fontFamily: "Geist Mono Variable, ui-monospace, monospace"
    fontSize: "11px"
    fontWeight: 500
    letterSpacing: "0.08em"
  mono:
    fontFamily: "Geist Mono Variable, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  focus: "4px"
  chip: "5px"
  md: "8px"
  lg: "12px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-ink}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-plain:
    backgroundColor: "{colors.active}"
    textColor: "{colors.ink}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-plain-hover:
    backgroundColor: "{colors.hover}"
  button-quiet:
    textColor: "{colors.ink-2}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-quiet-hover:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.ink}"
  button-danger:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fail-ink}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-danger-hover:
    backgroundColor: "{colors.fail-soft}"
  button-icon:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.md}"
    size: "32px"
  field:
    backgroundColor: "{colors.input}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "32px"
  row:
    textColor: "{colors.ink-2}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 8px"
    height: "32px"
  row-hover:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.ink}"
  row-active:
    backgroundColor: "{colors.active}"
    textColor: "{colors.ink}"
    typography: "{typography.body-strong}"
  menu-item:
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "32px"
  status-pill-wait:
    backgroundColor: "{colors.wait-soft}"
    textColor: "{colors.wait-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.chip}"
    padding: "0 6px"
    height: "20px"
  status-pill-run:
    backgroundColor: "{colors.run-soft}"
    textColor: "{colors.run-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.chip}"
    padding: "0 6px"
    height: "20px"
  status-pill-work:
    backgroundColor: "{colors.work-soft}"
    textColor: "{colors.work-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.chip}"
    padding: "0 6px"
    height: "20px"
  status-pill-fail:
    backgroundColor: "{colors.fail-soft}"
    textColor: "{colors.fail-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.chip}"
    padding: "0 6px"
    height: "20px"
  status-pill-idle:
    backgroundColor: "{colors.idle-soft}"
    textColor: "{colors.idle-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.chip}"
    padding: "0 6px"
    height: "20px"
  panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
  popover:
    backgroundColor: "{colors.raised}"
    rounded: "{rounded.lg}"
    padding: "4px"
  notice:
    backgroundColor: "{colors.wait-soft}"
    textColor: "{colors.wait-ink}"
    rounded: "{rounded.lg}"
  seal:
    description: "Cato: body in the program's colour, tuft in the agent's own colour"
    backgroundColor: "{colors.cato-claude}"
    rounded: "{rounded.md}"
    size: "28px"
  workspace-mark:
    backgroundColor: "{colors.active}"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.chip}"
    size: "20px"
  sidebar:
    backgroundColor: "{colors.surface}"
    width: "256px"
---

# Design System: Catervas dashboard

## Overview

**Creative North Star: "The Bright Workbench"**

Catervas is a calm workbench in the colours of the Catervas brand kit (`docs/brand/BRAND_KIT.md`), with the white page of 2026-11-25: a white page and panels, a slightly grey sidebar and Ink text. The words it uses for itself are the kit's one set: the headline "Every project gets its own agent." and the promise "Nothing from one project reaches another." The main action of a view is the strongest contrast on the page, an Ink button on light and a Paper button on dark. Colour beyond that tells a person something: which place or kind of thing they are looking at, which workspace something belongs to, which program an agent runs on, or what an agent is doing.

Density is that of a working tool: 13px body text, 32px rows and controls, a 256px sidebar tree, and panels on the canvas separated by hairlines rather than shadows. Light is the default. Dark is its partner, Ink with Paper text and the same roles. The person chooses Light, Dark or Match my computer, and a choice made before stays.

Each agent is shown by Cato, the Catervas character: the small square of the logo with two eyes. Cato's body takes the colour of the agent's program, and the tuft on its head the colour of the agent's workspace, so a person sees at a glance which AI is working and which project it works for. The name beside Cato does the rest.

**Key Characteristics:**
- A white page, a strong neutral main button, and colours for places, kinds of things and workspaces; states keep their own colours and always come with a word.
- Cato as every agent's seal: body for the program, tuft for the workspace.
- Four depth levels, never mixed: canvas, panel, popover, notice.
- One shadow token, used only for things floating over the page.
- Schibsted Grotesk for page headings and the wordmark, Geist for everything people read, Geist Mono for machine things.
- 8px controls, 12px panels, 5px chips.
- Attention travels upward: a waiting mark climbs from the agent to its folded workspace, the count on **Waiting on you** in the sidebar, a count on the agent's row, a dot on the workspace switcher when another workspace is waiting, and the browser tab.

## Colors

A neutral family of white, light greys and Ink carries the page on light, and Ink and Paper on dark. Places and kinds of things have colours, each workspace has its own, and states keep theirs and always come with a word. The values for the light theme are the plain keys in the frontmatter, and those for the dark theme are their `-dark` siblings. Cato's colours are the same in both.

### Primary
- **Main action** (`primary`): the fill of the one main button in a view ("New agent", the one-time yes to an agent's question), switches that are on, and checkboxes and radios. It is Ink with Paper text on light (16.5 to 1) and Paper with Ink text on dark, so the action a person most likely came for is always the strongest contrast on the page. Hover lightens it on light and brightens it on dark.
- **Catervas yellow** (`brand`, also kept as `sage` for older rules): Catervas's own colour, `#FFC23D`. The small square of the logo, Cato where no agent is involved, and the body of Cato, Catervas's own agent (the program Goose). It never carries text and is never used for a state.
- **Focus blue** (`focus`): the 2px focus outline and, mixed at 35%, text selection. `#2450C8` on light (6.3 to 1 on Paper) and `#7FA6FF` on dark.

### Neutral
- **Page** (`canvas`): the page behind everything. White on light since 2026-11-25, when the owner asked for the white page and slightly grey sidebar of Notion and Linear (it was Paper, `#F7F4EE`, before). On dark it is a near-black, `#121316` (since the redesign of 16 December 2026; Ink, `#14161A`, before).
- **Sidebar** (`sidebar`): the one sidebar, a slightly grey white, `#F7F7F5`, on light; one step lighter than the page on dark, `#17191C`. Inset areas (`sunken`), such as the conversation list and code, share it on light.
- **White** (`surface`): panels and the agent list. On dark it is a charcoal, `#1D2024`.
- **Raised** (`raised`): popovers and menus. White on light, one step lighter than the panels on dark.
- **Active** (`active`): the open row in the sidebar, the selected segment of a toggle, the fill of plain buttons and workspace tiles. A neutral light grey, `#EBEBE8`, on light.
- **Hover Veil** (`hover`): a 5% Ink overlay on light and a 5% Paper overlay on dark, so hover works on any surface it lands on.
- **Hairline** (`line`): the 1px border of panels and popovers and the dividers between rows.
- **Stone Rule** (`line-mid`): borders of plain buttons and workspace tiles, and the scroll bar.
- **Field Rule** (`line-strong`): the border of text fields, strong enough to read at 3 to 1.
- **Ink, Ink 2, Slate** (`ink`, `ink-2`, `ink-3`): main text, secondary text, and quiet text (section headings, counts, placeholders, icons in rows). Ink 2 and Slate are measured at 4.5 to 1 or better on every surface.

### Secondary
- **Waiting Pink** (`wait`, `wait-soft`, `wait-ink`): an agent waiting for the person. The mark, the pill, the Waiting on you count and the level-3 notice. Pink is the brand's colour for a moment that needs a person, as Cato's question bubble is pink.
- **Working Sky** (`work`, …): an agent busy with a task.
- **Ready Mint** (`run`, …): a running agent with nothing to do.
- **Problem Red** (`fail`, …): an agent stopped with a problem, and every destructive action.
- **Idle Stone** (`idle-soft`, `idle-ink`): stopped, starting and stopping.

Each state has three shades: the bare colour for small marks, a soft tint for pill backgrounds, and an ink shade for text on that tint.

### Cato's colours
- **Program colours** (`cato-…`): Cato's body. Cato (the program Goose) Catervas yellow `#FFC23D`, because Cato is Catervas's own agent, Claude Code `#D97757`, Codex `#FFFFFF`, Hermes stone `#D0C3A8`, OpenClaw deep red `#C8322A`, and a quiet grey `#C9C3B8` for a program without a colour of its own. Codex and Hermes differ 1.7 to 1 in brightness, and Claude Code and OpenClaw 1.7 to 1, so they stay apart even for people who see little colour.
- **Cato's edge** (`cato-edge`): on light, every Cato has an Umber `#7A7262` edge around its body and tuft, at least about 1.2px wide at small sizes. It stands out 4.3 to 1 from Paper and 4.8 from White, which the bright body and tuft colours alone do not reach. On dark there is no edge.
- **The program's name** is the label of every agent's Cato (`Seal` in `src/ui.tsx`): it shows when the pointer rests on the Cato and screen readers read it, so colour never carries the meaning alone.
- **Agent colours** (`agent-…`): Cato's tuft until workspace colours. The brand now gives the tuft the workspace's colour (see Workspace colours below). Mint, Sky, Lilac, Moss and Plum. Moss and Plum replaced Lime and Pink on 2026-11-17 because Lime was too close to Mint and Pink to the waiting pink. Plum is lightened to `#B76BB8` on dark. `agentColours` in `src/cato.ts` gives each agent one: the agent's id says which it would like, and in each workspace the agents are taken in the order they were made, so an agent whose colour is already taken there gets the next free one.

### The colours of kinds of things
Each kind of thing a workspace keeps has a symbol in its own colour, as on the website, wherever it appears: the sidebar's rows and its tree of pages, the workspace's lists and their panel headings, Recent files, the command bar, page headers, pickers and the menus and buttons that make one. One thing never shows in two colours (owner, 2026-12-06): a page symbol is blue wherever it stands for a page, and a job or a card shows the Schedule or Board symbol of the sidebar. `test/symbolColours.test.ts` refuses a grey symbol of a kind of thing. Pages are blue (`kind-document`), spreadsheets green (`kind-spreadsheet`), whiteboards orange (`kind-whiteboard`, the orange of the former Whiteboards place, owner 2026-12-07), and folders amber (`kind-folder`). Connectors are a magenta plug (`ConnectorsSymbol`) and skills a teal open book (`SkillsSymbol`), drawn in `src/placeSymbols.tsx` in the style of the place symbols (owner, 2026-12-07), and GitHub is always its logo (`GitHubMark`). The sections of an agent's settings each have a symbol of their own in the same style (owner, 2026-12-07): Details a blue circle with an i, General a lime gear, Instructions a violet clipboard, Access the magenta plug, Agent program orange sliders, Safety a green shield with a tick and Manage two indigo cards. No two sections next to each other share a hue; `test/placeSymbols.test.ts` checks it. On light, green, orange and amber are a shade deeper than the website first had them, so that every symbol reads at 3 to 1 on a panel; the dark theme has brighter partners. The classes are in `src/itemIcon.ts`.

### Workspace colours
Each workspace gets one of eight deep colours, handed out in turn as workspaces are made, in this order: Teal `#007F8A`, Violet `#7951CA`, Moss `#5B7F1D`, Plum `#973787`, Indigo `#3550B3`, Ochre `#9B690B`, Slate `#52657A` and Clay `#93573B`. Two workspaces share a colour only after the eighth. Letters on them are always white, which measures between 4.7 and 7.1 to 1. Each also has a very pale tint for backgrounds. The colour shows on the workspace's tile (in the sidebar, the switcher and on Home), and on Cato's tuft, while Cato's body keeps showing the agent program. Yellow is never a workspace colour. The eight are darker than the bright state colours and far in hue from the program colours; Clay, the closest to Claude Code's orange, is handed out last. The full rule is in `docs/brand/BRAND_KIT.md`.

### Named Rules
**The Colour Rule.** Places and kinds of things have colours: the places in the sidebar have coloured symbols, each kind of thing a workspace keeps has a symbol in its own colour, and each workspace has its own colour. Program colours are only for Cato's body. States keep their own colours, used only for states and destructive actions, and a state always comes with a word or a shape. Catervas yellow is only for Catervas itself and for Cato, its own agent. Tabs, headings and the open row stay neutral.

**The Strongest Contrast Rule.** The main action of a view is the strongest contrast on the page, never a bright colour, so that the bright colours can keep their meanings.

## Typography

**Display Font:** Schibsted Grotesk Variable (with Geist Variable, ui-sans-serif), from `@fontsource-variable/schibsted-grotesk`
**Body Font:** Geist Variable (with ui-sans-serif, system-ui)
**Label/Mono Font:** Geist Mono Variable (with ui-monospace), weights 400 and 500

**Character:** a sturdy, plain face for page headings and the wordmark, close to a newspaper's headings, one neutral sans for everything a person reads, and a mono for anything a machine produced or expects: commands and codes. Every first-level heading is set in Schibsted Grotesk automatically, tightened to -0.02em. Schibsted Grotesk replaced Space Grotesk on 2026-12-01. Catervas no longer carries Space Grotesk. All three typefaces are under the SIL Open Font License and ship with Catervas.

### Hierarchy
- **Display** (700, 40px on phones and 52px from 768px up, 1.02 line, -0.02em): the headline of the first-run screen, "Every project gets its own agent." Full-page notices use the same face bold at 28px.
- **Headline** (600, 22px, 32px line, -0.02em): the title of a top-level page (Home, Waiting on you, a page). A workspace page title is 20px and an agent's name in its own header is 18px, both in the display face.
- **Title** (600, 16px, 24px line, Geist): the header of a side sheet such as an agent's Settings.
- **Body** (400, 13px, 1.5): all running text, rows, menus, fields.
- **Body strong** (500, 13px): agent names in lists, button labels, the open row.
- **Label** (500, 12px, sentence case, `ink-3`): sidebar section headings ("Workspaces"), command-bar sections, column headings, counts, status pills.
- **Mono label** (500, 11px, 0.08em, uppercase, Geist Mono, `ink-3`): the style for short machine-like metadata, as the brand kit labels its own sections and tool chips. It is defined in the stylesheet, but no screen uses it yet.
- **Mono** (400 or 500): code, commands, sign-in and pairing codes (pairing codes may be large and widely tracked so they can be read aloud).

### Named Rules
**The Sentence-Case Rule.** Every heading, button and section name is in sentence case. Tracked capitals belong only to short machine-like metadata set in Geist Mono.

## Layout

The desktop shows one workspace at a time (the owner's layout of 2026-11-22). Since the redesign of 16 December 2026 (design system "Catervas dashboard" in the Design System app) there is one **sidebar**, 248px, on the `sidebar` grey with a hairline at its right, and no dark rail or top bar. From top to bottom: the workspace switcher (tile, name, arrow; a pink dot when another workspace is waiting; its menu lists the workspaces with their waiting counts, the agents in no workspace, New workspace and Workspace settings) beside the button that hides the sidebar; Search with Ctrl K, which opens the command bar, and New thread (called New chat until 19 December 2026); the places Home, Waiting on you (pink count of unsettled threads and notices from Catervas), Settled (a green check mark, the workspace's finished threads, since 19 December 2026), Artifacts (a blue dot when pages changed; since 20 December 2026, owner, no arrow and no tree under it: every page and design system opens from the Artifacts place, and the row stays lit while one of them or the Deleted list is open) and Schedule (job count), each a 30px row with a 16px coloured symbol; the **Agents**, each a row with its Cato, a pink count of its questions or a slowly beating blue dot while it works, a grey name when stopped; and at the foot First steps, Library, Settings and the person's row, whose menu holds the theme, Voice typing and Sign out. Settings take over the sidebar with Back at the top: the workspace's General, Goal, Context, Members, Shared access, Spending and Activity, then under "Catervas" Appearance, Accounts, Loops, Backups, Setup check, Voice typing and Discord. A place the host does not offer is left out. While an agent is open, its conversations stand in a **second sidebar**, 240px, to the right of the first, on the same grey with a hairline at its right (owner, 19 December 2026; `ConversationSidebar.tsx`): the agent's Cato and name with New chat and a button that hides the column, a search box, then **Working now** and the rest under day headings, as in the conversation menu, with the newest 20 until Show older. It shows from 1024px; below that the open agent lists its five newest conversations under its row, as before. It hides with the sidebar, and a press on the agent shows it again after the person hid it. Every screen has a 48px header: the trail "workspace › place" and the place's actions; an agent's header holds its Cato, name, state pill, the open conversation with its menu, its tabs as small icons with words from 1280px, and Start or Stop. The Progress panel beside a chat is 384px wide until the person drags its left edge (owner, 19 December 2026; `chatPanelWidth.ts`): from 288 to 720px, never leaving the chat less than 420px, with a 2px line in the focus colour while it moves, arrow keys on the edge, a double press back to 384px, and the width remembered by the browser. The conversation menu is a 360px popover with a search box, **Working now** and then the rest under day headings, in the manner of Linear's chat menu. Reading columns (Home, chat, pages, Settings) are 720px wide. The sidebar can be hidden; a button at the top left brings it back, and headers (class `page-bar`) make room for it.

Page content is padded 16px on phones and 24px from 768px up; page headers sit 20px from the top. The spacing rhythm is 4, 8, 12, 16 and 24px, with gaps of 6 to 10px inside rows. Heights carry the density: 20px pills and tiles, 28px dense buttons and toggle segments, 32px rows, fields and buttons, 36px section headings and command results, 44px agent rows on Home.

Below 768px the sidebar becomes a full screen of its own, shown in place of the page, and the page offers a button to open it. Below 640px every icon-only control grows to a 44px hit area. Hover-only actions (Start, Stop, "⋯" on a row) are always visible on devices without hover.

## Elevation & Depth

Depth is tonal first. The canvas is level 0; panels and the sidebar are level 1, a lighter surface with a hairline border and no shadow; popovers, menus, the command bar, the agent Settings sheet and the conversations menu are level 2, the only things with a shadow; a notice that must be seen first is level 3, a tinted pink band with a pink border. Modal layers dim the page behind with a black veil.

### Shadow Vocabulary
- **Pop** (dark: `0 10px 28px rgb(0 0 0 / 0.55), 0 1px 3px rgb(0 0 0 / 0.45)`; light: `0 8px 24px rgb(12 14 16 / 0.14), 0 1px 3px rgb(12 14 16 / 0.1)`): every floating layer, and nothing else.

### Named Rules
**The Four Layers Rule.** Canvas, panel, popover, notice. A panel never gets a shadow, a popover always does, and layers are not stacked into new in-between levels.

## Shapes

Corners are gently rounded and fixed by role: 8px for every control (buttons, fields, rows, menu items, toggles), 12px for panels, popovers, notices and the command bar, 5px for small chips (status pills, workspace tiles), and full circles only for the small waiting dots. The focus outline takes a 4px corner. Borders are 1px; the one thicker line is the 2px rule on a quoted passage in chat.

The logo mark is two separate flat fragments with a clear gap between them: a large rounded square whose lower-right corner is cut away on a 45-degree diagonal, and a small rounded square sitting detached in that corner. It is square and flat. The large fragment is Ink on light and Paper on dark; the small square, which is Cato, is always Catervas yellow. It is never redrawn. Beside it the word Catervas is set in Schibsted Grotesk Bold; the full lockup adds a thin Steel divider between the two.

## Components

### Buttons
A four-step ladder, used the same way on every screen.
- **Shape:** gently rounded (8px), 32px tall, 28px in dense rows; icon-only buttons are 32px square, 44px on a phone.
- **Primary:** Ink fill with Paper text on light (Paper fill with Ink text on dark), for the one main action of a view or panel.
- **Plain:** active-graphite fill with a Steel border, for ordinary actions beside the primary.
- **Quiet:** no fill, `ink-2` text, for low-weight actions in rows, headers and menus.
- **Danger:** surface fill, a half-strength red border and red ink; it fills with the soft red on hover.
- **Hover / Focus:** colour transitions only; focus is the global 2px blue outline 2px off the edge.
- **Confirm:** a destructive action asks first. The button is replaced by a short question, a quiet Cancel and a danger button with the exact action; it returns by itself after 8 seconds or on Escape.

### Status marks and pills
- **Mark:** a 13px shape in the state's own colour, so the state never rests on colour alone: a filled circle is ready, a turning circle is working, a clock is waiting, a triangle is a problem, an empty circle is stopped. Working, starting and stopping pulse.
- **Pill:** the state word on its soft tint, 20px tall, 5px corners, 12px medium. Used as the heading of each state group on Home and beside an agent's name in its header.
- **Where each appears:** the sidebar tree shows the mark alone beside the agent (its name and state are read aloud); Home rows show mark and word; group headings show the pill.

### Cards / Containers
- **Corner Style:** 12px.
- **Background:** `surface` on the canvas.
- **Shadow Strategy:** none (level 1).
- **Border:** 1px hairline; rows inside are divided by hairlines too.
- **Internal Padding:** 16px horizontally for list rows and titles, so every row in a panel lines up; 16px by 20px for an empty note.

### Inputs / Fields
- **Style:** 32px tall, 8px corners, a `line-strong` border on the input fill, 10px side padding, `ink-3` placeholder.
- **Focus:** a 2px blue outline flush with the border, and the border takes the focus colour.
- **Disabled:** half opacity. Checkboxes, radios and switches that are on take the primary colour.

### Navigation
- **Sidebar rows:** 32px, 8px corners, an icon or seal, `ink-2` text. Hover lays the veil and lifts the text to `ink`; the open place sits on an active-graphite pill in `ink` medium.
- **Tree:** workspaces open and fold with a chevron; agents come first, then documents and spreadsheets, indented under their workspace.
- **Search:** a field-shaped button on the canvas showing "Search" and the shortcut; it opens the command bar.
- **Segmented toggle:** a 1px hairline frame with 28px segments; the chosen one sits on the active fill.

### Menus and the command bar
- **Menu:** a level-2 popover with 4px padding; 32px items with a quiet icon, the label and an optional shortcut in 11px `ink-3`. Destructive items use red ink. Every item in the product has a "⋯" button (an icon, never a typed character) that opens its menu, and right-click opens the same menu.
- **Command bar:** a 560px level-2 panel 12vh from the top with a 48px search line, results in 36px rows grouped under label-style section names.

### An agent's page uses Catervas's colours
An agent's own page has the same colours as every other page, in both themes. From 2026-11-14 to 2026-11-25 it took the look of the program behind it (a cream page and terracotta button for Claude Code, charcoal for Codex, stone for Hermes, a red tint for OpenClaw), through a `data-harness` attribute that redefined the colour roles. The owner asked on 2026-11-25 for the agent's page to match the rest of the site once the light theme turned white, so the attribute and its colour rules are gone. The program still shows as a small chip with its mark and name beside the agent's state, and in the colour of its Cato.

### Dashboard panels
Home and a workspace's Overview are built from titled panels (`Panel` in `src/Dashboard.tsx`), never from tiles of big numbers.
- **Panel:** a level-1 panel with a 44px title row: a quiet 14px icon, the title in 13px semibold `ink`, an optional count in 12px `ink-3`, and at most one quiet action on the right. Rows inside are divided by hairlines, 16px from the sides. An optional footer line in 12px `ink-3` with an info icon carries small print. A caveat that changes how the panel should be read (such as "Catervas does not run jobs yet") is not small print: it goes first, under the title, in `ink-2`.
- **Empty panel:** one or two plain sentences in `ink-2` that say what will appear and how to make it appear, with at most one plain button.
- **Layout:** a main column and a 300 to 340px side column, chosen by the width of the page area itself (a container query), not the window, so hiding the sidebar widens the page correctly. Below that width the side panels sit two abreast, then stack.
- **A workspace's Home (Overview):** since 2026-11-22, cards in the owner's order (Waiting on you, Agents, Recent chats, Pages and files, Coming up on the schedule, Shared access) in a grid of three from a 72rem page area, two from 48rem, then one, chosen by the page area's width. Waiting on you shows the first three questions with their answer buttons (dense) and "See all". Agent rows there use the compact columns, so the name keeps its room in a third of the page. **Customise** (a quiet button above the grid) opens a menu: the cards on Home with a check, a press takes one off; the cards off Home under "Add a card". The choice is kept in the browser (`catervas.home.hidden`) for every workspace. A seventh card, **Pinned**, lists pages and files pinned from their "⋯" menu (Pin to Home) and links added with "Pin a link" (web addresses only), kept per workspace in the browser (`catervas.pins.<id>`); a pin's unpin mark shows on hover or focus.
- **List tab:** beside Board, the same cards as a table grouped by column (a `sunken` group row with the column's name and count), with fixed columns Card, Given to (seal or person mark), Status (the agent's state pill), Labels (neutral chips) and Due (red `fail-ink` once past). Card, Given to and Due headings order every group, a second press goes back to the board's order. A row opens the card panel, as on the board.
- **Needs you:** a level-3 notice at the top of Home, only when an agent is waiting or stopped with a problem: one line per item on a translucent surface, each with a plain Answer or Look button. When every item is a problem, the notice takes the problem tint, border and triangle instead of waiting's pink and clock; in a mixed list each problem row carries its own red triangle beside the seal.

### State bar
A 6px bar split in proportion between the states present, 3px gaps between segments, rounded ends, in each state's bare colour (Stopped uses `line-strong`). Beneath it, each state present as a 2px-cornered swatch, its count in `ink` medium and its word in `ink-2`, so the bar's colours only repeat what the words say. It heads the agent list on Home, and on a workspace's Overview only when the workspace has more than four agents, because below that the rows already say the same thing.

### Jobs table
Every workflow of a workspace, under one line in `ink-2` that says first, before any time or status, that Catervas checks jobs but does not run them yet, with the computer's time zone. Then four columns, headed Job, Schedule, Agent and Drawing: the name in medium with its steps and needed connectors beneath in `ink-3` (or, when something is missing, the first problem in `fail-ink` and how many more); the schedule in words with "Would wake" and its time in tabular figures beneath; the agent as a 20px seal and name, or "No agent chosen"; and a pill. A finished drawing reads "Complete" on the neutral `idle-soft` tint, never the mint of a running agent, because complete means only that nothing is missing; otherwise "N to fix" on the problem tint. Each row is one button in a list (not ARIA table rows) whose name reads the whole row aloud, and it opens the whiteboard. Below 768px the column names hide and each row becomes a small grid: name and pill on the first line, then the schedule, then the agent. Home's narrower "Job schedule" list keeps a time column (day in 11px `ink-3` over the time in 13px medium), the name, its workspace and agent, and a quiet `ink-3` check or a red triangle, under the same "does not run yet" line.

### Board of cards
A workspace's board (`src/Kanban.tsx`), in the usual shape of a board of cards and the colours of the brand kit; the research is in the workspace document "Board: design".
- **Columns:** 272px wide, 12px apart, on a 4% Ink tint of the canvas with 12px corners and 8px padding, side by side in a row that scrolls sideways. The heading is the name in 13px semibold, the count in 12px `ink-3`, a quiet "+" that adds a card at the top and a "⋯" with Rename, Move left, Move right and Delete column. An "Add card" line sits at the foot. Headings stay neutral, because the brand kit gives no colour that job.
- **Cards:** panels with a hairline border and 12px corners, 12px padding, 8px apart; the border darkens on hover, with no shadow. Top to bottom: labels as 20px quiet chips (`active` fill, 11px `ink-2`), the title in 13px medium, then who it is given to (the agent's 20px Cato, name and status mark, or a "You" tile), the due day (red `fail-ink` once passed) and the comment count. The whole card is one button that opens it; a "⋯" in its corner moves or deletes it.
- **Dragging:** the dragged card stays in place at 40% opacity, and a 3px line in the focus colour shows where it would land. A move shows at once and is replaced by Catervas's answer.
- **Moving without dragging:** a card's "⋯" offers Move to each other column, Move to the top and Move to the bottom; Alt and an arrow key moves a focused card; the opened card's column picker moves it too. These are the phone's way to move a card.
- **The opened card:** a 460px panel from the right over a 20% black veil, the pop shadow, a 19px display title, a two-column list of column, given to, due and labels, a note with the agent's state and "Open conversation" when the card is an agent's, the description, and the comments, oldest first, each with its author's Cato or "You".
- **Empty board:** a panel above the columns with Catervas's yellow Cato at 56px, breathing, a line on what a board is for and a primary "Add a card".
- **Phone:** columns are 82% of the screen wide and snap into place as the row is swiped; the "⋯" on every card is always shown.

### Agent seal (signature)
Cato, drawn by `Seal` and `Cato` in `src/ui.tsx`: a rounded square body in the agent program's colour, two upright Ink eyes, and the logo's slanted fragment as a tuft in the agent's own colour. It appears at 16 to 30px beside the agent's name in the tree, on Home, in headers and in chat, and still. At the start of an empty conversation it is 64px and alive: it breathes slowly, blinks now and then and its tuft sways, all of which stops for people who ask for less motion. The first-run screen shows one Cato for each program, so the colours mean something from the start.

### Workspace tile
The workspace's first letter, semibold sans at half the tile's size, in white on the workspace's own colour (see Workspace colours), with 5px corners: 18 to 22px in rows, 32px on the workspace page. It differs from a seal by its smaller corner and its single sans letter, and it always sits beside the workspace's name.

### Waiting dot (signature)
An 8px pink circle on the corner of a folded workspace or a tile in the hidden sidebar's strip, ringed in the panel colour so it reads on any tile. With the Waiting on you count, it is how waiting travels up.

## Do's and Don'ts

### Do:
- **Do** keep one primary button per view or panel, and make it the action the person most likely came for.
- **Do** show every state as a shape or a word, never as a colour alone.
- **Do** reference colours by role (`ink-2`, `surface`, `wait-soft`); the light theme swaps every role's value on the page's theme attribute, so a surface built on roles works in both themes. The `-light` keys record those swapped values.
- **Do** keep motion short and functional, using the three speeds (120, 180 and 280ms) and two curves (`--ease-out` for arriving and answering a press, `--ease-move` for sliding from one place to another) set in `@theme`. Menus, questions and the command bar arrive in 140ms with a 4px lift, and the command bar fades out the same way. The settings sheet slides 24px in from the right and back out before it closes. Pages and tabs fade in over 200ms. The pill behind the chosen tab or choice slides to the new one. Dashboard panels rise 6px into place one after another, 40ms apart. Chat messages rise into place as they arrive, and folded lists and details unroll downwards. Waiting marks grow in, the parts of the state bar change size smoothly, buttons sink to 97% while held, and the theme cross-fades. The logo's two fragments arrive one after the other on the first screen. Cato breathes and blinks only where it is shown large on its own, over 3.6 and 5 seconds, which is the brand's slow, soft movement rather than the short functional one. All of it switches off for people who ask for less motion, except colour fades on hover.
- **Do** fade pages and tabs, never slide them. The whiteboard and the terminal measure where they sit, and a page that moves while they measure draws them in the wrong place. For the same reason an entrance holds only its first frame (`backwards`), never its last: a held transform would keep fixed menus inside it positioned against the panel instead of the window.
- **Do** give every icon-only control a name and a hit area of 32px, 44px on a phone.
- **Do** show every agent with its Cato beside its name; the body says which program it runs on and the tuft which agent it is.

### Don't:
- **Don't** give a colour to tabs, headings or the open row, and don't use a state colour for anything but a state or a destructive action.
- **Don't** give Cato a body colour other than its program's, or a tuft colour other than its workspace's. Never make a workspace yellow.
- **Don't** put a shadow on a panel, a row or a button; the pop shadow is for floating layers only.
- **Don't** add a colour accent, a shadow or an outline to the logo mark, and don't stretch, rotate or redraw it; the small square is always Catervas yellow. The one exception is the thin dark amber edge (`brand-edge`, `#9A6600`) drawn inside the small square on light pages, so that it stands out 4.5 to 1 from Paper; it is not drawn on dark.
- **Don't** put small uppercase tracked labels above headings inside the app; section names are 12px sentence case in `ink-3`. The first-run screen no longer opens with the `Eyebrow` pill either: since the brand change of 1 December 2026 its headline stands alone.
- **Don't** let "Always allow" look like the default; only the one-time yes is primary.

## Voice

The words on every screen follow the voice guide in `docs/brand/BRAND_KIT.md`: plain-spoken, calm, honest about limits and on the person's side, with its table of words (project, workspace, agent program, ready-made set, page, Waiting on you).
