# Control your agents from your phone

You can talk to your agents from your phone. The agents, your files and your threads stay on your computer. The phone app is not in the app stores yet.

Phones are open to a few accounts only for now. **Settings** shows **Phones** only on a computer that is signed in to such an account.

## What you need

- A [Catervas account](/guide/catervas-account). Sign in to the same account on your computer and on your phone.
- The Catervas app on your phone.
- A computer that is on, awake and online. When it sleeps, the phone says that the computer is away.

## Sign in on your phone

1. On your computer, sign in to your Catervas account, if you did not do that yet.
2. Open the Catervas app on your phone.
3. Press **Sign in**. A page of catervas.com opens.
4. Sign in to the same account, then press **Sign in on this phone**.

Your computer then shows in the app by itself. Each computer that signs in to the account later shows too. An account can have five phones.

Warning: Keep your Catervas account safe. A person who signs in to it on a phone can control your agents and add connectors, and your agents can run commands on your computer.

You get an email for each phone that signs in. To give your own yes first, open **Settings**, then **Accounts**, then **Phones**, and switch on **Ask here before a new phone connects**. Your phone then shows a code of eight digits. Allow it only if your computer shows the same code. To let no phone in, switch off **Let phones reach this computer**.

## Use a code instead

A phone can also reach one computer without a sign-in on the phone.

1. On your computer, open **Settings**, then **Accounts**, then **Phones**.
2. Press **Add a phone with a code**. A code shows.
3. In the app, press **Use a code from the computer**.
4. Point the camera at the code.

The code works once, for five minutes. Do not share it.

## What a phone can do

- Read your threads and see new replies as the agent writes them.
- Send a message, and stop an agent that works.
- Run a command with `/`, and choose the model and the effort of a thread.
- Answer a question, and approve or refuse an action.
- Settle a thread, and start or stop an agent.
- Read the artifacts of a workspace. Switch a job of its schedule on or off, or run it now.
- Make a workspace, sign its agent in to Claude or ChatGPT, and add connectors.

### The first screen

The app opens with a new thread in one of your workspaces. Write what must happen and press the arrow. The name of the agent is below the message box. Press the name to choose another agent of the same workspace.

### Commands

Press the `/` button in the message box, or type `/`. A list of commands opens above the box. Type more letters to make the list shorter, then press a command to run it.

- `/new` and `/clear` start a new thread. `/resume` goes back to an earlier one.
- `/model` and `/effort` show what you can choose. The choice holds in that thread only. On the first screen, it holds for the thread that your message starts.
- `/copy` copies the last reply. `/status` shows the agent, the model and the effort.
- The commands of Claude Code or Codex, and the skills of the agent, are in the same list.

If the agent writes a reply, you cannot change the model of that thread. Choose the model when the reply ends. The list shows the models of the account or key that the agent uses now. Choose another account or key on your computer.

Four commands work on your computer only: `/permissions`, `/plan`, `/export` and `/logout`.

### The sidebar

Move your finger from left to right, on any screen, and the sidebar opens. The button at the top left does the same. The sidebar holds one workspace:

- **The name of the workspace** at the top. Press it to change to another workspace. A number beside a workspace says how many things wait on you there.
- **Waiting on you** shows each question and each approval. You answer there. The work that goes on is below.
- **Settled** shows the finished threads and what came of them.
- **Artifacts** shows the documents and sheets of the workspace, to read.
- **Schedule** shows each job, when it wakes up and how its last run ended.
- **Agents** shows each agent with its five newest threads. Press **View more**, or the name of the agent, to see all of its threads.
- **Your computer** at the bottom. Press it to change the computer, add one, or manage your account.

### Make a workspace

1. Open the sidebar and press the name of the workspace.
2. Press **New workspace**.
3. Write a name, choose a colour, and choose Claude or ChatGPT for its agent.
4. Press **Make workspace**.
5. Sign the agent in. The next part tells how.
6. Add connectors, or press **Start in** and add them later.

The program of the agent, Claude Code or Codex, must be on your computer. If it is not there, the app says so.

### Sign an agent in to Claude or ChatGPT

Press the name of the workspace in the sidebar, then **Claude and ChatGPT**, then the agent.

- **Claude:** press **Open Claude's page** and approve there. The page shows a code. Copy it, come back to the app and press **Paste the code**.
- **ChatGPT:** the app shows a code. Press **Copy the code and open the page**, paste the code on the page and approve. The app then goes on by itself. If the page refuses the code, permit sign-in with a device code in the security settings of ChatGPT.

The sign-in stays on your computer, with that agent only.

### Add a connector

1. Press the name of the workspace in the sidebar, then **Connectors**.
2. Find the service and press it.
3. Press **Sign in**. The service's own page opens in the app. Approve there.

Every agent of the workspace can then use the service. Some services, such as those with **Continue with Google**, refuse to open inside an app. Then press **The page does not work here**. The page opens in the browser of your phone. After you approve, the browser shows a page that does not open. Copy the address of that page and paste it in the app.

The list holds the services that sign in on a page. A connector that needs a key is added on your computer. A connector without a sign-in stays in the list under **Needs a sign-in**. Remove it on your computer, if you do not want it.

A phone cannot read or enter your keys. It cannot remove a connector, change a setting, export anything or open a command line. It also cannot delete an agent or add another phone.

## Remove a phone

1. Open **Settings**, then **Accounts**, then **Phones**.
2. Press **Remove…** beside the phone.
3. Confirm.

The phone loses its connection at once. A phone that signed in to your account is signed out, so it reaches none of your computers. If you lost your phone and you are away from your computer, remove it on your account page at catervas.com. An open connection then ends within five minutes.

## What catervas.com sees

Your phone and your computer do not connect directly. Both connect to a relay at catervas.com, which passes their messages on. The messages are encrypted on your phone and on your computer, so the relay cannot read them. It keeps none of them.

The relay knows which phone and which computer connect, when they connect, and how much they send. Your account keeps the name of each phone and the public half of its key.

An agent that runs on your computer without a container works as your own user. Such an agent can reach what you can reach, and that includes this setting. Look at the list of phones now and then, and remove a phone that you do not know. An agent in a container cannot reach it. See [Where agents run](/guide/where-agents-run).

A computer that is signed in keeps a connection to the relay, so that your phone finds it. With **Phones** switched off, or without a Catervas account, your computer makes no such connection.

## If something is wrong

- **"Update Catervas first."** The Catervas on your computer is older than the app. Update it on the computer. Your threads work on the phone in the meantime.
- **"The computer is away."** The computer is off, asleep or offline. Wake it. The phone connects again by itself.
- **"Your computer does not let this phone in."** Somebody removed the phone on the computer or on the account page, you signed out of your account on the computer, or phones are switched off there. If phones are switched off, switch them on, then press **Try again**. If not, sign in on the phone again, or use a new code.
- **"Allow this phone on the computer."** You asked to say yes first. On the computer, open **Phones** and press **Allow**.
- **"This code is used or too old."** Press **Add a phone with a code** again and scan the new code.
