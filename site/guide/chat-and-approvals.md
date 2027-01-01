---
description: How to talk to an agent, send messages while it works, give it files, approve or refuse its steps, and preview what it builds.
---

# Chat, approvals and previews

## Talking to an agent

Type in the box at the bottom and press Enter. The chat looks the same for every agent program behind the agent. It shows your messages, the agent's replies, each tool that the agent uses, and any request for permission. The replies come from the AI model that you connected to the agent, because Catervas provides no AI model.

You do not need to start an agent before you write to it. If the agent is stopped, type your message and press Enter. Catervas starts the agent, which takes a few seconds. Meanwhile, the message waits above the box under **Waiting for** the agent **to wake up**. When the agent is ready, Catervas sends the message into the conversation that you wrote it in. If the agent cannot start, the message stays above the box, and Catervas shows the reason. Then you can change the message, remove it, or send it again later. Any file that you attached goes with the message. **Start** and **Stop** stay in the agent's bar, for when you want to start or stop the agent without a message. If you reload the page while a message waits, its text is back in the message box, and Catervas does not send it by itself. If Catervas itself stops while the agent wakes up, Catervas wakes the agent and sends the message when it is back.

**New thread** opens the message box at once. You can type while Catervas starts the agent. If you press Enter before the thread is ready, your message waits above the box. Catervas sends the message when the thread opens.

If the thread cannot open, **Try again** asks Catervas to open it and send the queued messages. If you reload the same tab first, Catervas restores the queued text as a draft. Check the draft and attach any files again before you send it.

When you confirm **Delete**, the thread disappears from the list. If the service refuses the deletion, the thread returns and Catervas shows the reason.

If you type a message but do not send it, the message stays in the box when you leave the chat. You can open another tab, another agent or Home, or reload the page. When you return to that conversation, the words are there. Each conversation keeps its own unsent words. Only this browser keeps them, for up to 30 days. Catervas does not keep attached files this way, so attach them again before you send.

An agent can hold several conversations. Many settings take effect only when the agent restarts. A restart does not end a conversation. After a restart, write in the same conversation, and the agent continues and remembers the conversation. If an agent program cannot continue a conversation, the history stays readable, and your next message starts a new conversation.

In a workspace, Catervas adds a short note for the agent to the first message of each conversation. The note holds these items:

- the workspace's goal
- the threads that are not settled, with their open requests, and which of them wait on you
- the jobs that wake up today and tomorrow
- the workspace's [knowledge pages](/guide/artifacts#pages-every-agent-knows-about)

The agent can ask for the same note again later. The chat shows your message as you typed it, without the note. A run of a job or a loop gets a shorter note, with only the project description, the memory and a few lessons of the [Context center](/guide/context-center). The steps of the run stay as you wrote them.

A long conversation opens at its latest messages. To read further back, scroll up. Catervas loads the earlier messages when you reach the top. A **Show earlier messages** button at the top does the same. A very long answer also opens at its latest steps, and shows the steps before them as you scroll up.

You can write your next message while the agent still works. Press Enter as usual. The message then waits above the box and does not go to the agent yet. When the agent finishes its reply, Catervas sends the first waiting message. When the agent finishes with that message, Catervas sends the next one. As a result, the messages arrive one at a time, in the order that you wrote them.

Until Catervas sends a waiting message, you can change it or remove it:

- To change the message, press the pencil beside it. The message returns to the box, where you can change it.
- To remove the message, press the cross beside it.

Catervas keeps the waiting messages with their files. You can reload or close the page, or open Catervas in another tab or on your phone. The messages still go, each one time, and every open page shows them. If Catervas stops, it sends them after its next start. If the thread is deleted, its waiting messages are deleted, too.

If a question or an approval waits for you, the line above the message says that. The agent reads the message only after your answer. If the agent must do something else instead, press **No, and say why** on the approval. Those words reach the agent before a waiting message.

If a message cannot go, the reason shows under it. For example, the agent possibly reached its usage limit. The message then waits. Press **Send now** to try again, or take the message back with the pencil. If Catervas does not know whether the agent got a message, it does not send the message again by itself. It asks you to look at the thread first.

The Stop button ends the current reply, and then Catervas sends the first waiting message at once. If the agent stops and starts again while messages wait, Catervas sends them when the agent is back. If the agent cannot continue their conversation after the restart, the first message starts a new conversation. The other messages follow it there, in the same order.

### Sending a message into the agent's work

You can also correct or guide the agent while it works, without stopping it. The agent reads your message at its next pause, for example after a step finishes. Then it continues the same work with your words in mind. Claude Code and Codex can do this. For other agent programs, the message waits for the end of the reply, as above.

Claude Code reads the message at once. A command that still runs then continues in the background, and Claude Code goes on with the work when the command ends.

To send a message into the agent's work:

1. Write the message in the box while the agent works.
2. Press **Send now**, or press Ctrl+Enter (Cmd+Enter on a Mac).

A message that already waits above the box has a **Send now** arrow beside it, too. The chat shows the message at the place where the agent received it, with the words "Sent during the work" under it. Its files go with it. A command, such as `/compact`, always waits for the end of the reply. If the agent finishes before your message reaches it, Catervas sends the message as an ordinary message.

A message that you write in Discord or Slack while the agent works goes into the work in the same way, when the agent program can read it. Otherwise, the message waits for the end of the reply.

### Giving an agent a file

You can attach a file to a message in three ways:

- Press the **+** button beside the message box and choose a file.
- Drag a file from your computer onto the chat.
- Copy a picture or a file, then press Ctrl+V in the chat. On a Mac, press Command+V.

Ctrl+V is the quick way to send a screenshot. Take the screenshot, go back to Catervas and press Ctrl+V. Catervas names the picture "Pasted picture.png" and attaches it to your message. You do not need to click the message box first, unless the cursor is in another box. If you copy cells from Excel or text from another program, Ctrl+V pastes the text.

While you hold a file over the chat, a dashed frame says that you can drop it there. The message box on a workspace's Home takes files in the same way.

Catervas accepts these kinds:

| Kind | Endings |
| --- | --- |
| Documents | `.pdf`, `.docx`, and the older Word kind `.doc` |
| Tables | `.xlsx`, the older Excel kind `.xls`, and `.csv` and `.tsv` |
| Slides | `.pptx`, and the older PowerPoint kind `.ppt` |
| Text | `.txt`, `.md` and `.json` |
| Code | `.js`, `.ts`, `.tsx`, `.py`, `.html`, `.css`, `.sql`, `.sh`, `.yml`, `.toml`, `.xml`, `.log`, `.diff` and the endings of other common languages |
| Archives | `.zip` |
| Pictures | `.png`, `.jpg`, `.jpeg`, `.webp` and `.gif` |
| Videos | `.mp4`, `.m4v`, `.mov`, `.webm`, `.mkv`, `.avi`, `.wmv`, `.mpg`, `.mpeg` and `.3gp` |

A video can be up to 500 MB. Any other file can be up to 20 MB. One message can carry at most 10 files. Catervas refuses any other kind and any larger file, with a short sentence that says why. Catervas also refuses Office files that carry macros, which are small programs inside a file (`.docm`, `.xlsm` and `.pptm`). For such a file, first save it without macros, as `.docx`, `.xlsx` or `.pptx`. Then attach the new file.

Catervas does not open a `.zip` file. It saves the file for the agent, and the agent opens it when the work needs it.

Catervas does not judge a file by its name only. It reads the first bytes of each file to check that the file really is the kind that its name shows. As a result, Catervas refuses a program renamed to `.pdf`.

Each attached file shows above the message box as a small chip. The chip shows an icon for the file's kind, the file's name and its size. While the file goes to Catervas, the chip says "Sending…". You can send the message after every file arrives. To remove a file before you send, press the cross on its chip.

When you send, Catervas saves each file with that agent's own project files. Catervas also adds a line to your message that tells the agent the file's name, its size and its place. As a result, the agent reads the file. Catervas also tells the agent never to change your file itself. The agent must save any changed version under a new name beside your file.

Catervas keeps attached files out of git, the program that sends code to GitHub. As a result, an attached contract or list of customers does not go to GitHub together with the code. If you want an attached file in the project, such as a logo, ask the agent to copy the file into the project.

Most AI models cannot play a video. For a video, Catervas tells the agent to save still pictures from it and to look at those. The agent does this with **ffmpeg**, a free program for video. If ffmpeg is not on your computer, the agent tells you, and it installs ffmpeg only if you agree. Still pictures have no sound, so the agent possibly does not know what people say in the video.

In the chat, your message shows the same chips under your words. You can send files with no text, and a message with no files works as before. If you attach a file but never send it, Catervas removes the file after a day.

### Getting a file back from an agent

You can ask an agent in a workspace for a file, or send it a file and ask for a change. The agent then saves the result with its project files and gives it to you. Under the agent's reply, a card shows the file's icon, its name, its size, a line from the agent about it, and a **Download** button. The agent gives a changed file a new name, such as `budget (edited).xlsx`. The file that you sent stays as it was.

When the file is a picture (PNG, JPEG, WebP or GIF), the card also shows the picture above its name. As a result, you see the picture without a download. Click the picture to open it at full size in a new browser tab.

Catervas keeps a copy of the file as it was at the moment that the agent gave it. If the agent changes the file again later, the card still downloads the version that you got. The agent gives you the new version as a new card.

The card stays in the conversation, so it is still there when you open the conversation again. Anyone who can open the workspace can download the file. The button always saves the file to your computer, where you open it in your own program. Apart from pictures, Catervas never opens a file in the browser.

The agent can give the same kinds of file that you can attach, except code and `.zip` files. Each file that it gives can be up to 20 MB, videos too. Catervas asks you nothing when an agent gives a file, because the file only moves from the agent to you inside Catervas. An agent that is in no workspace cannot give files this way. Instead, it tells you in its reply where the file is in its project folder. An agent that started before your copy of Catervas had this feature needs a restart before it can give files.

### Opening what the agent made or changed

When an agent makes or changes a page in its workspace, a card under its reply names the page. The card also says whether the agent made the page or changed it. Press **Open** on the card to go directly to the page. Each page shows one time under a reply, however many times the agent changed it in that reply. If somebody deleted the page after that, the card says so and has no button. A change to a [guide](/guide/context-center#guides), which is a page for agents, shows no card. You find guides in the Context center.

Catervas adds this card by itself, however the agent made the change. For example, an agent can change a page with a script of its own. Then the card shows in the conversation that the agent replies in at that moment. If the agent replies in no conversation at that moment, no card shows.

You can also ask the agent to show you a page, for example "show me the launch plan". The agent then puts a card for the page under its reply. That card says only what the page is, because the agent did not make or change it.

When an agent makes or changes a page in Notion through its Notion connection, a card with the Notion logo also shows under its reply. Press **Open in Notion** to open that page in Notion, in a new browser tab. The card shows when Notion tells the agent where the page is, or which page changed. When Notion does not tell the agent this, no card shows.

### When something was not done

An agent can say that it did something when it did not. Catervas knows whether its own tools succeeded, so it puts a line with a warning mark under such a reply:

- **Not done** names the work of a Catervas tool that failed, for example "the job was not saved", and gives the reason. If the agent tried again and the second try succeeded, there is no line.
- **The last command of this reply did not succeed** names the command, for example a test that failed. A later command that succeeded removes the line.
- **No job is saved from this conversation yet** and **No loop is saved from this conversation yet** show when you asked for a job or a loop and none is there.

To continue, tell the agent what is missing, or do the work yourself on the page where it belongs.

### Reading the steps of the agent

While the agent works, the chat shows each of its steps in one line, in plain words. An example is "Ran `npm test`" or "Looked through the workspace". The word at the start of the line says how the step stands. When you answered the question of a step, the line shows your answer too: **You allowed it** or **You said no**. A step that you refused is not a failure, so it never says that it did not succeed.

Below the steps, **Working…** shows how long the agent works on your message. A long conversation does not fit in the memory of the model. The agent program then shortens it, and the step says so. This step can take some minutes.

To see the exact name of a step, rest the pointer on its line. To see what went in and what came out, click the line.

### Reading what the agent changed in a file

Click a step such as "Wrote `index.html`" in the chat. It opens and shows the lines that the agent changed in the file:

- A line that the agent added has a green background and the sign `+`.
- A line that the agent removed has a red background and the sign `-`.
- A few lines around each change show without a sign, so that you see where the change is.

A long change shows its start first. Press **Show all** below it to see the rest.

Two buttons are beside the name of each file that the agent wrote:

- **Open** shows the file as it is now. A Markdown file shows as formatted text and a picture shows as a picture. Any other text, such as the code of a web page, shows as it is written, and Catervas never runs it.
- **Download** saves the file to your computer.

Catervas opens only files inside the agent's project folder. The same lines show in an [approval](#approvals), before the agent changes the file. They also show when you click a step in the checkpoints card of [the panel beside the chat](#the-panel-beside-the-chat).

### Finding a message in a long chat

A few short lines stand at the left edge of the chat, in the middle of its height. Each line marks an important point:

- a message that you wrote,
- a pull request that the agent opened, shown as a dot in the colour of its state,
- a question for you,
- a file that the agent gave you,
- a new page, sheet or whiteboard.

The agent's replies have no line. The dark line shows where you are in the chat. The lines cover the whole chat, also the part that is not on the page yet. A long chat has more points than lines, so one line then stands for several points.

Rest the pointer on the lines to open the list of these points. Press a point to go to it. With the keyboard, press **Tab** to reach the lines and **Enter** to open the list. Then move with the arrow keys and press **Enter**. Press **Escape** to close the list.

To search the chat, press the small magnifier at the top left of the chat, beside the list of threads, and type. The search also reads the agent's replies. The lines now show only the messages that hold your words, and a count shows how many there are. Press **Enter** to go to the next one, and **Shift+Enter** to go to the one before. Press **Escape** to close the search. The search of your browser (**Ctrl+F**) stays as it was, and it reads only the messages on the page.

The lines show for a chat with four messages or more. A screen as narrow as a phone does not show them. A browser that you connect from another device shows lines only for the part that it has loaded, and no pull requests.

### Finding a conversation

The agent's conversations are in a menu above the chat, so the chat has the whole width of the page. The button at the top left names the open conversation. When no conversation is open, the button says **New thread**. Press the button to see the list.

On a screen 1024 pixels wide or wider, the open agent's conversations also show in a second sidebar, to the right of the first sidebar. This second sidebar lists the conversations in the same order as the menu, and it has its own search box. The search box, in the menu too, finds the titles of the conversations. Under **In messages**, it also lists the conversations with the words inside a message. Press one to open it at that message. Its pen button starts a new conversation. To hide the second sidebar, press the button at its top right. To show it again, press the agent in the first sidebar. On a narrower screen, the first sidebar lists the open agent's five newest conversations under its row. **All conversations** under them shows the rest.

At the top, under **Working now**, are the conversations where the agent is still busy. In these conversations, the agent works on an answer, or waits for you to allow something. Below them are all the others, under **Today**, **Yesterday**, **This week** and **Earlier**. The conversation that you or the agent wrote in most recently comes first. A conversation goes under the day of its last message, not the day that it began. For example, a conversation that you started yesterday and continued today is at the top of **Today**.

A conversation shows in one place only, so a conversation under **Working now** does not show again below. Below **Working now**, the menu lists only the 20 most recent conversations. To see older conversations, press **Show older** at the bottom of the menu. To find a conversation by its title, type in the search box at the top of the menu. The search looks through all the conversations, the older ones too. To choose a conversation with the keyboard, use the up and down arrows and Enter. Escape closes the menu.

While the agent is busy somewhere, the button also says in how many conversations it is busy, such as "2 working". As a result, you do not need to open the menu to know. **New thread**, at the right of the same line, starts a new conversation.

To delete a conversation, do these steps:

1. Open the menu.
2. Point at the conversation.
3. Press the bin button at the end of its row. On a phone, the button always shows.
4. When Catervas asks you, confirm.

You can also delete a conversation from the sidebar:

1. Point at the conversation in the second sidebar, or under the agent's row.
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

Press a pull request's mark to open it on GitHub. To read what it changes without GitHub, see [See what a pull request changes](/guide/github#see-what-a-pull-request-changes). If the conversation opened several pull requests, the mark shows the state that most needs you. Point at any mark to read what it means.

Catervas notices a push or a pull request when it reads the commands that the agent runs. Then it asks GitHub for the state of the pull request, with the GitHub account that you gave the agent. As a result, a pull request that you merge on GitHub turns purple here the next time the list loads. An agent with no GitHub account in Catervas still gets the mark. But the mark stays as it was when the agent opened the pull request.

## Automatic messages from Catervas

The Catervas logo and name show when Catervas asks the agent to continue. The message gives the reason.

1. Select the gear beside **Catervas**.
2. Check the workspace name. Both switches apply to all threads in that workspace.
3. Disable **Continue open requests** to stop automatic prompts when an agent ends a reply before it finishes a request.
4. If you also want to cancel automatic restarts after a usage limit, disable **Continue after reset**.

You can change either switch independently. Neither switch stops work in progress. The same switches appear in **Settings** under **Model center**.

If you disable **Continue after reset**, paused threads wait for your next message. If you enable it again, the change applies to future pauses. Each agent also needs **Continue after a limit** in its own Model center.

## Write to an agent from your own program

A program on your computer, such as a dashboard that you made, can send messages to one agent and show its answers. It never needs the sign-in of Catervas.

1. The program makes a secret key of 32 random bytes or more, and keeps it to itself.
2. The program gives the agent the SHA-256 fingerprint of the key, for example through its own MCP connection.
3. The agent sends the fingerprint to Catervas. Catervas asks you, in the chat and under **Waiting on you**, if the program can write to this agent.
4. After your yes, the program uses its key.

The key opens one agent. The program can send messages to it in your name, read the threads that it started and stop their work. It cannot answer an approval, read files or reach a different agent. To take the access away, open the **Customize** tab of the agent, then **Access**, then **Other programs**.

Warning: Allow only a program that you trust. The agent treats its messages as yours.

The address of Catervas and the number of the agent are in `CATERVAS_DAEMON_URL` and `CATERVAS_AGENT_ID` in the environment of the agent.

| Call | Who makes it | What it does |
| --- | --- | --- |
| `POST /agent/<agent>/chat-keys` with `name` and `fingerprint` | The agent, with `CATERVAS_AGENT_SECRET` | Asks you, and answers `waiting`, `open` or `refused`. Send it again to read your answer. |
| `POST /agent/<agent>/chat` with `id`, `text` and, for an existing thread, `thread` | The program, with its key | Sends a message and gives the thread. A message with an `id` that Catervas already took is not sent again. |
| `GET /agent/<agent>/chat` | The program | Tells if the key works, with the name and the state of the agent. |
| `GET /agent/<agent>/chat/<thread>?after=<last>` | The program | Gives the latest turns, or only the state when nothing is new. |
| `POST /agent/<agent>/chat/<thread>/stop` | The program | Stops the work of the agent in this thread. |
| `DELETE /agent/<agent>/chat` | The program | Gives its access back. |

Each call carries `Authorization: Bearer <secret or key>`.

## The agent program's own commands

Claude Code can shorten a conversation after a reply ends. This automatic step leaves the chat idle. If Claude Code prints a notice after this step, the notice shows in the chat, and the chat stays idle. If you send `/compact` yourself, the chat shows the step.

Agent programs understand short commands at the start of a message. An example is `/compact`, which shortens a long conversation. Type `/` in the message box. A list of commands and skills then shows. The box on Home has the same list, and so does the chat of a stopped agent. A command wakes a stopped agent, as a message does.

Type more letters to find a command by the start of its name, or by the start of a word in its name. For example, `/rev` finds `/code-review`. The commands that you use most come first.

| Key | What it does |
| --- | --- |
| Up and down arrows | Move through the list |
| Enter | Run the chosen command. If the command needs words after it, Enter puts it in the box, ready for the words |
| Tab | Put the chosen command in the box, ready for the words |
| Escape | Close the list |

Some commands show a second list. For example, `/model` shows the models, and the one in use has a check mark.

### Commands that Catervas runs

A few commands belong to the window of a terminal. Catervas does their work in the chat. If the program of the agent lists a command itself, the program runs it. Only `/model` and `/effort` are different: Catervas runs these for each program.

| Command | What it does |
| --- | --- |
| `/new`, `/clear` | Open a new thread. The old thread stays in the list |
| `/resume` | Go back to an earlier thread |
| `/model`, `/effort` | Change the model or the effort of this thread. On Home, the change is for new threads |
| `/permissions` | Choose what the agent can do without a question to you. The choice is also for [new threads](#modes) |
| `/plan` | Make the agent plan first and change nothing. The choice is for this thread only. Words after the command go to the agent as your message |
| `/status` | Show the model, the mode and the GitHub account |
| `/copy` | Copy the last reply. `/copy 2` copies the reply before it |
| `/export` | Save the thread as a text file |
| `/help` | Show the keys and these commands |

If you change the model or the effort while the agent writes a reply, the change waits for the end of that reply.

### Commands that the program runs

Catervas sends every other command to the program as you typed it. The answer shows in the chat. If a command does its work without an answer, the chat shows "Done."

The list shows the commands of Catervas first, then the commands of the program, the skills and the connectors. Each program has its own commands, so the list is different for each agent. The list also holds the skills and plugins that the agent has. It is empty until the agent opened its first conversation. Codex writes its skills with a `$` in front of the name, such as `$imagegen`. You can also type `$` to see only these.

- **A name that is no command.** Catervas does not send it. The text stays in the box, and a button lets you send it as a message.
- **A message that starts with a folder**, such as `/home/notes.md is wrong`. Catervas sends it as a message.
- **`/logout`.** Catervas asks you first, because the agent cannot answer after it.
- **Attached files.** A built-in command takes no files, so the files stay in the box for your next message. A skill gets the files.
- **A command while the agent works.** It waits for the end of the reply.

## The state of an agent

| Shown as | Meaning |
| --- | --- |
| Ready | Runs and waits for a message |
| Working | Does a task now |
| Working: waiting for a result | Its reply ended, but it waits on something that it started. An example is a command that still runs, or a time that it set to check again. It continues by itself when that event comes |
| Waiting for you | It asked permission for something and waits for your answer |
| Stopped | Does not run. Your next message starts it |
| Stopped with a problem | Its agent program stopped by itself. Catervas shows the reason |

When an agent waits for a result, its conversation shows the turning circle in the conversations menu, under **Working now**. The conversation itself also says so above the message box. If you do not want the agent to continue, press **Stop** there. You can still write to the agent while it waits.

### The panel beside the chat

When a conversation has content, a panel on the right of the chat shows the progress of the work. To fold a part at the top of the panel, click its name. The checkpoints card stays at the bottom of the panel, where you can always see it.

- **Requests**, at the top, lists the requests of the conversation, each with its mark, and a **Close** button beside each open request. While the thread is not settled, a line under the list says why: **Needs you**, **Idle**, **Waiting for merge** or **Working**, with a sentence when there is one. The panel opens for a conversation as soon as it has a request. [Threads](/guide/threads#requests) explains the marks. If you wrote your last message as a list and the agent recorded fewer requests than your list has points, the points stay below the requests. Then you can compare them with the reply.
- **Steps of the code work** shows for a thread that changes code. It says which of these steps Catervas saw: a recorded request, a branch of its own, a run of the tests, a pull request and the merge. A run of the tests does not mean that every test passed. Only a run that did not succeed has the mark for a failure. Catervas never takes these steps from the words of the agent.
- **Work for other agents** lists the work that this thread gave to other agents of the workspace, with its state and its result. Click a row to open the other agent's thread.
- **Subagents** lists each helper agent that the agent started in this conversation, when it started one. The list has two groups. **Working** comes first and holds the helpers that work now, in the order they started. **Finished** comes next and holds the helpers that are done, failed or stopped, the newest first. While a helper still works, **Finished** is folded: press it to open it. When the last helper ends, **Finished** opens by itself. Each row shows the helper's letter, its task and its state (Working, Done, Failed or Stopped). While a helper works, the row shows what it does now. When it ends, the row shows its number of steps and how long it took. The row also shows the helper's model. Click a row to open the helper's work beside the chat (see [Subagents](#subagents) below).
- **To do** shows the agent's own to-do list, when it keeps one. A tick shows beside each item that is done.
- **Outputs** lists everything that the conversation made or changed, newest first. These items are pages of the workspace, files that the agent gave you, and Notion pages. The newest item is a larger card. Click any item to open it, or to download a file.
- **Used in this conversation** shows the files that you attached and the connectors that the agent used, with their logos. It also shows how many web searches the agent made, how many web pages it read, and the skills that it used.
- **Checkpoints**, the card at the bottom, is the timeline of the agent's latest reply.

In the checkpoints card, each row is a step, in plain words. A row shows the logo of the connector that the step used, or a mark for the kind of step. It also shows how many files the step changed, and how long after your message the step finished. Catervas tells a series of steps of the same kind as one step, such as "Read 3 files". For commands, the row names them, such as "Ran 2 commands: npm test, git status". A step that did not succeed has the mark **Failed**. A step that you refused has the mark **You said no**. Click a step that changed files to see the changed lines.

While the agent works, the last row shows what it does now. When the agent program tells the cost of the reply, the card shows that cost too. Only the last eight steps show. To see all steps, click "earlier steps" above the card.

Outputs and Used cover the whole conversation, also the earlier parts that you did not scroll to. To close the panel, press the ✕ at its top. To show it again, press the **Progress** button beside **New thread** above the chat. Your browser remembers your choice. In a narrower window, the panel starts closed, and the **Progress** button opens it over the chat.

To make the panel wider or narrower, drag its left edge. You can also press Tab until the edge is chosen, then use the left and right arrow keys. To go back to the first width, double-click the edge. Your browser remembers the width. The panel cannot grow so wide that the chat beside it becomes narrower than 420 pixels.

### When a reply does not agree with its steps

An agent can write that work is done when it is not. Catervas knows which steps the agent took. In these cases, an amber line stands below the reply:

- The agent says that something is in **Artifacts**, but the reply made or changed no artifact.
- The agent says that another agent of the workspace checked the work, but that agent got no work from the thread.
- A subagent did not finish its work.

No line tells you that a reply ran no command or changed no file. To see what the agent did, look at the steps above the reply.

Catervas reads the words of the reply for this, so it does not find each false claim. A line can also stand below a reply that is correct. The line itself says only what Catervas knows of the steps.

### Use an answer in another thread

When the workspace has another agent that you can talk to, the button **Use in another thread** stands below the last reply. It lists the open threads of the other agents, and a new thread with each of them. Choose one, and Catervas opens it with the answer in the message box. Nothing goes to the agent before you press Send.

### Subagents

Some agent programs can give part of a task to a helper agent, called a subagent. For example, Claude Code can send a subagent to search the code while it writes a plan. Each subagent gets a letter (A, B, C and so on), so that you can tell them apart. A subagent is not one of the other agents of your workspace, and it does not have their instructions. Catervas shows each subagent in these places:

- In the panel beside the chat, in the part **Subagents**. This part is where you follow the subagents' work. When a subagent starts, the panel opens by itself on a wide screen. In a narrower window, the **Progress** button above the chat shows how many subagents work.
- In the chat, where the agent started it, as one line with the subagent's letter, its task and its state.
- In the subagent's own thread, which opens when you click its row in the panel or its line in the chat.

The thread shows what the agent asked the subagent to do, then the subagent's thoughts, steps and words, in the same form as the chat, then its answer. It updates while the subagent works. The main chat shows only the main agent's own words and steps. You cannot write to a subagent, so its thread has no message box. When a subagent needs your permission, the question shows in the main chat, where you answer it. The question names the subagent that asks and its task, such as "Subagent A (Count the changes)". On **Home**, on **Waiting on you**, on your phone, in Discord and in Slack, the question says that a subagent of the agent asks.

On a wide screen, the chat splits into two halves: the conversation on the left and the thread on the right. The panel beside the chat steps aside while a thread is open, unless the screen is very wide. To see another subagent, use the arrows at the top of the thread. To close the thread, press the ✕ or the Esc key. In a narrower window, the thread opens over the chat, and the ✕ takes you back.

A subagent in the background works on after the agent's reply ends. Its state stays **Working** until it ends.

**Models.** Claude Code can choose a model for a subagent, such as a smaller model for a simple search. The panel and the thread show the model of each subagent when the agent program tells it.

Catervas shows the subagents of Claude Code in this way.

## Threads

Each conversation with an agent is a **thread**. The agent keeps a short list of your requests in it, and Catervas follows the thread until every request is finished. [Threads](/guide/threads) explains requests, settled threads, **Waiting on you** and **Settled**.

## Approvals

When an agent wants to do something that needs permission, it stops and asks. The request shows in three places:

- in the chat
- on the **Home** page
- under **Waiting on you** in the sidebar on the left

**Waiting on you** has the answer buttons, so you do not need to open each agent to answer. The question shows all of the step, and a long one scrolls. The lines of a file that change show in the conversation. For the tool of a service, the question also shows what goes to the service, such as the address and the text of an email. For a command, the question shows the reason that the agent wrote for it, when there is one. That reason is a claim of the agent, so read the command too. While an approval waits, its thread is in the group **Needs you**. **Open the conversation** on **Waiting on you** opens the conversation where the agent asked the question, and shows the question.

When an agent asks to change a file, the request in the chat shows the file and [the lines that change](#reading-what-the-agent-changed-in-a-file). Read them before you press **Yes**. When the file exists already and the agent writes all of it again, Catervas compares the new text with the file, so you see only what is different. Catervas does not read a file outside the project folder of the agent. For such a file, the request says that you do not see what the file holds now.

When an agent asks to make or change a [job](/guide/workspaces#making-a-job), the request shows the job in plain words: its name, when it runs and its steps. For a job that exists already, the request also shows how the job is now.

### Saying no, and why

**No** refuses the step, and the agent decides what to do next. To tell the agent what you want instead, press **No, and say why**. Write your words in the box and press **Say no and send**. The agent gets your no and your words together. If the agent program takes no words during its work, the agent gets them after its reply. **Back** shows the answers again and refuses nothing.

This answer is in the chat, on **Home** and on **Waiting on you**. On your phone, in Discord and in Slack, press **No** and then write a message.

Each agent has one of three settings, in its Settings under **Safety**:

| Setting | What happens |
| --- | --- |
| Ask every time | The agent waits for your answer before any action that needs permission |
| Allow reading, ask for the rest | The agent reads and searches files without a question. To open a web page, change files or run commands, it waits for you. A web page counts because its address can send out what the agent read |
| Allow everything | The agent never waits |

A change takes effect the next time that the agent starts.

The same setting counts for the services that the agent connected, because the agent program asks before it uses them.

### Approvals in a job or a loop

A run of a [job](/guide/workspaces#when-a-run-waits-for-your-yes) or a [loop](/guide/loops#when-a-step-waits-for-your-yes) can start when you are not there. So at first a run does each step without a question, also a shell command or a dangerous step. Catervas gives the yes itself, and the conversation of the run shows each step. A job that starts from a comment on a pull request still asks, because other people write the comments.

You can change this under **Settings**, [**Questions**](/guide/settings#questions). A run then stops only before a dangerous step, or each time the agent's mode asks. Even then, the agent uses these tools of Catervas in a run without a question:

- It reads what the workspace holds, such as documents, sheets, guides and jobs.
- It makes, changes, renames and moves documents and sheets. Each change keeps the earlier version.

### Warnings on a dangerous step

Some steps can cause harm that nobody can repair. When Catervas knows such a danger, the request shows a warning in plain words above the answers. Catervas knows these dangers:

- a push that replaces the history of a branch on GitHub, or that deletes a branch
- a command that throws away changes that are not saved in a commit
- a command that deletes the project folder, the history of the project, the agent's home folder or files outside the project folder
- a command that stops programs by their name, on the whole computer
- a command that runs with the rights of the administrator, writes over a disk, or turns off the computer
- a program that runs straight from the internet
- a step that deletes a repository, makes it public or publishes a package
- a command that deletes a table or a database
- a change, a read or a delete of a file outside the project folder of the agent
- a search in a folder outside the project folder of the agent

A request with a warning has no answer that also covers the next times. You answer each such step on its own.

Caution: Read each step, also a step that has no warning. Catervas knows only common dangers, and it does not see what a script does.

## Questions and decisions for you

When an agent needs something from you, it asks on **Waiting on you**. It does not write the question into a page, where you can miss it. The agent can ask a question, ask for a decision between a few options or a yes or no, or give you a task that only you can do. An example of such a task is to make a Discord app or a Google app.

Each question waits in the thread that the agent asked it from. On **Waiting on you**, it shows on the thread's card, in the group **Needs you**. It also shows in the chat, under the agent's reply. Below the groups of threads, the page has these sections:

- **Asked in a chat**: a quick question from a conversation that no thread card shows, as a section below tells
- **Approvals**: an agent or a job step that waits for your yes, where no thread card shows it

The buttons at the top of the page go to each group and section. Each question has its answer buttons on the page:

| What the agent needs | How you answer |
| --- | --- |
| Your own words | Write in the box and press **Send answer** |
| One of a few choices | Press the choice. Where you can choose several, tick them and press **Send answer**. If no choice fits, write in the box **Or write your own answer** and press **Send my answer** |
| Yes or no | Press **Yes** or **No**. Or write your own answer in the box and press **Send my answer** |
| Something you must do | Do it, then press the button, such as **I made the Discord app**. Or write in the box and press **Send reply**, and the question stays open |

You can answer a question in the chat or on **Waiting on you**. In both cases, Catervas marks the question as answered in both places at once. The agent gets your answer one time only.

Each question has a box for your own words. If you write in the box and then press a choice, **Yes**, **No** or the button of a task, your words go with that answer as a note. If you write in the box and press **Send my answer**, your words are the whole answer, and the agent knows that you chose none of its choices. On a task, **Send reply** sends your words to the agent, and the question stays open until you press the button. Your answer goes directly back to the thread that the agent asked from, so the agent continues where it stopped. Catervas also writes your decisions and answers on the workspace's knowledge page "Decisions", so that every agent knows them. [Pages](/guide/context-center#guides) tells which answers go there.

### Quick questions inside the chat

When you talk with an agent, it can ask you a quick question at once, such as which of two ways to take next. The question shows as a card under the agent's reply. One card can hold up to four questions. Each question offers one of these kinds of answer:

- a few choices, of which you choose one
- a few choices, of which you tick several
- **Yes** and **No**

If the card holds one question with one answer, a press on a choice sends it at once. In other cases, choose an answer for every question and press **Send answers**. Each question, a yes or no question too, also has a box, **Or write your own answer**, for when no choice fits.

Your answers go to the agent as your next message in the same conversation, so you see them in the chat. The card then says that you answered it. If the agent still replies when you answer, your answers wait until the agent finishes. If you write in the chat instead of on the card, the card closes. As a result, an old answer cannot reach a conversation that continued without it.

An agent can show several cards at the same time. Your answer to one card leaves the other cards open, so you can answer them one after the other.

Until you answer, **Waiting on you** also shows the same questions on the card of their thread, under **Needs you**. A question that no thread card shows is under **Asked in a chat**. So you can answer them there, and you do not need to open the conversation. An answer in either place closes the card in both places. Discord and Slack show no cards, so there the questions show as text, and you answer in words.

## Modes

Each agent program also has its own modes. A mode decides when the agent stops to ask you and how freely it works. The modes are different for each program, so Catervas shows the modes that the agent's program offers. Choose a mode from **Mode**, under the message box in the chat, next to the model. **Mode** shows the mode of the open thread. A change applies at once, also in the middle of a reply. New threads of the agent then open in this mode too, so you do not choose it again. The other threads that are there already keep their modes. **Plan** is for the open thread only. If you want each choice to stay in its own thread, switch that on under **Settings**, [**Questions**](/guide/settings#questions).

In a new chat, the mode that you choose is for the thread that your first message opens. When you choose nothing, a new thread opens in the mode of the agent. To change that one, open the agent's **Customize** tab, then **Safety**, and use **Mode of new threads**. Threads that are open keep their own mode.

A thread keeps its mode when the agent or Catervas restarts. If the program does not accept the mode, Catervas holds your message back and says so. A thread never works in a freer mode than the one that you chose. A job, a loop and a subagent also stay in the mode of their thread.

| Program | Its modes |
| --- | --- |
| Claude Code | **Manual** asks before it makes changes. **Accept edits** changes files and does not ask, but still asks before it runs commands. **Plan** writes a plan and asks you to approve it before it changes anything. **Auto** lets Claude decide what needs a question. **Bypass permissions** never asks. |
| Codex | **Read-only** asks before it changes a file or uses the internet. **Workspace access** changes the project files and asks for anything outside them. **Auto review** asks only about actions that it thinks are unsafe. **Full access** never asks. |

The mode decides what the agent asks about. The approvals setting above decides who answers those questions. **Safety** shows the two together. A mode that never asks sends you nothing to answer, so the approvals setting has no effect in it. The list of modes has a warning at such a mode, and the warning also shows under the message box.

Claude Code can use **Auto** only at Anthropic's own address. When the settings of the agent name another address, the list says so at **Auto**.

### Plan mode

In plan mode, the agent examines the project, writes a plan and then asks to leave plan mode. The request shows the plan. Its buttons choose how the agent works when it does the plan. For Claude Code, the buttons say this in plain words, and each one stands for a mode:

| Button | Mode |
| --- | --- |
| **Yes, and ask me before each change** | Manual |
| **Yes, and change files without a question** | Accept edits |
| **Yes, and Claude decides when to ask me** | Auto |
| **Yes, and never ask me again** | Bypass permissions |

A button that begins with **Yes, forget the conversation so far** also removes the conversation from the memory of the agent. The agent then has only the plan.

To change the plan, press **No, and say why** and write what is different. In a chat, this request always waits for you, even for an agent set to **Allow everything**, because an approval that nobody sees skips the plan. The same rule applies when Claude Code asks to enter plan mode by itself.

The chat shows the plan. Waiting on you, Discord and Slack show only the buttons, so open the chat to read the plan.

After you approve, the agent's program changes to the mode that you chose, and **Mode** shows it. That choice belongs to that conversation. A new conversation starts in the agent's own mode again. An agent whose **Mode of new threads** is Plan starts each new conversation with a plan. A conversation that left plan mode stays out of it when the agent restarts, until you choose a mode again.

## If Catervas itself restarts

Agents do not need Catervas to stay up. A task in progress continues while Catervas is stopped or while it gets an upgrade. When Catervas is back, the dashboard shows everything that happened. An agent that needs permission waits until then.

## If your computer restarts, or you restart an agent

A reboot of your computer does stop the agents. Catervas does not start by itself after a reboot, unless you switch on [Start with this computer](/guide/settings#start-with-this-computer). When Catervas starts again, it starts every agent that was on before. It also writes in each conversation that was in the middle of a task, to tell the agent to continue. You do not need to write to each agent yourself. The same happens when you press **Restart** on an agent in the middle of a task. Catervas can first ask you and name the threads whose work stops, if you switch that on under **Settings**, [**Questions**](/guide/settings#questions). When the agent is back, Catervas tells it to continue.

Some changes wait until the agent starts again, for example a changed approvals setting. A new skill does not wait: it reaches an agent that runs at once. A connector of your Claude account and a model key usually do not wait either: each conversation takes them with its next message. The pages [Connectors and skills](/guide/connectors-and-skills) and [Model center](/guide/signing-in) name the exceptions. A line above every page of the agent says so, with the button **Restart now**. The line stays until the agent starts again, also after a reload of the page. It also goes away when you set each choice back to what it was. To keep the change but hide the line, press **×**. The change then waits for the next start, and the line comes back only when something else changes. The phone shows it too, without the button.

Catervas restarts an agent by itself after some changes, such as a new sign-in to Claude. It then waits until the agent finished its work, and until you answered its questions.

This rule also covers a conversation whose reply ended while the agent still waited for something that it started. Examples are a command that still ran in the background, or a time that the agent set to look again. A restart stops that command or that wait, so Catervas tells the agent what stopped. Then the agent checks what is already done. It does the work again if it is still necessary, and then it continues.

The rule is about who caused the interruption. What you stopped stays stopped. Catervas does not start an agent that you stopped, or continue a reply that you stopped, until you say so. What Catervas interrupted, Catervas starts again by itself. If you close Catervas with `scripts/stop.sh` or **Quit Catervas** while an agent works, the agent stays stopped, and [its thread waits for you](/guide/threads#work-that-a-restart-stopped) with a **Go on** button.

Know these three things:

- The message tells the agent to check what is already done before it repeats anything. The reason is that nobody knows if the interrupted step finished.
- Catervas withdraws a request for permission that waited, together with the interrupted task. As a result, the agent asks again if it still needs the permission.
- Some agent programs cannot continue a conversation. Catervas starts such an agent but does not write to it, so you must give its task again.

## Many threads at the same time

You can keep as many threads open as you want. A thread that nobody uses goes to rest: Catervas closes it in the agent's program and gives its memory back to your computer. Your next message opens the thread again, usually in less than a second. The agent still knows the whole conversation.

- A thread goes to rest about an hour after its last word. If your computer has little free memory, a thread that is quiet for 20 seconds can rest.
- A thread never rests while the agent works, while it waits for a permission from you, or while something that it started still runs.
- The first thread after a start of a Claude Code agent does not wait for the agent's own connectors. Catervas remembers what each connector on your computer offers, and asks it again behind the open thread. If a connector has other tools since then, the thread learns them some seconds later. New instructions of a connector reach the threads that you open after that. The same is true for the files and data that a connector gives to read, when it gave none before.
- Rest closes what a connector keeps open for the thread, such as a browser page. When memory is short, Catervas waits 10 minutes before it closes such a thread. The agent can open the page again.
- Many messages at the same time can need more memory than your computer has. Then some of them wait for a short time. If there is still too little memory after 30 seconds, Catervas does not send the message and tells you so. Your text stays, so you can send it again when other threads are finished.

## Previews

When an agent starts a web server, for example to show an app that it builds, a link such as **Port 21000** shows. The link is at the right of the line above the chat, beside **New thread**. Press the link to open what the agent serves. When the agent serves more than one thing, the line shows **Previews** and their number instead. Press **Previews** for a short list with a link to each, such as "Open port 21000".

Each agent has its own block of twenty network ports, and Catervas tells it the first port. As a result, servers that different agents start do not collide. Catervas cannot force a program to stay inside its block. So a program that demands a fixed port can still collide with another program.

A preview opens under the other name of your own computer. When the dashboard is open at `127.0.0.1`, the preview opens at `localhost`, and the other way round. Both names reach the same computer, but the browser treats them as two sites. As a result, the browser never sends the dashboard's sign-in to the agent's server. Otherwise, the server can get that sign-in and act as you in Catervas.

The list shows only servers inside the agent's own block. Development tools also open their own ports, for a debugger or to talk to their helpers. The list omits those ports, because they hold nothing for you to look at. If a server that the agent started does not show, ask the agent to run it on its `PORT`.

## Instructions and settings

Every agent program has a file of standing instructions, which the agent reads at the start of every conversation. Each agent has its own copy, and you can change it in its Settings under **Instructions**. In this way, two agents on the same program can get different instructions. For example, one agent acts as a reviewer and one as a writer.

A new agent's instructions already ask it to write to you as one engineer to another. The agent puts the main point first, shows the reasoning behind a conclusion, and uses exact technical terms without a definition. If you want simpler words, ask for them in the box, and the agent explains the technical terms. In the instructions, this text is folded below the box, under **Catervas also tells it how to write to you**. The box holds only your own words. To change or remove the text of Catervas too, open it and press **Change this text**.

Each time an agent starts, Catervas also tells it that it works inside Catervas. The note tells the agent these items:

- its name and where its project files are
- the ports that it can use for a server
- its workspace and GitHub account
- that you read its work in the chat, not in a terminal
- to ask you to add a connection in Catervas, and not to ask for a password

An agent in a workspace also learns that it can make [pages](/guide/artifacts) for you, in the same style. When you ask such an agent for a document, it makes a page in Catervas. It does not make a file or use another service, unless you ask for that. You do not need to write any of this yourself.

Claude Code gets this note together with its own built-in instructions, so the note does not show in the instructions file. Codex finds the note at the top of its instructions file, between two marker lines. Catervas writes that part again at every start, so a change inside it does not last. Write your own instructions below it.

### The soul every agent is given

That same note also gives every agent a soul. The soul tells how the agent behaves with you, and the rules that it obeys when it writes to you. It asks the agent to be direct and honest. Each reply must be as long as the request needs, without filler and repetition.

The agent assumes that you have engineering training and can read code. It writes "API gateway", not an everyday word in its place, and it defines only terms that are rare or specific to your project. In a text for a reader who is not an engineer, such as a customer, it explains the technical terms. It says plainly when it is not sure. It reports what failed or what it did not check, and it agrees with you only when you are correct.

The writing rules follow ASD-STE100 Simplified Technical English. Aircraft makers wrote this standard so that people of any first language can read their manuals. The agent uses exact technical terms, simple words for everything else, and one name for each thing. It writes short sentences: no more than 20 words for a step that you must do, and 25 words for other sentences. It writes in the active voice, without contractions or semicolons. No paragraph is longer than six sentences.

Steps for you are a numbered list of commands, and a risk starts with "Warning:" or "Caution:". Code, commands, file names and quoted error text stay exact. When you ask, website text, advertisements and emails in your own voice can use another style.

Every agent has the soul, for every agent program. An agent that already runs takes the soul the next time it starts. Until then, a conversation that is already open continues as before. The writing rules win over an agent's own instructions. On the length, the detail and the tone of a reply, the agent's own instructions win.

## The agent program's own options

Each agent program has its own options, such as which mode to work in. They show in the workspace's **Settings**, under the name of each agent, when the agent runs and has a model. The keys and plans come from each agent's Model center, so these options hold no key and no account. A change there is for new threads. An open thread has its own mode, model and effort under the message box in the chat. Click one to see its choices, each with a short description. Then click the one that you want. The arrow keys and Enter work too.

On **Home**, use `/model` to choose the model for new threads of that agent. Existing threads and jobs that specify a model keep their choices.

A model that the agent itself names, in its settings file or in an environment variable of that file, wins over the choice of Catervas. If you did not choose a model and the agent names none, new Claude Code threads start on **Opus 5.6**. New Codex threads start on **GPT-6.3-Astra**. If your account does not offer that model, Catervas keeps the usual choice.

New Astra threads use **Persistent** effort when Codex offers it. You can change the effort under the message box. Jobs keep their own effort settings.

**Default (automatic)** lets the program choose a model. For Codex, this choice restores the model that Codex supplied when the thread opened or resumed. For a named model, Catervas asks the program to confirm your choice before each message.

Catervas gives your model to Claude Code when it opens the thread, so the thread starts on that model. The model menu under the message box shows the model of the thread. A reply shows nothing about its model.

Catervas still compares each reply with your choice, where the program reports the model of the reply. If a reply came from a different model, a card above the message box says so, and your next message waits until you choose. The previous reply can still count towards your usage.

The card has a **Use** button for the model that you chose, and one for the reported model when the program offers it. **Let the program choose** gives the choice to the program. You can also select another model from the menu. If a message waits, it goes after your choice. **Take the message back** puts it in the message box again.

Each thread keeps its own mode, model and effort. For example, one thread can use Opus while a research thread uses Sonnet. A change under the message box applies only to that thread. A new model or effort applies from the next message, and a new mode applies at once. The agent does not restart.

If the agent still writes a reply, the menu marks a new model or effort **(next message)**. You can close the tab. Catervas applies your last choice before it sends the next message in the queue.

If the model provider still refuses the chosen model, the agent's answer says so in a plain sentence. Then do one of these steps:

- Choose another model under the message box.
- Add a key that can use the model, in the agent's Model center in the workspace's **Settings**.

## The Terminal tab

Each agent has a **Terminal** tab. This tab is a command line that runs inside that agent's own environment, with its home folder and project folder. Ordinary use never needs it. The tab is there for tasks that work only in a terminal. An example is an agent program whose sign-in has no button in the dashboard.

## The Customize tab

The **Customize** tab holds everything that you can change about the agent: **Details**, **General**, **Instructions**, **Access**, **Safety** and **Manage**. It is the only place for the agent's settings. **Customize** and **Details** in the agent's **⋯** menu open this tab, and so does the agent's state beside its name. **Delete…** in the menu opens **Manage** with the question already showing. When you open the tab yourself, it opens on **Instructions**.

**Instructions** shows the agent program's own instructions file, such as `CLAUDE.md` for Claude Code. The agent reads this file at the start of every conversation. Below it, **Add a file** makes another instructions file beside it. Type a name such as `RULES.md` and press **Add**. The new file shows as a card of its own, where you write it, save it, or delete it. If the name has no `.md` ending, Catervas adds it.

Each file belongs to this agent only, so a change to it changes nothing for any other agent. Added files work with Claude Code, which reads every file in its rules folder as more instructions. Codex reads only its one instructions file, so the tab offers no added files for it.

Claude Code normally also reads the instruction files in the folders above the project folder. Those can be your own files, so Catervas switches them off for each agent.

Under **Safety**, in **Approvals**, you choose when the agent must ask you before it acts. **Mode of new threads** is below it. **Allowed for good** lists each step that the agent does not ask about again, because an answer of yours said so. Press **Ask me again** beside one, and the agent asks about it again after its next start. The agent program's own settings file is under **Instructions**.

## Stopping and deleting

When you stop or delete an agent, Catervas stops everything that the agent started. This includes programs that still run in the background. Catervas never touches another agent's programs. An agent that you stopped stays stopped, also after Catervas or your computer restarts. The exception is an agent that you set to start with Catervas.

::: danger Deleting an agent removes its files
Warning: Push any work that you want to keep to its repository before you delete the agent. Delete removes the agent's whole folder: its settings, connections, skills, conversations and project files. The dashboard reminds you before you confirm.
:::
