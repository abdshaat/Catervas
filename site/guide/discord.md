---
title: "Talk to your agents from Discord"
description: How to connect a Discord bot of your own, so that you can send messages to your agents and answer their questions away from the computer.
---

# Discord

Discord is an optional way to send messages to your agents when you are away from the computer. Discord adds to the dashboard and does not replace it. Catervas opens the connection to Discord from your computer. So you do not need to open anything on your computer to the internet. The agents answer with the AI model that you connected to each one, because Catervas provides no AI model.

## Connecting Discord

Open the **Discord** page in the dashboard. Then do these steps:

1. Create a bot of your own in the [Discord developer portal](https://discord.com/developers/applications).
2. On the bot's page in the portal, switch on **Message Content Intent**. Without it, the bot cannot read your messages.
3. On the same page, switch off **Public Bot**. Then nobody else can invite the bot into their own server.
4. Copy the bot's token.
5. Paste the token into Catervas.
6. Invite the bot to a Discord server that you own.
7. The **Discord** page shows the server and the name of the Discord account that owns it. If that account is yours, press **Yes, this is my account**.

The bot obeys nobody and makes no channels until you confirm the account. If the account is not yours, press **No, disconnect the bot**.

Catervas gives each workspace a private channel in that server, under the heading **Catervas**. Three kinds of account can see it: you, the bot, and each member with the **Administrator** permission in the server. Discord shows an administrator every channel, and Catervas cannot change that. An agent that is in no workspace gets a private channel of its own.

## Chats in a workspace's channel

Each chat with a workspace's agent has a thread of its own in the workspace's channel. To start a new chat, follow these steps:

1. Open the workspace's channel.
2. Write your message, and tag the bot in it with **@** and the bot's name.

The bot opens a thread from your message, and the agent answers in that thread. To go on with the same chat, write in its thread. You do not need to tag the bot there. To start another chat, tag the bot in the workspace's channel again.

A message in the workspace's channel that does not tag the bot goes to no agent. The bot answers with a line that says how to start a chat.

Only chats that you start in Discord show in Discord. A conversation that you start in the dashboard stays in the dashboard. If you write in the dashboard in a chat that you started in Discord, the bot shows your message in the chat's thread.

When an agent asks for your approval, the question shows with buttons in the thread of its chat. A question from a conversation that has no thread shows in the workspace's channel. Before a long question, the bot posts the whole step in messages of its own, so that you can read all of what you allow.

To open threads, the bot needs the permissions **Create Public Threads** and **Send Messages in Threads**. A bot that you invite with Catervas's link has them. A bot that you invited before December 2026 possibly does not. In that case, the bot says that it could not open a thread. To fix this problem, invite the bot again with the link on the **Discord** page, or give it the two permissions in your server's settings.

If you used Discord with Catervas before, each agent of a workspace had a channel of its own. That channel now gets one last message, which names the workspace's channel. Catervas does not delete the old channel.

## Who the bot listens to

The bot obeys only the owner of the server, after you confirmed that the account is yours. The **Discord** page shows the name of the account that the bot obeys now.

If the server gets a new owner, the bot stops at once. It obeys nobody, not the old owner and not the new one. The **Discord** page then asks you again.

If you connected Discord before Catervas asked this question, the bot continues without a question. Open the **Discord** page once and check the name. If it is not your account, disconnect the bot.

If somebody invites the bot to another server, Catervas ignores that server until you disconnect the bot in the dashboard.

## Writing while the agent works

You can write to the agent while it works. If its agent program can read a message during the work, the message goes into the work at once. The agent reads it at its next pause and continues. Claude Code and Codex can do this. The bot then answers with a short line that says so. For other agent programs, the message waits, and Catervas sends it when the reply ends. A message with files also waits. Several waiting messages go to the agent together, in the order that you wrote them.

## Sending and getting files in Discord

You can attach files to a message in a chat's thread or in an agent's channel. These files reach the agent in the same way as files that you attach in the dashboard:

- Catervas accepts the same kinds of file.
- Each file can be up to 20 MB, videos too, and one message can carry up to 10 files. To send a larger video, attach it in the chat in Catervas.
- If Catervas refuses a file, you get the same short sentence in reply, which names the file.

When an agent in a workspace gives you a file, the bot posts it in the chat's thread as an ordinary file. The text of the post is the agent's line about the file.

To post a file, the bot needs permission to attach files. A bot that you invite with Catervas's link has that permission. If your bot does not have it, the bot posts a message in place of the agent's file. The message says to download the file in Catervas. To fix this problem, give the bot the **Attach Files** permission in your server's settings.
