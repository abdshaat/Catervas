---
title: "Artifacts: pages, sheets, whiteboards and design systems"
description: How to make, find, share, export and restore the pages, sheets, whiteboards and design systems that you and your agents work on in a workspace.
---

# Artifacts

An artifact is something that you or an agent makes in a workspace. Catervas has four kinds of artifact.

- A **page** holds writing, such as notes, a plan, a report or a checklist.
- A **sheet** holds rows of data that you and agents can edit and export to Excel.
- A **whiteboard** shows the parts of a system and the connections between them.
- A **design system** holds the colours, type and parts of a product. The [Design systems](/guide/design-system) page tells how it works.

You and every agent in the workspace see the same artifacts. So an agent can write you a report, keep a list up to date for you, or read the notes that you left it.

## The Artifacts place

Press **Artifacts** in the sidebar. The Artifacts place opens and shows every page, sheet, whiteboard and design system of the workspace on one screen. From the top, it shows these parts:

- the **chips** **All**, **Documents**, **Sheets**, **Whiteboards** and **Design systems**, each with a count
- the box **Find an artifact**
- **Pinned**, with the artifacts that you pinned, as cards
- **Recent**, with the six artifacts changed most recently, as cards
- the full list of artifacts, newest change first.

The Artifacts place calls a page a **document**. A chip shows only artifacts of its kind. **All** shows all four kinds. To find an artifact, type in **Find an artifact**. The box finds an artifact by its name or by the names of the artifacts that it sits inside. While you type, the cards go away, and the list shows each artifact that matches. The count on each chip then says how many artifacts of that kind match.

Each card has a small picture of what the artifact holds. A page shows its first lines. A whiteboard shows a small copy of the diagram. A design system shows its first five colours, and "Aa" in its first font. Under the picture, a card shows the artifact's name and its kind. For a page, it also shows who changed it last. Last, it shows when the artifact changed.

To pin an artifact, point at its card or its row and press its pin mark. You can also ask an agent to pin it. The artifact then shows under **Pinned** and on the workspace's Home, for everyone in the workspace. A blue dot marks a page that someone else changed since you last opened it.

Each card and each row also has a **⋯** menu. Use it to open, rename, pin, move, export or delete the artifact, or to make a new page inside it.

You can also open an artifact from search or from a card in a conversation. The sidebar does not list the pages, sheets, whiteboards and design systems one by one. While an artifact is open, the **Artifacts** row of the sidebar stays marked, so you can press it to go back.

### Making an artifact

Press **New artifact** at the top right of the Artifacts place. A menu opens with these choices:

- **Document** makes a page at the end of the top level, and opens it. The cursor is in the empty title.
- **Sheet** opens an empty grid named "Untitled".
- **Whiteboard** opens a blank canvas. You can also choose an example to edit.
- **Design system** makes an empty design system, and opens it.
- **Ask an agent to make one** opens a new chat with the workspace's agent. Tell the agent what you need.

You can also point at **Artifacts** in the sidebar and press its **+**. This makes a new page, with the cursor in the empty title.

### The Deleted list

Press **Deleted** at the top right of the Artifacts place. The **Deleted** list opens, with each page, sheet, whiteboard and design system that someone deleted. The number beside **Deleted** says how many there are.

While an artifact is open, your agents stay in the sidebar beside it. To go back to an agent, press its name.

## Whiteboards

A whiteboard lets you plan a system before you build it. You and the agents in the workspace can edit the same diagram.

### Draw a system

1. Open **Artifacts**.
2. Choose **New artifact**, then **Whiteboard**.
3. Click the title to name the whiteboard.
4. Choose **Component** and search for a part, such as a browser, a service or a database.
5. Click the part to add it, or drag it to a place on the canvas.
6. Select a part and choose **Connect from here**.
7. Select the destination.
8. Select the arrow and choose **Label arrow**. Enter an action, such as `GET /books`.

You can also start from **Web app** or **Image uploads** on an empty whiteboard. Each part and arrow in an example works like one that you draw.

If no component matches your search, press Enter to use the name for a custom part.

Double-click a part or an arrow to change its text. You can also select it and press Enter. To connect two parts in one move, drag from a dot on the first part to the second part. The arrows follow the parts when you move them.

Choose **Frame** and drag around a group to name a region. Move the frame to move everything inside it. To select several parts, hold Shift and click them, or hold Shift and drag a box. You can align, duplicate or delete the selection. To sketch an idea, choose **Pen**. For an explanation, add a **Note** or use **Text**.

### Follow a request

Select an arrow to highlight both ends and see the full action. Choose **Trace connections** or press **T**. **From** and **To** show the connections at either end. Choose an outgoing or incoming arrow to follow it. Find a specific part or action through **Find in whiteboard**.

To change a path, select the arrow and drag its round handle. **Automatic path** removes your bend. Use **Reverse arrow** to change direction.

Drag an empty area to move the view. On a touch screen, pinch to zoom. Use **Fit** or press **0** to see the whole system. On a paired phone you can read the diagram and follow connections. Edit the whiteboard on the main computer.

### Save, restore and export

Catervas saves edits as versions. A change of view makes no version. Use **Undo** and **Redo** for recent edits. To return to an earlier version, open **Versions**, select the version and confirm the restore. The other versions stay in the list.

If a save fails, keep the tab open. Choose **Retry** when the connection returns. If another edit arrives first, choose **Compare saved drawing**. Choose **Show my draft**, then **Save draft as copy** to keep both drawings. **Use saved drawing** discards your local draft.

Choose **Export** for a drawing in SVG format. You can open the file in a browser. You can also ask an agent for an SVG file in chat. The editable whiteboard stays in Artifacts.

Each whiteboard holds up to 500 parts, 1,000 arrows and 500 pen strokes. The limits are 50,000 pen points and 8 MB in all.

## Sheets

Choose **New artifact** and then **Sheet**. Click the title to rename the sheet. You can also ask an agent to make a sheet. For example, ask for a list of suppliers, their prices and the date of each quote.

A new sheet shows 25 rows and 25 columns. Unused space at the edges does not count toward the saved size or the Excel export.

1. Select any cell from **A1** to **Y25** and type a value.
2. Paste a block to fill several cells. The grid expands past Y25 if necessary.
3. Double-click a cell or press **Enter** to edit it. Press **Escape** to cancel. If the cell contains several lines, **Enter** keeps the line breaks.
4. Use **Tab** or the arrow keys to move. Hold **Shift** and press an arrow key to extend the selection.

Use the menu beside a column name to rename it or choose text, number, date, checkbox or choice. If Catervas refuses a column name, correct it in the open form. Click a column name to sort. Click again to reverse the order and once more to clear the sort. Drag the edge of a column to change its width. Use **Filter rows** to show only rows that contain a word or value. These views do not change the stored row order. If a paste needs more rows than the filter shows, clear the filter first.

An agent can fill or clear a range, change column settings and move rows or columns. Cell addresses follow the saved order, even after you sort or filter the view. For example, ask the agent to update one price without a change to the other quotes. Catervas saves each edit. **Versions** lets you restore an earlier copy without loss of later versions.

If another edit reaches Catervas first, choose **Compare saved sheet**. Copy any cells you need from your draft before you choose **Use saved sheet**. If the connection fails, keep the sheet open and press **Retry** after the connection returns.

Press **← Artifacts** beside the sheet title to return to the list. Catervas keeps your search, selected kind and scroll position when you open a sheet from that list.

### Export to Excel

Press **Export to Excel** after the sheet says **Saved**, or ask an agent for an Excel download in chat. The `.xlsx` file includes all rows in their saved order, even when a filter hides some rows. Excel receives numbers, dates and checkboxes as values. Text stays text, even if it starts with `=`. Use text for codes such as `0012`.

Each sheet holds one table, up to 100 columns, 50,000 rows and 8 MB. Sheets do not calculate formulas or import workbooks.

## Pages

A page is a written document. Ask an agent for a document, report or checklist and it makes a page.

This is the default behaviour. An agent makes the page here, not as a file in its project or in another service, unless you ask for that. Agents write pages in the plain way that Catervas asks for. That way puts the main point first, explains every technical term, and uses whole sentences.

### Making a page

To make a page, press **New artifact** and choose **Document**. You can also point at **Artifacts** in the sidebar and press its **+**. Catervas makes a page at the end of the top level, and opens it. To put it in a different place, choose **Move to…** in its **⋯** menu.

Catervas saves everything a moment after you stop typing. The thin bar at the top of a page says who changed it last and whether Catervas saved your latest change.

A page opens with its emoji, large, above its title, and the text below. To rename a page, click its title, type the new name and press Enter. Enter saves the name and moves the cursor to the start of the text. Catervas also saves the name when you stop typing for a moment, and when you close or reload the page. Escape brings back the name from before you started to type. An empty title keeps the old name.

After you make a page, the cursor is in its empty title, so you can type at once. Type the name, press Enter, and type the text. A page without a name shows "Untitled" in gray.

If the page cannot reach Catervas, the page says **Not saved** and tries again every few seconds by itself. Catervas can also refuse what is on the page, for example because the page is too large. Then a red line across the top says why. Catervas saves nothing that you change until you correct or undo the problem. Your browser asks you before you close the tab.

### Writing on a page

A page looks and works like a page in Notion. Type **/** to add a heading, a list, a checklist, a table, a quote or a block of code. Each block has a handle at its left, which you drag to move the block. When you select text, a small bar shows for bold, italic, links and colour.

### Checklists

Type **/checklist**, **/todo** or **/task** and press **Enter** to start a checklist. Each line gets a box, and **Enter** starts the next item. Click a box to tick the item as done. Then a line goes through the item, and the page keeps the tick.

Agents can use checklists too. Ask an agent for a checklist on a page, and it writes one for you to tick. An agent also reads which items you ticked, and it can tick items itself as it finishes them.

A page widens to fit your screen by itself. On a laptop or a large monitor, it uses most of the space beside the sidebar. It stops at a width that is still comfortable to read. On a phone, it fills the screen.

You cannot put pictures and files into a page yet.

### Finding a page

To find a page, open the Artifacts place, choose the chip **Documents** and type in **Find an artifact**. You can also press **Ctrl K** (**⌘ K** on a Mac) and type the page's name. The section **Artifacts** of that search lists pages, sheets, whiteboards and design systems together, each with the artifacts that it sits inside.

### Artifacts inside artifacts

An artifact can hold other artifacts, and those can hold more, up to 20 deep. Each kind can hold pages, sheets, whiteboards and design systems. In the Artifacts place, a card says how many artifacts are inside it, and each row says which artifacts it sits inside.

- **To make a page inside another artifact**, open that artifact's **⋯** menu, in the Artifacts place or at the top right of a page. Then choose **New page inside**. Catervas makes a page at the end of the pages inside it. The new page opens, ready for a name.
- **To make a page inside the one you are on**, type **/** and choose **Page inside**. Catervas makes a page at the end of the pages inside, and opens it.
- **To move a page, sheet, whiteboard or design system**, choose **Move to…** in its **⋯** menu and pick an artifact or the top level. An artifact moves with everything inside it. A notice says where it went, with **Undo**.
- At the top left of a page, in the thin bar, is the path through the artifacts that it sits in. A design system inside another artifact shows the same path above its name. Each part of the path is a link.

Every artifact is at the top level of the workspace or inside another artifact. The pages inside a page are only an order. They are not part of the page's text. At the foot of a page, under its text, **Pages inside** lists them in that order. Click one to open it.

### Every page stands alone

The text of a page never shows another page, and a page holds no links to other pages. Each page stands alone, so you can export it on its own, for example to Word or PDF. To refer to another page, write its name in plain words. The agents do the same.

Pages made before 18 December 2026 could link to other pages. Catervas changed each such link into the plain name of the page that it named. Earlier versions of a page keep what they held, but Catervas shows them the same way: with plain names, and without the lines of the pages inside.

### Emojis

Each page can have one emoji. The emoji shows beside the page's name in the Artifacts place and at the top of the page. To choose an emoji, click the large emoji above the title, or **Add an emoji** on a page without one. Then type to search, or pick a recent one. **Remove emoji** removes it.

### Formulas

A page can hold a formula inside a sentence, written in LaTeX, the usual way to write mathematics. Type it between two dollar signs, such as `$E = mc^2$`, then a space, and it changes into the typeset formula. You can also choose **Formula** in the **/** menu.

Click a formula to change its LaTeX in a small box. Press Enter, or click elsewhere, to see the result again. A formula that Catervas cannot read shows its LaTeX as you wrote it. When you point at it, a note says what is wrong.

Dollar signs in ordinary text stay as they are, so "it costs $5 and $10" is not a formula. Two dollar signs make a formula only when both of these are true:

- A character other than a space comes directly after the first dollar sign.
- A character other than a space comes directly before the second dollar sign, and no digit comes directly after it.

To write a dollar sign that never starts a formula, write `\$`.

Agents write and read formulas the same way, as LaTeX between dollar signs.

### Versions

Catervas keeps every change to a page's words, name or emoji as a version. Catervas gathers your own typing into one version until you stop for ten minutes. Each change that an agent makes is a version of its own.

The button **Version 14**, in the thin bar at the top of the page, lists the versions, newest first, with who made each and when. Pick an earlier version to read it. Catervas shows it read only, with a grey band that offers **Restore this version** and **Back to the current version**. A restore makes a new version with the earlier words, name and emoji, so nothing is lost. A notice offers **Undo**. A restore never removes or moves the pages inside.

### Changed since you last looked

Someone else, such as an agent, can change a page after you last opened it. Then a blue dot shows beside the page's name in the Artifacts place. A blue dot also shows on the **Artifacts** row of the sidebar. Press this dot to open the Artifacts place. When you open the page, the mark goes.

At the top of the page, a blue line says who changed it, with **Show what I saw last**. A thin blue line beside each paragraph shows what is new. Press **Show what I saw last** to see what is gone: a red line marks each paragraph that the current version no longer has. The same red lines show in every earlier version that you open.

Agents change and delete pages without asking you first. They can do this because every change is a version and you can restore a deleted page. This mark is how you see what they did.

### Pages every agent knows about

Every agent in a workspace must always know some things, such as who your clients are, how you like emails written, or your refund rules. Put each one in a page whose first line says when to read it. Start that line with **Use when:**, for example:

> Use when: writing to a client, or answering a question about prices.

Such a page is a **guide** for agents, and it belongs in the [Context center](/guide/context-center#guides), not in Artifacts. When an agent makes it, it goes there by itself. When you write it yourself, move it with **Move to Context center** in its **⋯** menu. Guides are the workspace's knowledge pages. At the start of each conversation, Catervas tells the agent which knowledge pages there are. It also tells the agent what the first line of each one says. The agent reads a page when its line fits the task. A guide without that line is listed by its name only, so the agent cannot tell when to read it. An agent can still find what any page says when it searches the workspace's pages.

The list also says how long each page is, so the agent can read just one part of a long page. The list also marks pages that hold nothing yet, so the agent does not open them.

Keep each first line short and specific. "Use when: answering anything about refunds" works better than "Use when: needed".

### The knowledge base

A new workspace starts with a guide called **Knowledge base** in its Context center, with three guides inside it:

- **About this workspace**, with a few headings for you to complete. The headings ask what the workspace is for, how you like things done, and which words you use.
- **Decisions**. Each time you answer a question of an agent, on **Waiting on you** or in its thread, Catervas writes it here by itself: the day, the question, your answer and who answered. Catervas does not write questions that only asked you to do something, such as to make an app. It also does not write the quick questions that an agent asks you inside a chat.
- **Where things are**. Here, agents note where they found things, such as a folder, a file or an account. As a result, the next conversation goes straight there.

An agent can learn something that a later conversation will need. Examples are a correction that you made, how you like something done, or why something failed. Then the agent writes it at once in one of these pages. The agent tells you in one short sentence in the chat, such as "I noted on *About this workspace* that you never email clients on Fridays." It does not ask you first, and nothing goes on Waiting on you.

If something that the agent wrote is wrong, tell the agent, or change the page yourself. Catervas keeps every change, so you can always restore an earlier version. An agent can also start a new knowledge page inside the Knowledge base for a new subject.

Words from outside the workspace, such as an email or a web page, are different. For such words, the agent asks you first, because someone can write them to steer agents. What an agent's own program remembers stays with that agent. Catervas never copies it into the workspace's pages.

The pages stay useful when they stay short. The loop template **Tidy the knowledge base** merges repeats and splits long pages. **Map the project** completes Where things are for a large project. See [Loops](/guide/loops).

## Exporting a page as a Word or PDF file

You can save one page as a Word file (.docx) or a PDF file. Use the file to print the page or to send it to someone who does not use Catervas.

1. Open the page's **⋯** menu, in the Artifacts place or at the top right of the page.
2. Choose **Export as Word** or **Export as PDF**.

Your browser saves the file under the page's name. You can also ask an agent, for example: "Send me the launch plan as a PDF." The agent puts the file in the chat, with a **Download** button.

The file holds the page's name, its headings, its text with bold, italic and other styles, and its lists and checklists. It also holds quotes, code, tables, formulas and links to websites. Pictures that you added to the workspace are in the file too. Other pictures show as their caption or their address. The pages inside the page are not in the file. A link to another page shows as its words only. The PDF file is US Letter size, with a page number at the bottom of each sheet.

The PDF file cannot show emoji, and it leaves them out. It also cannot show Arabic, Chinese and some other scripts, and it shows each of their letters as �. If your page uses these scripts, export it as a Word file.

Catervas stops an export that takes more than one minute, and tells you. Then divide the page. It also refuses a text that takes too long to read, or that has more than 20,000 lines and paragraphs. An agent that sends many such texts must wait some minutes.

## When an agent changes what you have open

An agent can change a page while you have it open. Then the page shows the new version, and a line names the agent. You can be in the middle of typing at that time. Then your text stays, and Catervas asks which version to keep:

- yours, saved over the agent's
- the agent's, which removes yours.

## Deleting

**A page**: you delete it from its **⋯** menu, and Catervas asks no question. It goes to the **Deleted** list of the Artifacts place, together with the pages inside it and all their versions. A notice says how many went, with **Undo**.

Agents can delete pages too. The **Deleted** list has a dot when an agent did so since you last looked.

A design system that you delete goes to the same list. Its row shows the design-system symbol. The [Design systems](./design-system.md) page tells how to bring one back.

In **Deleted pages**, each row says where the page was, who deleted it and when. Pages that someone else deleted since you last looked keep a blue dot while you are on the list. When more than ten pages are there, a search box shows above the list. The search box finds pages by their name or by the name of the page that they were inside.

**Bring back** returns a page to where it was among the pages beside it, with the pages inside it. If the page that it sat inside is gone, the page returns at the end of the top level. **Remove for good** asks first, and only you can do it.

When you delete a workspace, Catervas deletes its pages with it.

## When an agent changes what you edit

An agent can save a page while you have changes of your own that are not saved yet. Then a notice asks which version to keep. You can leave without a choice. In that case, nothing that you typed is lost. Catervas keeps your version as a new page beside the original. The name of your version is the original name with "(your version)" at the end.
