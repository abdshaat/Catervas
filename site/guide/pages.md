# Pages

A workspace can hold pages as well as agents. A page is a written document, such as notes, a plan, a report or a checklist. You and every agent in the workspace see the same pages. So an agent can write you a report, keep a list up to date for you, or read the notes that you left it.

Catervas tells the agents in a workspace that they can do this. Sometimes you ask for something that you will read or keep. Examples are a plan, a summary, meeting notes or a list of things to track. Then the agent puts it in a page and tells you what it made. If you ask for "a document", an agent makes a page.

This is the default behaviour. An agent makes the page here, not as a file in its project folder or in another service, unless you ask for that. Agents write pages in the plain way that Catervas asks for. That way puts the main point first, explains every technical term, and uses whole sentences.

## Making a page

To make a page, point at **Pages** in the sidebar and press its **+**. Catervas makes a page named "Untitled" at the end of the workspace's pages, and opens it. To put it in a different place, drag it.

Catervas saves everything a moment after you stop typing. The thin bar at the top of a page says who changed it last and whether Catervas saved your latest change.

A page opens with its emoji, large, above its title, and the text below. To rename a page, click its title, type the new name and press Enter. Escape keeps the old name.

If the page cannot reach Catervas, the page says **Not saved** and tries again every few seconds by itself. Catervas can also refuse what is on the page, for example because the page is too large. Then a red line across the top says why. Catervas saves nothing that you change until you correct or undo the problem. Your browser asks you before you close the tab.

## Pages

A page looks and works like a page in Notion. Type **/** to add a heading, a list, a checklist, a table, a quote or a block of code. Each block has a handle at its left, which you drag to move the block. When you select text, a small bar shows for bold, italic, links and colour.

### Checklists

Type **/checklist**, **/todo** or **/task** and press **Enter** to start a checklist. Each line gets a box, and **Enter** starts the next item. Click a box to tick the item as done. Then a line goes through the item, and the page keeps the tick.

Agents can use checklists too. Ask an agent for a checklist on a page, and it writes one for you to tick. An agent also reads which items you ticked, and it can tick items itself as it finishes them.

A page widens to fit your screen by itself. On a laptop or a large monitor, it uses most of the space beside the sidebar. It stops at a width that is still comfortable to read. On a phone, it fills the screen.

You cannot put pictures and files into a page yet.

### Finding a page

Press the word **Pages** in the sidebar to open the workspace's pages on one screen. The screen shows these parts, from the top:

- the pages that you pinned
- the six pages changed most recently, each with who changed it last and when
- every page, newest change first.

To find a page, type in the search box. The search finds a page by its name, by the pages it sits inside or by who changed it last. Choose **Agents** or **People** to see only what agents or people changed last.

The switch beside the search box chooses which pages the screen shows:

- **All** shows every page, as above.
- **Mine** shows the pages that you changed last.
- **Pinned** shows the pages that you pinned.
- **Recent** shows the pages changed in the last seven days.

Each of the last three shows its pages as cards. **Show all pages** shows everything again.

To pin a page, point at it and press its pin mark. The page then shows at the top of this screen and on the workspace's Home. A blue dot marks a page that someone else changed since you last opened it. Each card shows the first lines of its page, so you can see the difference between pages without opening them.

In the sidebar, the small arrow at the right end of **Pages** opens the tree of pages. The **Deleted** list is at its end. When you open a page, the tree opens by itself.

While a page is open, your agents stay in the sidebar beside it. To go back to an agent, press its name.

### Pages inside pages

A page can hold other pages, and those pages can hold more, as deep as you like. In the tree under **Pages** in the sidebar, a page with pages inside has a small arrow. The arrow shows or hides them. When you point at a name, the whole path to it shows.

- **To make a page inside another from the sidebar**, point at that page's row and press the **+** beside **⋯**. Catervas makes a page named "New page" at the end of the pages inside it. The new page opens, ready for a new name. With the keyboard, press **Tab** from the page's name to reach the **+**. On a phone, the **+** is always shown.
- **To make a page inside the one you are on**, type **/** and choose **Page inside**. The new page's line sits where you typed, with its emoji and name. Click the line to open the page.
- **To move a page**, drag it onto another page in the sidebar to put it inside. Or drag it between two rows to put it there. You can also choose **Move to…** in its **⋯** menu and pick a page or the top level. A page moves with every page inside it, and links to it keep working. A notice says where it went, with **Undo**.
- At the top left of a page, in the thin bar, is the path through the pages that it sits in. Each part of the path is a link.

Every page is at the top level of the workspace or inside another page.

### Emojis

Each page can have one emoji. The emoji shows beside the page's name in the sidebar, in links and at the top of the page. To choose an emoji, click the large emoji above the title, or **Add an emoji** on a page without one. Then type to search, or pick a recent one. **Remove emoji** removes it.

### Links between pages

To link to another page inside a sentence, type **@** and the start of its name. Or type **/** and choose **Link to a page**. Then pick the page. The last choice in the list makes a new page with the name that you typed, inside this one, and links to it. A link shows the page's emoji and name, underlined, and opens the page. It keeps working when someone renames or moves that page.

### Formulas

A page can hold a formula inside a sentence, written in LaTeX, the usual way to write mathematics. Type it between two dollar signs, such as `$E = mc^2$`, then a space, and it changes into the typeset formula. You can also choose **Formula** in the **/** menu.

Click a formula to change its LaTeX in a small box. Press Enter, or click elsewhere, to see the result again. A formula that Catervas cannot read shows its LaTeX as you wrote it. When you point at it, a note says what is wrong.

Dollar signs in ordinary text stay as they are, so "it costs $5 and $10" is not a formula. Two dollar signs make a formula only when both of these are true:

- A character other than a space comes directly after the first dollar sign.
- A character other than a space comes directly before the second dollar sign, and no digit comes directly after it.

To write a dollar sign that never starts a formula, write `\$`.

Agents write and read formulas the same way, as LaTeX between dollar signs.

### What a page is connected to

The line under the title begins with **Connected** and a summary, such as "inside Design · 1 inside · links to 3 · linked from 4". Click it to see four lists:

- the page that this one is inside
- the pages inside it
- the pages that it links to
- the pages that link to it.

On a phone, the button **Connected** opens them from the bottom of the screen.

### Versions

Catervas keeps every change to a page's words, name or emoji as a version. Catervas gathers your own typing into one version until you stop for ten minutes. Each change that an agent makes is a version of its own.

The button **Version 14**, in the thin bar at the top of the page, lists the versions, newest first, with who made each and when. Pick an earlier version to read it. Catervas shows it read only, with a grey band that offers **Restore this version** and **Back to the current version**. A restore makes a new version with the earlier words, name and emoji, so nothing is lost. A notice offers **Undo**. A restore never removes or moves the pages inside.

### Changed since you last looked

Someone else, such as an agent, can change a page after you last opened it. Then the page's name is in bold in the sidebar, with a blue dot. A folded page with a changed page inside has a blue ring. A blue dot also shows on the **Pages** row of the sidebar. Press this dot to open the tree at each changed page. When you open the page, the mark goes.

At the top of the page, a blue line says who changed it, with **Show what I saw last**. A thin blue line beside each paragraph shows what is new.

Agents change and delete pages without asking you first. They can do this because every change is a version and you can restore a deleted page. This mark is how you see what they did.

### Pages every agent knows about

Every agent in a workspace must always know some things, such as who your clients are, how you like emails written, or your refund rules. Put each one in a page whose first line says when to read it. Start that line with **Use when:**, for example:

> Use when: writing to a client, or answering a question about prices.

Such a page is one of the workspace's **knowledge pages**, wherever it sits. At the start of each conversation, Catervas tells the agent which knowledge pages there are. It also tells the agent what the first line of each one says. The agent reads a page when its line fits the task. Catervas does not list pages without that line. But an agent can still find what they say when it searches the workspace's pages.

The list also says how long each page is, so the agent can read just one part of a long page. The list also marks pages that hold nothing yet, so the agent does not open them.

Keep each first line short and specific. "Use when: answering anything about refunds" works better than "Use when: needed".

### The knowledge base

A new workspace starts with a page called **Knowledge base**, with three knowledge pages inside it:

- **About this workspace**, with a few headings for you to complete. The headings ask what the workspace is for, how you like things done, and which words you use.
- **Decisions**. Each time you answer a question of an agent, on **Waiting on you** or in its thread, Catervas writes it here by itself: the day, the question, your answer and who answered. Catervas does not write questions that only asked you to do something, such as to make an app. It also does not write the quick questions that an agent asks you inside a chat.
- **Where things are**. Here, agents note where they found things, such as a folder, a file or an account. As a result, the next conversation goes straight there.

An agent can learn something that a later conversation will need. Examples are a correction that you made, how you like something done, or why something failed. Then the agent writes it at once in one of these pages. The agent tells you in one short sentence in the chat, such as "I noted on *About this workspace* that you never email clients on Fridays." It does not ask you first, and nothing goes on Waiting on you.

If something that the agent wrote is wrong, tell the agent, or change the page yourself. Catervas keeps every change, so you can always restore an earlier version. An agent can also start a new knowledge page inside the Knowledge base for a new subject.

Words from outside the workspace, such as an email or a web page, are different. For such words, the agent asks you first, because someone can write them to steer agents. What an agent's own program remembers stays with that agent. Catervas never copies it into the workspace's pages.

The pages stay useful when they stay short. The loop template **Tidy the knowledge base** merges repeats and splits long pages. **Map the project** completes Where things are for a large project. See [Loops](/guide/loops).

## Exporting a page as a Word or PDF file

You can save one page as a Word file (.docx) or a PDF file. Use the file to print the page or to send it to someone who does not use Catervas.

1. Open the page's **⋯** menu, in the sidebar or at the top right of the page.
2. Choose **Export as Word** or **Export as PDF**.

Your browser saves the file under the page's name. You can also ask an agent, for example: "Send me the launch plan as a PDF." The agent puts the file in the chat, with a **Download** button.

The file holds the page's name, its headings, its text with bold, italic and other styles, and its lists and checklists. It also holds quotes, code, tables, formulas and links to websites. Pictures that you added to the workspace are in the file too. Other pictures show as their caption or their address. The pages inside the page are not in the file. A link to another page shows as its words only. The PDF file is US Letter size, with a page number at the bottom of each sheet.

The PDF file cannot show emoji, and it leaves them out. It also cannot show Arabic, Chinese and some other scripts, and it shows each of their letters as �. If your page uses these scripts, export it as a Word file.

## When an agent changes what you have open

An agent can change a page while you have it open. Then the page shows the new version, and a line names the agent. You can be in the middle of typing at that time. Then your text stays, and Catervas asks which version to keep:

- yours, saved over the agent's
- the agent's, which removes yours.

## Deleting

**A page**: you delete it from its **⋯** menu, and Catervas asks no question. It goes to the **Deleted** list in the sidebar, together with the pages inside it and all their versions. A notice says how many went, with **Undo**.

If you delete a page's line while you type, Catervas deletes that page the same way. **Ctrl+Z** restores it. Agents can delete pages too. The **Deleted** list has a dot when an agent did so since you last looked.

In **Deleted pages**, each row says where the page was, who deleted it and when. Pages that someone else deleted since you last looked keep a blue dot while you are on the list. When more than ten pages are there, a search box shows above the list. The search box finds pages by their name or by the name of the page that they were inside.

**Bring back** returns a page to where it was, with the pages inside it. If the page that it sat inside is gone, the page returns at the top level. **Remove for good** asks first, and only you can do it. Until then, a link to a deleted page is grey and dashed, and opens the page read only.

When you delete a workspace, Catervas deletes its pages with it.

## When an agent changes what you edit

An agent can save a page while you have changes of your own that are not saved yet. Then a notice asks which version to keep. You can leave without a choice. In that case, nothing that you typed is lost. Catervas keeps your version as a new page beside the original. The name of your version is the original name with "(your version)" at the end.
