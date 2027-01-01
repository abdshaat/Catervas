# The Catervas website

This folder is the public documentation at https://docs.catervas.com: its first page and the guide, for people and for AI agents. It is built with [VitePress](https://vitepress.dev) from the Markdown files here, and it is a static site, so there is no sign-in and nothing running behind it.

## Where things are

| Path | What it is |
| --- | --- |
| `index.md` | The first page, drawn by `.vitepress/theme/DocsHome.vue` |
| `guide/` | The user guide, one Markdown file per page |
| `.vitepress/config.mts` | The site's title, top bar and sidebar. A new guide page must be added to `SIDEBAR` here. Its `buildEnd` also writes each page as Markdown (`/guide/<page>.md`), `llms.txt` and `llms-full.txt`, in the sidebar's order |
| `.vitepress/theme/` | The look of the site, from the brand kit in `docs/brand` and the same as the dashboard's: a white page and Ink in a light theme and a dark one, Ink links with a line under them (Link blue only for the keyboard ring), an Ink main button, Schibsted Grotesk headings, and Geist and Geist Mono. `DocsHome.vue` draws the first page and `DocsSymbol.vue` its card symbols. `DocTop.vue` is the row at the top of every guide page (where the page sits, Copy page, View as Markdown, and the line for AI agents, hidden from sight). `SidebarFoot.vue` holds the links at the foot of the sidebar, `../icons.ts` the small symbols beside each page in the sidebar, and `brand.css` the colours and the sidebar in the shape of Linear's docs. |
| `public/` | Files served as they are, such as the logo |

## Working on it

From the root of the repository:

```bash
pnpm install
pnpm --filter @catervas/site dev
```

This serves the site at http://localhost:5173 and reloads it as you edit. To build it as it will be published:

```bash
pnpm --filter @catervas/site build
```

The build fails if one page links to another that does not exist. The same build runs in CI on every pull request.

## Writing the guide

Write for someone who has never used Catervas and has no training in programming. Use the words the dashboard uses, so a reader can find each button. Leave out the record of what has been tested and how; that is kept in the maintainers' own notes, not in the guide. When a change alters what a user sees or can do, update the matching page here in the same pull request.

Give each page a `description` of its own at its top, one sentence that says what the page helps a reader do. Search engines and AI assistants show it. The build fails when a page has none or repeats the description of another page. A `title` there is only for search engines and the browser tab, for a page whose heading is one short word.

## How it is hosted

Where the site is hosted, how its hosting is set up and how to connect it again are described in the private operations repository, `Catervas/catervas-ops`.
