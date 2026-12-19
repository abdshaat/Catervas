# Chat, approvals and previews

## Talking to an agent

Type in the box at the bottom and press Enter. The chat looks the same for every agent program behind the agent. It shows your messages, the agent's replies, each tool that the agent uses, and any request for permission. The replies come from the AI model that you connected to the agent, because Catervas provides no AI model.

If you type a message but do not send it, the message stays in the box when you leave the chat. You can open another tab, another agent or Home, or reload the page. When you return to that conversation, the words are there. Each conversation keeps its own unsent words. Only this browser keeps them, for up to 30 days. Catervas does not keep attached files this way, so attach them again before you send.

An agent can hold several conversations. Many settings take effect only when the agent restarts. A restart does not end a conversation. After a restart, write in the same conversation, and the agent continues and remembers the conversation. If an agent program cannot continue a conversation, the history stays readable, and your next message starts a new conversation.

In a workspace, Catervas adds a short note for the agent to the first message of each conversation. The note holds these items:

- the cards in progress, and the cards given to the agent
- the questions that wait on you
- the workspace's goal
- the workspace's [knowledge pages](/guide/pages-and-spreadsheets#pages-every-agent-knows-about)

The agent can ask for the same note again later. The chat shows your message as you typed it, without the note. A run of a job or a loop gets no note, so the run follows its steps exactly.

A long conversation opens at its latest messages. To read further back, scroll up. Catervas loads the earlier messages when you reach the top. A **Show earlier messages** button at the top does the same.

You can write your next message while the agent still works. Press Enter as usual. The message then waits above the box and does not go to the agent yet. When the agent finishes its reply, Catervas sends the first waiting message. When the agent finishes with that message, Catervas sends the next one. As a result, the messages arrive one at a time, in the order that you wrote them.

Until Catervas sends a waiting message, you can change it or remove it:

- To change the message, press the pencil beside it. The message returns to the box, where you can change it.
- To remove the message, press the cross beside it.

The open dashboard page keeps the waiting messages. If you close or reload the page before Catervas sends them, the waiting messages are gone. The Stop button ends the current reply, and then Catervas sends the first waiting message at once. If the agent stops and starts again while messages wait, Catervas sends them when the agent is back. If the agent cannot continue their conversation after the restart, the first message starts a new conversation. The other messages follow it there, in the same order.

### Sending a message into the agent's work

You can also correct or guide the agent while it works, without stopping it. The agent reads your message at its next pause, for example after a step finishes. Then it continues the same work with your words in mind. Cato, Claude Code and Codex can do this. For other agent programs, the message waits for the end of the reply, as above.

Claude Code reads the message at once. A command that still runs then continues in the background, and Claude Code goes on with the work when the command ends.

To send a message into the agent's work:

1. Write the message in the box while the agent works.
2. Press **Send now**, or press Ctrl+Enter (Cmd+Enter on a Mac).

A message that already waits above the box has a **Send now** arrow beside it, too. The chat shows the message at the place where the agent received it, with the words "Sent during the work" under it. A message with attached files always waits for the end of the reply. If the agent finishes before your message reaches it, Catervas sends the message as an ordinary message.

A message that you write in Discord or Slack while the agent works goes into the work in the same way, when the agent program can read it. Otherwise, the message waits for the end of the reply.

An agent in Catervas Cloud reads a message during its work in the same way.

### Giving an agent a file

You can attach a file to a message in two ways:

- Press the **+** button beside the message box and choose a file.
- Drag a file from your computer onto the chat.

While you hold a file over the chat, a dashed frame says that you can drop it there. The message box on a workspace's Home takes files in the same way.

Catervas accepts these kinds:

| Kind | Endings |
| --- | --- |
| Documents | `.pdf`, `.docx`, and the older Word kind `.doc` |
| Tables | `.xlsx`, the older Excel kind `.xls`, and `.csv` and `.tsv` |
| Slides | `.pptx`, and the older PowerPoint kind `.ppt` |
| Text | `.txt`, `.md` and `.json` |
| Pictures | `.png`, `.jpg`, `.jpeg`, `.webp` and `.gif` |

A file can be up to 20 MB, and one message can carry at most 10 files. Catervas refuses any other kind and any larger file, with a short sentence that says why. Catervas also refuses Office files that carry macros, which are small programs inside a file (`.docm`, `.xlsm` and `.pptm`). For such a file, first save it without macros, as `.docx`, `.xlsx` or `.pptx`. Then attach the new file.

Catervas does not judge a file by its name only. It reads the first bytes of each file to check that the file really is the kind that its name shows. As a result, Catervas refuses a program renamed to `.pdf`.

Each attached file shows above the message box as a small chip. The chip shows an icon for the file's kind, the file's name and its size. While the file goes to Catervas, the chip says "Sending…". You can send the message after every file arrives. To remove a file before you send, press the cross on its chip.

When you send, Catervas saves each file inside that agent's own project folder. Catervas also adds a line to your message that tells the agent the file's name, its size and its place. As a result, the agent reads the file. Catervas also tells the agent never to change your file itself. The agent must save any changed version under a new name beside your file.

In the chat, your message shows the same chips under your words. You can send files with no text, and a message with no files works as before. If you attach a file but never send it, Catervas removes the file after a day.

### Getting a file back from an agent

You can ask an agent in a workspace for a file, or send it a file and ask for a change. The agent then saves the result in its project folder and gives it to you. Under the agent's reply, a card shows the file's icon, its name, its size, a line from the agent about it, and a **Download** button. The agent gives a changed file a new name, such as `budget (edited).xlsx`. The file that you sent stays as it was.

When the file is a picture (PNG, JPEG, WebP or GIF), the card also shows the picture above its name. As a result, you see the picture without a download. Click the picture to open it at full size in a new browser tab.

Catervas keeps a copy of the file as it was at the moment that the agent gave it. If the agent changes the file again later, the card still downloads the version that you got. The agent gives you the new version as a new card.

The card stays in the conversation, so it is still there when you open the conversation again. Anyone who can open the workspace can download the file. The button always saves the file to your computer, where you open it in your own program. Apart from pictures, Catervas never opens a file in the browser.

The agent can give the same kinds of file that you can attach, up to 20 MB. Catervas asks you nothing when an agent gives a file, because the file only moves from the agent's folder to you inside Catervas. An agent that is in no workspace cannot give files this way. Instead, it tells you in its reply where the file is in its project folder. An agent that started before your copy of Catervas had this feature needs a restart before it can give files.

### Opening what the agent made or changed

When an agent makes or changes a page or a spreadsheet in its workspace, a card under its reply names the item. The card also says whether the agent made the item or changed it. Press **Open** on the card to go directly to the item. Each item shows one time under a reply, however many times the agent changed it in that reply. If somebody deleted the item after that, the card says so and has no button.

Catervas adds this card by itself, however the agent made the change. For example, an agent can change a page with a script of its own. Then the card shows in the conversation that the agent replies in at that moment. If the agent replies in no conversation at that moment, no card shows.

You can also ask the agent to show you an item, for example "show me the launch plan". The agent then puts a card for the item under its reply. That card says only what the item is, because the agent did not make or change it.

When an agent makes or changes a page in Notion through the Notion connector, a card with the Notion logo also shows under its reply. Press **Open in Notion** to open that page in Notion, in a new browser tab. The card shows when Notion tells the agent where the page is, or which page changed. When Notion does not tell the agent this, no card shows.

An agent in the cloud shows these cards in the same way, for its workspace's pages and spreadsheets and for Notion.

#### Files with an agent in the cloud

An agent in the cloud takes and gives files in the same way. A file that you attach waits in Catervas until the agent is awake. Then Catervas puts the file in the agent's project folder, in the agent's own computer in the cloud. As a result, a message with files to a sleeping agent wakes it, as any message does.

The agent's computer already has what it needs to read and change PDF, Word, Excel and PowerPoint files, and also the older Office kinds. So nobody needs to install anything during a conversation.

### Finding a conversation

The agent's conversations are in a menu above the chat, so the chat has the whole width of the page. The button at the top left names the open conversation. When no conversation is open, the button says **New conversation**. Press the button to see the list.

The sidebar also lists the open agent's newest conversations under its row, up to five. **All conversations** under them shows the rest.

At the top, under **Working now**, are the conversations where the agent is still busy. In these conversations, the agent works on an answer, or waits for you to allow something. Below them are all the others, under **Today**, **Yesterday**, **This week** and **Earlier**. The conversation that you or the agent wrote in most recently comes first. A conversation goes under the day of its last message, not the day that it began. For example, a conversation that you started yesterday and continued today is at the top of **Today**.

A conversation shows in one place only, so a conversation under **Working now** does not show again below. Below **Working now**, the menu lists only the 20 most recent conversations. To see older conversations, press **Show older** at the bottom of the menu. To find a conversation by its title, type in the search box at the top of the menu. The search looks through all the conversations, the older ones too. To choose a conversation with the keyboard, use the up and down arrows and Enter. Escape closes the menu.

While the agent is busy somewhere, the button also says in how many conversations it is busy, such as "2 working". As a result, you do not need to open the menu to know. **New conversation**, at the right of the same line, starts a new conversation.

To delete a conversation, do these steps:

1. Open the menu.
2. Point at the conversation.
3. Press the bin button at the end of its row. On a phone, the button always shows.
4. When Catervas asks you, confirm.

You can also delete a conversation from the sidebar:

1. Point at the conversation under the agent's row.
2. Press the **⋯** button at the end of its row. On a phone, the button always shows.
3. Choose **Delete…**.
4. When Catervas asks you, press **Delete**.

A delete removes the conversation and everything said in it, and you cannot undo it.

If the agent is in the middle of a reply in that conversation, Catervas stops the reply first. Catervas does not touch the agent's other conversations.

Catervas keeps every message of a conversation. After nobody uses a conversation for 30 days, Catervas shortens the long results of its tools, such as the full text of a file that the agent read. Of each long result, Catervas keeps the start and the end, and a line that says how much it took out. As a result, an old conversation uses much less space on your computer. If you use the conversation again, its new results stay whole for 30 days after that use. The agent program keeps its own record, and Catervas does not change it.

Each conversation shows in the list under a short title. The menu's button shows this title while the conversation is open. At first, the title is the start of your first message. A few seconds later, an agent that runs on Claude Code replaces it with a title of its own. That title says what the conversation is about, such as "Conversation status marks". Other agent programs keep the start of your first message.

### The marks beside each conversation

Each conversation in the list shows its state. As a result, you can tell several conversations apart, and you do not need to open them.

The mark in front of the title is about the agent's answer:

| Mark | What it means |
| --- | --- |
| A turning circle | The agent works in this conversation now. |
| A clock | The agent asked you to allow something and waits for your answer. |
| A check | The agent finished its answer. |
| No mark | Nobody asked anything in this conversation yet. |

The mark after the title is about work that the agent sent to a repository on GitHub (a shared place that keeps code). The mark shows only after the agent pushed, that is, sent its changes to the repository:

| Mark | What it means |
| --- | --- |
| A grey symbol with an arrow | The agent pushed its changes. There is no pull request yet. |
| A grey dashed symbol | The agent opened a draft pull request, which is not ready for review yet. |
| A green symbol | The agent opened a pull request, which asks people to review its changes and accept them. |
| A purple symbol | Somebody merged the pull request, so the changes are now part of the repository. |
| A red symbol | Somebody closed the pull request without a merge. |

Press a pull request's mark to open it on GitHub. Point at any mark to read what it means.

Catervas notices a push or a pull request when it reads the commands that the agent runs. Then it asks GitHub for the state of the pull request, with the GitHub account that you gave the agent. As a result, a pull request that you merge on GitHub turns purple here the next time the list loads. An agent with no GitHub account in Catervas still gets the mark. But the mark stays as it was when the agent opened the pull request.

## The agent program's own commands

Agent programs understand short commands at the start of a message. Examples are `/compact`, which shortens a long conversation, and `/model`, which switches models. Type `/` in the message box. A list of the commands that the agent's program understands then shows above the box. Type more letters to make the list shorter.

| Key | What it does |
| --- | --- |
| Up and down arrows | Move through the list |
| Tab or Enter | Put the chosen command in the box, ready for anything you want to add after it |
| Enter, when the box holds the command and anything after it | Send it |
| Escape | Close the list |

Catervas sends a command like any other message, and the agent program does what the command says. The program's answer shows in the chat.

Each program has its own commands, so the list is different for each agent. The list also includes the skills and plugins that the agent has. The list shows after the agent opens its first conversation. In Catervas Cloud, the list stays while the agent sleeps, because your next message wakes it. Codex writes its skills with a `$` in front of the name, such as `$imagegen`. The list puts them in the box in that form.

Some commands are useful only in the program's own terminal window, for example commands that change its colours. They are in the list because the program lists them. In the chat, possibly they do nothing useful.

## The state of an agent

| Shown as | Meaning |
| --- | --- |
| Ready | Runs and waits for a message |
| Working | Does a task now |
| Working: waiting for a result | Its reply ended, but it waits on something that it started. An example is a command that still runs, or a time that it set to check again. It continues by itself when that event comes |
| Waiting for you | It asked permission for something and waits for your answer |
| Stopped | Does not run |
| Stopped with a problem | Its agent program stopped by itself. Catervas shows the reason |

When an agent waits for a result, its conversation shows the turning circle in the conversations menu, under **Working now**. The conversation itself also says so above the message box. If you do not want the agent to continue, press **Stop** there. You can still write to the agent while it waits.

### When too many agents are awake in the cloud

In Catervas Cloud, an agent sleeps after 15 minutes without work, and your next message wakes it. If the agent's computer stops while the agent works, the reply ends with a line that says so, and your next message wakes the agent again. The same happens when the computer stops answering for some minutes. A program that the agent started, such as a server, can keep the agent awake for 30 minutes after the last reply. Then the agent sleeps, and a line in the chat names the program. An agent also sleeps when nobody gave it a message for 4 hours, even if a program still runs inside it. In both cases the program stops.

An agent starts on a computer with half a processor and 4 GiB of memory. Catervas always keeps part of that memory and the first claim on the processor for itself, so that it can save the agent's files and put the agent to sleep. The commands that the agent runs, such as builds and tests, use the rest. When they need more, the computer moves part of their memory to a file on its disk, so they become slower but go on. A command that still needs more stops, and a line in the chat says so. The agent itself keeps running.

Before an agent sleeps, Catervas pauses its commands and saves its files. If the files cannot be saved, the agent sleeps anyway, and a line in the chat says so. Its earlier saves stay, and the project is saved every 10 minutes while it changes. When Catervas's own programs fill the memory, Catervas gives the agent a larger computer, but only up to a limit. The cloud lets only a limited number of agents be awake at the same time. There is a limit for each workspace and one for the whole cloud.

If the limit is reached when you send a message, the agent stays asleep, and Catervas keeps your message. The conversation says one time that your message waits. When another agent goes to sleep, its place becomes free, and your agent wakes by itself. Then it answers each message that waited. You do not have to send the message again.

A message waits for up to one hour. If no place becomes free in that time, the conversation says that the message was not given, and you can send it again. If you stop the conversation while the message waits, Catervas removes the message, and the agent stays asleep.

A job or a notice from Catervas waits in the same way. A run of a job that cannot wake its agent waits, and its reason says so. The run begins when the agent wakes. If the agent does not wake within one hour, the run ends as **Skipped**.

If you press **Wake up** while the limit is reached, Catervas refuses at once. Nothing waits in that case, so try again in a few minutes.

### The panel beside the chat

When a conversation has content, a panel on the right of the chat shows the progress of the work. To fold a part at the top of the panel, click its name. The checkpoints card stays at the bottom of the panel, where you can always see it.

- **Subagents** lists each helper agent that the agent started in this conversation, when it started one. The list has two groups. **Working** comes first and holds the helpers that work now, in the order they started. **Finished** comes next and holds the helpers that are done, failed or stopped, the newest first. While a helper still works, **Finished** is folded: press it to open it. When the last helper ends, **Finished** opens by itself. Each row shows the helper's letter, its task and its state (Working, Done, Failed or Stopped). While a helper works, the row shows what it does now. When it ends, the row shows its number of steps and how long it took. The row also shows the helper's model. Click a row to open the helper's work beside the chat (see [Subagents](#subagents) below).
- **To do** shows the agent's own to-do list, when it keeps one. A tick shows beside each item that is done.
- **Outputs** lists everything that the conversation made or changed, newest first. These items are pages and spreadsheets of the workspace, files that the agent gave you, and Notion pages. The newest item is a larger card. Click any item to open it, or to download a file.
- **Used in this conversation** shows the files that you attached and the connectors that the agent used, with their logos. It also shows how many web searches the agent made, how many web pages it read, and the skills that it used.
- **Checkpoints**, the card at the bottom, is the timeline of the agent's latest reply.

In the checkpoints card, each row is a step, in plain words. A row shows the logo of the connector that the step used, or a mark for the kind of step. It also shows how many files the step changed, and how long after your message the step finished. Catervas tells a series of steps of the same kind as one step, such as "Read 3 files". A step that did not succeed has the mark **Failed**.

While the agent works, the last row shows what it does now. When the agent program tells the cost of the reply, the card shows that cost too. Only the last eight steps show. To see all steps, click "earlier steps" above the card.

Outputs and Used cover the whole conversation, also the earlier parts that you did not scroll to. To close the panel, press the ✕ at its top. To show it again, press the **Progress** button beside **New conversation** above the chat. Your browser remembers your choice. In a narrower window, the panel starts closed, and the **Progress** button opens it over the chat.

An agent in the cloud shows the panel in the same way, and Catervas makes the panel from the whole conversation.

### Subagents

Some agent programs can give part of a task to a helper agent, called a subagent. For example, Cato or Claude Code can send a subagent to search the code while it writes a plan. Each subagent gets a letter (A, B, C and so on), so that you can tell them apart. Catervas shows each subagent in these places:

- In the panel beside the chat, in the part **Subagents**. This part is where you follow the subagents' work. When a subagent starts, the panel opens by itself on a wide screen. In a narrower window, the **Progress** button above the chat shows how many subagents work.
- In the chat, where the agent started it, as one line with the subagent's letter, its task and its state.
- In the subagent's own thread, which opens when you click its row in the panel or its line in the chat.

The thread shows what the agent asked the subagent to do, then the subagent's thoughts, steps and words, in the same form as the chat, then its answer. It updates while the subagent works. The main chat shows only the main agent's own words and steps. You cannot write to a subagent, so its thread has no message box. When a subagent needs your permission, the question shows in the main chat, where you answer it. The question names the subagent that asks, such as "Subagent A".

On a wide screen, the chat splits into two halves: the conversation on the left and the thread on the right. The panel beside the chat steps aside while a thread is open, unless the screen is very wide. To see another subagent, use the arrows at the top of the thread. To close the thread, press the ✕ or the Esc key. In a narrower window, the thread opens over the chat, and the ✕ takes you back.

A subagent in the background works on after the agent's reply ends. Its state stays **Working** until it ends.

**Models and effort.** When Cato uses an Anthropic key, it can give each subagent one of that key's models, such as a smaller model for a simple search. With another service, each subagent uses Cato's own model. A subagent of Cato always uses the same effort as Cato. Claude Code can also choose a model for a subagent. The panel and the thread show the model of each subagent when the agent program tells it.

Catervas shows the subagents of Cato and of Claude Code in this way.

## Approvals

When an agent wants to do something that needs permission, it stops and asks. The request shows in three places:

- in the chat
- on the **Home** page
- under **Waiting on you** in the sidebar on the left

**Waiting on you** has the answer buttons, so you do not need to open each agent to answer. The pink count beside **Waiting on you** in the sidebar says how many requests wait in the workspace on the screen. **Open the conversation** on **Waiting on you** opens the conversation where the agent asked the question, and shows the question.

Each agent has one of three settings, in its Settings under **Safety**:

| Setting | What happens |
| --- | --- |
| Ask every time | The agent waits for your answer before any action that needs permission |
| Allow reading, ask for the rest | The agent looks at files and searches without a question. To change files or run commands, it waits for you |
| Allow everything | The agent never waits |

A change takes effect the next time that the agent starts.

The tools of connectors have their own levels, in the agent's Settings under **Access**. For an agent set to **Allow everything**, connector tools at **Ask** run with no question, and tools at **Denied** still refuse. The page [Connectors and skills](/guide/connectors-and-skills#levels-of-access) explains the levels.

## Questions and decisions for you

When an agent needs something from you, it asks on **Waiting on you**. It does not write the question into a page, where you can miss it. A request can be a question, a decision between a few options, a yes or no, or a task that only you can do. An example of such a task is to make a Discord app or a Google app.

The page sorts the requests into sections. On a wide screen, the sections are side by side in two columns:

- **Decisions**: choose an answer, or yes or no
- **Questions**: answer in your own words
- **Asked in a chat**: quick questions from a conversation, as a section below tells
- **Tasks for you**: things only you can do, and cards given to you
- **Approvals**: an agent or a job step that waits for your yes
- **Spending**

In each section, the newest request is at the top and the oldest is at the bottom. The buttons at the top go to each section. Each request is a card that you answer on the page:

| What the agent needs | How you answer |
| --- | --- |
| Your own words | Write in the box and press **Send answer** |
| One of a few choices | Press the choice. Where you can choose several, tick them and press **Send answer**. If no choice fits, write in the box **Or write your own answer** and press **Send my answer** |
| Yes or no | Press **Yes** or **No**. Or write your own answer in the box and press **Send my answer** |
| Something you must do | Do it, then press the button, such as **I made the Discord app**. Or write in the box and press **Send reply**, and the card stays open |

The same card also shows in the chat that the agent asked from, under its reply, with the same buttons. So you can answer it in the chat or on **Waiting on you**. In both cases, Catervas marks the question as answered in both places at once. The agent gets your answer one time only.

Each card has a box for your own words. If you write in the box and then press a choice, **Yes**, **No** or the button of a task, your words go with that answer as a note. If you write in the box and press **Send my answer**, your words are the whole answer, and the agent knows that you chose none of its choices. On a task, **Send reply** sends your words to the agent, and the card stays on the page until you press the button. Your answer goes directly back to the conversation that the agent asked from, so the agent continues where it stopped. If that agent is no longer in the workspace, your answer goes to the workspace's agent instead, and the card says so. Catervas also writes the answer on the card as a comment and moves the card to the board's **Done** column.

**Waiting on you** also lists the other cards on the workspace's board that someone gave to you and that are not done yet. An example is the cards in a column for your own tasks. Each of these cards has a box for a reply and a **Mark as done** button. The reply reaches the agent that made the card. If that agent left, the reply reaches the workspace's agent. **Open the card** opens the card on the board.

A card given to "the person" counts for every Owner of the workspace. A card given to you by name counts for you alone. These cards are part of the count too.

### Quick questions inside the chat

When you talk with an agent, it can ask you a quick question at once, such as which of two ways to take next. The question shows as a card under the agent's reply. One card can hold up to four questions. Each question offers one of these kinds of answer:

- a few choices, of which you choose one
- a few choices, of which you tick several
- **Yes** and **No**

If the card holds one question with one answer, a press on a choice sends it at once. In other cases, choose an answer for every question and press **Send answers**. Each question, a yes or no question too, also has a box, **Or write your own answer**, for when no choice fits.

Your answers go to the agent as your next message in the same conversation, so you see them in the chat. The card then says that you answered it. If the agent still replies when you answer, your answers wait until the agent finishes. If you write in the chat instead of on the card, the card closes. As a result, an old answer cannot reach a conversation that continued without it.

Until you answer, **Waiting on you** also lists the same questions under **Asked in a chat** and counts them. So you can answer them there, and you do not need to open the conversation. An answer in either place closes the card in both places. Discord and Slack show no cards, so there the questions show as text, and you answer in words. An agent in the cloud asks in the chat in the same way. A question that it puts on **Waiting on you** shows in its chat there too.

## Modes

Each agent program also has its own modes. A mode decides when the agent stops to ask you and how freely it works. The modes are different for each program, so Catervas shows the modes that the agent's program offers. Choose a mode from **Mode**, under the message box in the chat, next to the model. The change applies at once, from the next message, and to new conversations too.

A new agent learns its modes when its first conversation opens. To choose a mode before your first message, first press **New conversation** above the chat. The conversation opens, and **Mode** shows.

| Program | Its modes |
| --- | --- |
| Claude Code | **Manual** asks before it makes changes. **Accept edits** changes files and does not ask, but still asks before it runs commands. **Plan** writes a plan and asks you to approve it before it changes anything. **Auto** lets Claude decide what needs a question. **Bypass permissions** never asks. |
| Codex | **Read-only** asks before it changes a file or uses the internet. **Workspace access** changes files in the project folder and asks for anything outside it. **Auto review** asks only about actions that it thinks are unsafe. **Full access** never asks. |
| Cato | **Approve** asks before every action. **Smart approve** asks only about actions that it thinks are risky. **Auto** never asks. An agent set to ask starts in **Approve**. |
| Hermes | **Default** asks before it changes files. **Accept Edits** changes files in the project folder and does not ask. **Don't Ask** changes files and does not ask, except for files that it treats as sensitive. |

The approvals setting above still applies in addition to the mode. A mode that never asks sends you nothing to answer. As a result, Catervas shows a warning under the message box when you choose such a mode.

### Plan mode

In plan mode, the agent examines the project, writes a plan and then asks to leave plan mode. The request shows the plan. Its buttons choose how the agent works when it does the plan. For example, the agent asks before each change, accepts edits, or does not ask at all. This request always waits for you, even for an agent set to **Allow everything**, because an approval that nobody sees skips the plan. The same rule applies when Claude Code asks to enter plan mode by itself.

The chat shows the plan. Waiting on you, Discord and Slack show only the buttons, so open the chat to read the plan.

After you approve, the agent's program changes to the mode that you chose, and **Mode** shows it. That choice belongs to that conversation. A new conversation starts in the agent's own mode again, so an agent set to Plan starts each new conversation with a plan. A conversation that left plan mode stays out of it when the agent restarts, until you choose a mode again.

## If Catervas itself restarts

Agents do not need Catervas to stay up. A task in progress continues while Catervas is stopped or while it gets an upgrade. When Catervas is back, the dashboard shows everything that happened. An agent that needs permission waits until then.

## If your computer restarts, or you restart an agent

A reboot of your computer does stop the agents. When Catervas starts again, it starts every agent that was on before. It also writes in each conversation that was in the middle of a task, to tell the agent to continue. You do not need to write to each agent yourself. The same happens when you press **Restart** on an agent in the middle of a task. When the agent is back, Catervas tells it to continue.

This rule also covers a conversation whose reply ended while the agent still waited for something that it started. Examples are a command that still ran in the background, or a time that the agent set to look again. A restart stops that command or that wait, so Catervas tells the agent what stopped. Then the agent checks what is already done. It does the work again if it is still necessary, and then it continues.

The rule is about who caused the interruption. What you stopped stays stopped. Catervas does not start an agent that you stopped, or continue a reply that you stopped, until you say so. What Catervas interrupted, Catervas starts again by itself.

Know these three things:

- The message tells the agent to check what is already done before it repeats anything. The reason is that nobody knows if the interrupted step finished.
- Catervas withdraws a request for permission that waited, together with the interrupted task. As a result, the agent asks again if it still needs the permission.
- Some agent programs cannot continue a conversation. Catervas starts such an agent but does not write to it, so you must give its task again.

## Previews

When an agent starts a web server, for example to show an app that it builds, a link such as **Port 21000** shows. The link is at the right of the line above the chat, beside **New conversation**. Press the link to open what the agent serves. When the agent serves more than one thing, the line shows **Previews** and their number instead. Press **Previews** for a short list with a link to each, such as "Open port 21000".

Each agent has its own block of twenty network ports, and Catervas tells it the first port. As a result, servers that different agents start do not collide. Catervas cannot force a program to stay inside its block. So a program that demands a fixed port can still collide with another program.

A preview opens under the other name of your own computer. When the dashboard is open at `127.0.0.1`, the preview opens at `localhost`, and the other way round. Both names reach the same computer, but the browser treats them as two sites. As a result, the browser never sends the dashboard's sign-in to the agent's server. Otherwise, the server can get that sign-in and act as you in Catervas.

The list shows only servers inside the agent's own block. Development tools also open their own ports, for a debugger or to talk to their helpers. The list omits those ports, because they hold nothing for you to look at. If a server that the agent started does not show, ask the agent to run it on its `PORT`.

## Instructions and settings

Every agent program has a file of standing instructions, which the agent reads at the start of every conversation. Each agent has its own copy, and you can change it in its Settings under **Instructions**. In this way, two agents on the same program can get different instructions. For example, one agent acts as a reviewer and one as a writer.

A new agent's instructions already ask it to write to you plainly. The agent puts the main point first, shows every step of its reasoning, and explains technical terms. You can change or remove that text like any other text.

Each time an agent starts, Catervas also tells it that it works inside Catervas. The note tells the agent these items:

- its name and its project folder
- the ports that it can use for a server
- its workspace and GitHub account
- that you read its work in the chat, not in a terminal
- to ask you to add a connection in Catervas, and not to ask for a password

An agent in a workspace also learns that it can make [pages and spreadsheets](/guide/pages-and-spreadsheets) for you, in the same plain style. You can ask such an agent for a document, a report, notes or a spreadsheet. By default, it then makes a page or a spreadsheet in Catervas. It does not make a file or use another service, unless you ask for that. You do not need to write any of this yourself.

Claude Code gets this note together with its own built-in instructions, so the note does not show in the instructions file. Codex and Hermes find the note at the top of their instructions file, between two marker lines. Catervas writes that part again at every start, so a change inside it does not last. Write your own instructions below it.

### The soul every agent is given

That same note also gives every agent a soul. The soul tells how the agent behaves with you, and the rules that it obeys when it writes to you. It asks the agent to be direct and honest. Each reply must be as long as the request needs, without filler and repetition.

The agent still explains what you need to follow it. It says plainly when it is not sure. It reports what failed or what it did not check, and it agrees with you only when you are correct.

The writing rules follow ASD-STE100 Simplified Technical English. Aircraft makers wrote this standard so that people of any first language can read their manuals. The agent uses simple words, each with one meaning, and one name for each thing. It writes short sentences: no more than 20 words for a step that you must do, and 25 words for other sentences. It writes in the active voice, without contractions or semicolons. No paragraph is longer than six sentences.

Steps for you are a numbered list of commands, and a risk starts with "Warning:" or "Caution:". Code, commands, file names and quoted error text stay exact. When you ask, website text, advertisements and emails in your own voice can use another style.

Every agent has the soul, in Catervas and in the cloud, for every agent program. An agent that already runs takes the soul the next time it starts. Until then, a conversation that is already open continues as before. The writing rules win over an agent's own instructions. On the length, the detail and the tone of a reply, the agent's own instructions win.

### For an agent in the cloud

An agent in the cloud has the same instructions file, in the same place in its Settings. An Owner of the workspace can change it, and a Member can read it. While the agent is awake, you see the file as it is in the agent's own computer, with any additions from the agent. The agent uses a change that you save from its next conversation.

While the agent sleeps, you see the file as it was when the agent went to sleep. Catervas writes a change that you save into the agent's computer the next time it wakes. The instructions can be up to 100,000 characters long.

## The agent program's own options

Each agent program has its own options, such as which mode to work in. They show in the workspace's **Settings**, under the name of each agent, after the agent opens its first conversation. The keys and plans come from the workspace's Model center, so these options hold no key and no account. You can also choose the mode, the model and the effort under the message box in the chat. Click one to see its choices, each with a short description. Then click the one that you want. The arrow keys and Enter work too.

A Cato agent on the workspace's Model center lists, at **Model**, every model of every key and subscription there, such as Claude, GPT and Gemini models. [Choose a model in the chat](./signing-in#choose-a-model-in-the-chat) explains it.

The list shows Claude Code's recommended model one time, under its own name, and not also as "Default (recommended)". A choice belongs to one agent, so two agents on the same program can use two different models.

### For an agent in the cloud

An agent in the cloud offers the same three choices in the same places. Its agent program lists the choices itself, and the program runs only while the agent is awake. After one agent of a workspace wakes, every new agent of that workspace offers the same choices at once. As a result, you can choose its model and effort before you send it anything. Its first reply then already uses them. In a workspace where no agent woke yet, a line under the message box says that the choices come with the first conversation.

Your first message wakes the agent. A choice made while the agent is awake applies at once, in the conversations that are already open. Catervas keeps a choice made while the agent sleeps, and shows it at once. The agent uses that choice when it next wakes, also after many sleeps. The models in the list are the ones that the workspace's model key can use.

If the model provider still refuses the chosen model, the agent's answer says so in a plain sentence. Then do one of these steps:

- Choose another model under the message box.
- Ask an Owner to add a key that can use the model, in the Model center of the workspace's **Settings**.

## The Terminal tab

Each agent has a **Terminal** tab. This tab is a command line that runs inside that agent's own environment, with its home folder and project folder. Ordinary use never needs it. The tab is there for tasks that work only in a terminal. An example is an agent program whose sign-in has no button in the dashboard.

## The Customize tab

Beside Terminal, the **Customize** tab holds everything that you can change about the agent. It shows these settings in the page itself, not in a panel over the page. It has the same sections as the agent's settings in the **⋯** menu, and it opens on **Instructions**.

**Instructions** shows the agent program's own instructions file, such as `CLAUDE.md` for Claude Code. The agent reads this file at the start of every conversation. Below it, **Add a file** makes another instructions file beside it. Type a name such as `RULES.md` and press **Add**. The new file shows as a card of its own, where you write it, save it, or delete it. If the name has no `.md` ending, Catervas adds it.

Each file belongs to this agent only, so a change to it changes nothing for any other agent. Added files work with Claude Code, which reads every file in its rules folder as more instructions. Codex, Cato and Hermes read only their one instructions file, so the tab offers no added files for them. For now, an agent in the cloud has only its one instructions file.

Under **Safety**, in **Approvals**, you choose when the agent must ask you before it acts. The agent program's own settings file is under **Instructions**.

## Stopping and deleting

When you stop or delete an agent, Catervas stops everything that the agent started. This includes programs that still run in the background. Catervas never touches another agent's programs. An agent that you stopped stays stopped, also after Catervas or your computer restarts. The exception is an agent that you set to start with Catervas.

::: danger Deleting an agent removes its files
Warning: Push any work that you want to keep to its repository before you delete the agent. Delete removes the agent's whole folder: its settings, connections, skills, conversations and the files in its project folder. The dashboard reminds you before you confirm.
:::
