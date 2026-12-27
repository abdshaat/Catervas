# Troubleshooting

Start with:

```bash
scripts/catervas.sh doctor
```

Open a terminal in the `Catervas` folder before you run a script on this page.

The check lists what it looked at and marks each item that needs a fix with ✗. An arrow marks a step that is left for you, such as an agent that has no model yet. It says in plain words what each problem causes. While Catervas runs, the dashboard has the same check. To use it, open **Settings** at the foot of the sidebar and choose **Setup check**, under **Catervas**.

## When something you asked for fails

Catervas shows a notice at the top of the page. If an agent's Settings are open, the notice shows at the top of those Settings. The notice stays until you press the **×** at its end. It also goes when you try the same thing again and it works. Nothing else removes the notice. So each notice that you see is about a problem that is not corrected yet.

## Common problems

### "Catervas is not running"

Start it with `scripts/start.sh`. If it does not start, the command says why and what to do. [When setup goes wrong](/guide/getting-started#when-setup-goes-wrong) lists each message.

### "Node.js 22 or newer is needed"

Install a current Node.js release, then run the command again.

### "Lost the connection to Catervas, trying again…"

This line shows at the top of the dashboard when the dashboard cannot reach Catervas any more. For example, Catervas stopped, or the computer went to sleep. While the line is there, the page can show old information. Agents that ran at that time continue to run.

Start Catervas again with `scripts/start.sh`. The dashboard tries again every few seconds. When it reaches Catervas, the line disappears and the page updates itself. You do not need to reload.

### "The dashboard cannot reach Catervas"

What you tried got no answer. Run `scripts/start.sh` in the Catervas folder, then try the same thing again.

### "Catervas did not receive the whole file"

Catervas runs, but the connection broke while the file was on its way. Attach the file again. If it fails again, run `scripts/stop.sh`, then `scripts/start.sh`. The same can happen with a picture or a voice recording.

### "Part of the dashboard could not be loaded"

The dashboard opened, but it failed to read one of its lists. So possibly that list shows no items. Press **Try again** on the line.

### I lost the dashboard link

Run `scripts/start.sh`. It prints a new link and opens the dashboard. A link works once, and only for 10 minutes, so an old link does not let a browser in.

### The dashboard asks for its link again after an update

Catervas changed how a browser signs in on 25 December 2026. Before, a page that an agent showed on this computer was able to use the sign-in of the dashboard. As a result, each browser that signed in before that change must open a new link, one time. Run `scripts/start.sh`. The desktop app signs in by itself.

### An agent stays on "Starting" after Catervas started

The program of that agent does not answer. The dashboard opens without it, and your other agents take messages. Catervas gives the agent about 15 seconds. Then it stops the program and starts the agent again. You can write to the agent meanwhile. Your message goes when the agent is ready. Other changes, such as a new agent or a saved setting, also wait until then.

### An agent program is missing from the list

Catervas shows only the agent programs that it found on your computer. Check that the program is installed and works in a terminal. Then run `scripts/catervas.sh doctor`.

### "Claude Code is not installed yet"

Catervas could not install the agent program. The words after this sentence say why, for example that the computer could not reach the download page. Correct that, then press **Try again**, or the button on the first page.

You can also install the program yourself:

1. Copy the command that the page shows.
2. Open a terminal, paste the command and press Enter.
3. When it finishes, press the button in Catervas again. Catervas finds the program and goes on.

**What the installer said** shows the last lines of the installer. If you ask for help, copy these lines.

### "Claude Code … is too old for this version of Catervas"

A Claude Code agent needs Claude Code 2.1.328 or newer on your computer. With an older version, the agent does not start.

1. Open a terminal on your computer.
2. Run `claude update`.
3. Start the agent again in Catervas.

Your conversations stay as they were.

### A thread pauses after a model change

If a reply names a different model, Catervas pauses the next message. Choose **Retry** to keep your choice or **Use** to accept the other model for this thread. **Cancel** removes the messages in the queue. See [Model choices](/guide/chat-and-approvals#the-agent-program-s-own-options).

### Gemini does not start

Choose **On this computer**. Gemini cannot run in a Docker container. Check that the agent has a [Gemini API key](/guide/quick-start#gemini) in its **Model center**. If Antigravity CLI does not accept API keys, update it.

### An agent says that it has no model

Add a key or a plan in the agent's Model center, in the workspace's **Settings**. Each agent takes its model only from its own Model center, so a sign-in to the program on your own computer does not give an agent a model. See [Giving agents a model](/guide/signing-in).

Catervas puts the message that you sent back in the message box. When the agent has a model, you can send the message again without typing it.

### "This conversation was cut off, because the program behind it stopped"

The agent program behind one conversation stopped, but the agent itself continued to run. This can happen when the computer runs short of memory or of room for new programs. Catervas noticed the stop when you next wrote in the conversation. It continued the conversation from the agent program's own record. Then it sent your message again, so you do not have to do anything.

The agent lost the work that it did at the moment its program stopped. If you still need that work, ask again. If the line says that Catervas cannot continue the conversation, start a new conversation.

### The container choice is switched off

Docker is not installed, or Docker does not run. Start Docker, then make the agent again.

### "Docker has no addresses left for a new network"

Each agent in a container gets a network of its own. Docker's usual address ranges hold about 30 networks. After those, Catervas gives each new agent a small block of addresses from the range 10.213.0.0/16. That range holds about a thousand more networks. You see this message only in two cases:

- All of those addresses are in use too.
- Another network on your computer already covers that range.

To make room, do one of these:

- Stop the agents in containers that you do not need.
- Remove the networks that no program uses, with `docker network prune`.

Then start the agent again.

### Two agents clash over the same network port

Agents that run on your computer share its network. So if two agents each start a server on port 3000, the two servers collide. Catervas gives each agent its own block of ports. But a program that insists on a fixed port ignores that block. To prevent the clash, run one of the agents in a container. That agent then gets a network of its own.

### Catervas shows steps instead of signing in

catervas.com is not ready to sign you in to GitHub. So Catervas shows the steps to make a free app of your own. Follow these steps one time. See [Signing in to GitHub and email](/guide/own-apps).

### "Catervas could not reach catervas.com to renew this sign-in"

catervas.com renews the sign-ins that you made through it. For a moment, Catervas failed to reach catervas.com. Catervas keeps the sign-in and tries again the next time it needs it. If the problem continues, check this computer's internet connection.

### "catervas.com did not renew this sign-in: …"

catervas.com answered but did not renew the sign-in. The message gives the reason after the colon. Possibly Microsoft or Google did not answer catervas.com. Or possibly this copy of Catervas renewed its sign-ins more often today than catervas.com allows one copy. Catervas keeps the sign-in and tries again the next time it needs it.

### "Usage limit reached: the model refuses more work for now"

Your Claude plan used all of its usage for now, such as its 5-hour limit. Catervas stops the reply, because the model does not answer until the time in the message. The time is in UTC. Catervas continues the conversation by itself after that time, also when the limit stops a helper that works in the background after the reply ended. If you switched **Continue after a limit** off, send your message again. If your plan pays for extra usage, the agent goes on working and you do not see this message.

Claude Code can also say "You've hit your 5-hour limit", with the time of the reset on your computer's clock. Catervas takes both messages for a limit. If the agent's Model center has another key that it can use, the agent moves to it and sends your message again. See [The order, and what happens at a limit](/guide/signing-in#the-order-and-what-happens-at-a-limit).

### "Could not sign in"

The agent's program refused the message because it has no working sign-in to an AI account. Possibly the agent's Model center holds no key that the program can use. Or possibly the key or subscription no longer works, for example because its maker ended the token. Open the Model center, check the key, and then send your message again.

### "Catervas has made … calls to … with this sign-in in the last 24 hours"

Catervas limits how often it calls each service, so that one agent cannot use all that the service allows. The message says when Catervas can call again. See [How often Catervas calls each service](/guide/own-apps#how-often-catervas-calls-each-service).

### "Catervas started … GitHub sign-ins"

GitHub allows Catervas's app only a few sign-ins an hour, for all users together. So each copy of Catervas asks for at most 10 new sign-in codes an hour and 20 a day. If you cancel a code, the same workspace or agent shows it again, and it does not count. Wait until the time that the message gives, which is your local time. Or use an app of your own with GitHub under **Settings › Accounts › Your own app**.

### "That does not look like a … Client ID"

The value that you pasted is not the app's ID, or a part of the ID is not there. Copy the ID again from the service's page. Microsoft calls it **Application (client) ID**. Google, Slack and GitHub call it **Client ID**.

### "GitHub refused, because Device Flow is not switched on for your app"

1. Open your app on GitHub (**Settings**, **Developer settings**, **OAuth Apps**).
2. Tick **Enable Device Flow**.
3. Press **Update application**.
4. Press **Connect GitHub** again.

### "GitHub no longer accepts this account's sign-in"

GitHub no longer accepts the sign-in that Catervas saved for that account. As a result, Catervas cannot list the account's repositories or let its agents push. To sign in again:

1. Press **Sign in again** next to the account's name, on the agent's page or on the workspace's page.
2. Confirm the code on GitHub.

The account does not change. Every agent and workspace that uses the account stays as it was.

If this message shows again every few hours, GitHub ends your app's sign-ins after eight hours. Catervas does not renew these sign-ins yet. For an OAuth app, do these steps:

1. Open the app on GitHub.
2. Untick **Expire user access tokens**.
3. Press **Update application**.

For a GitHub App, do these steps:

1. Open the app's settings.
2. Go to **Optional features**.
3. Opt out of **User-to-server token expiration**.

Then sign in again.

## Still stuck?

[Open an issue on GitHub](https://github.com/abdshaat/Catervas/issues). Tell us what you did, what you expected, and what `scripts/catervas.sh doctor` printed. Remove any keys or links from the text that you paste.
