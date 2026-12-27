import { createRequire } from "node:module";
import type { ButtonBuilder as Button, Guild, TextChannel, ThreadChannel } from "discord.js";
import type { IncomingFile } from "./bridge-files.js";
import {
  COMMANDS,
  type DiscordServer,
  type Outgoing,
  type Surface,
  type SurfaceHandlers,
} from "./discord-bridge.js";

/**
 * Discord's library, loaded when a bot is first used. It takes about half a second to load, which every start of
 * Catervas would otherwise wait for, also without a bot.
 */
let loaded: typeof import("discord.js") | null = null;
const library = () => (loaded ??= createRequire(import.meta.url)("discord.js") as typeof import("discord.js"));

/** The group in the server's channel list that holds the agents' channels. */
const CATEGORY = "Catervas";
const SIGN_IN_TIMEOUT_MS = 30_000;
/**
 * What the bot is allowed to do in a server it is invited to: see channels,
 * create channels, send messages, attach files, read earlier messages, and open
 * and write in a thread for each chat begun in a workspace's channel.
 * Nothing else.
 */
const invitePermissions = () => {
  const { PermissionFlagsBits } = library();
  return (
    PermissionFlagsBits.ViewChannel |
    PermissionFlagsBits.ManageChannels |
    PermissionFlagsBits.SendMessages |
    PermissionFlagsBits.AttachFiles |
    PermissionFlagsBits.ReadMessageHistory |
    PermissionFlagsBits.CreatePublicThreads |
    PermissionFlagsBits.SendMessagesInThreads
  );
};

/** A thread is archived by Discord after a day without messages; a message from the bot opens it again. */
const THREAD_ARCHIVE_MINUTES = 1440;

/** What to say when Discord refuses to open a thread because the bot lacks a permission. */
const NO_THREADS =
  "The bot is not allowed to open threads in this channel. Invite the bot again with the link on the Discord page of Catervas, or give it the permissions “Create Public Threads” and “Send Messages in Threads” in your Discord server's settings.";

/** Discord gave its answer, so a new try gives the same one. */
const refused = (words: string): Error => Object.assign(new Error(words), { status: 400 });

/** Say why Discord refused, in words the owner can act on. */
function explain(error: Error): Error {
  const text = error.message;
  if (/invalid token|TokenInvalid/i.test(text)) {
    return refused("Discord did not accept that token. Copy it again from the Bot page of your application.");
  }
  if (/disallowed intents/i.test(text)) {
    return refused(
      "Discord refused the connection because the bot is not allowed to read messages. Switch on “Message Content Intent” on the Bot page of your application, then connect again.",
    );
  }
  return new Error(`Discord could not be reached: ${text}`);
}

function components(message: Outgoing) {
  if (!message.buttons || message.buttons.length === 0) return [];
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = library();
  const row = new ActionRowBuilder<Button>();
  for (const button of message.buttons) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(button.id)
        .setLabel(button.label)
        .setStyle(button.tone === "allow" ? ButtonStyle.Success : ButtonStyle.Secondary),
    );
  }
  return [row];
}

/** The real Discord, reached with the owner's own bot. */
export function discordSurface(token: string, handlers: SurfaceHandlers): Surface {
  const { ChannelType, Client, Events, GatewayIntentBits, MessageFlags, PermissionFlagsBits } = library();
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    // What an agent writes must never notify people, even if it names them.
    allowedMentions: { parse: [] },
  });
  let guild: Guild | null = null;
  let started = false;

  const describe = (server: Guild): DiscordServer => ({
    id: server.id,
    name: server.name,
    ownerId: server.ownerId,
  });

  /** Every server the bot is in. Catervas decides which one to work in. */
  const allServers = () => [...client.guilds.cache.values()].map(describe);
  const report = () => {
    if (started) handlers.servers(allServers());
  };

  /** A channel or a chat's thread, both of which take messages, edits and files alike. */
  async function textChannel(channelId: string): Promise<TextChannel | ThreadChannel> {
    const channel = await client.channels.fetch(channelId);
    if (!channel || !(channel.type === ChannelType.GuildText || channel.isThread())) {
      throw new Error("The channel is no longer there.");
    }
    return channel;
  }

  // A server that is invited to, left, or changed (its owner or name) is reported
  // as the whole list again; the bridge decides what it means.
  client.on(Events.GuildCreate, report);
  client.on(Events.GuildDelete, report);
  client.on(Events.GuildUpdate, report);

  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot || !guild || message.guildId !== guild.id) return;
    try {
      // Discord keeps an attachment at an address anyone holding the link can read for a while.
      const files: IncomingFile[] = [...message.attachments.values()].map((attachment) => ({
        name: attachment.name,
        bytes: attachment.size,
        download: async () => {
          const response = await fetch(attachment.url);
          if (!response.ok) throw new Error(`Discord answered ${response.status}.`);
          return new Uint8Array(await response.arrayBuffer());
        },
      }));
      // A tag of the bot starts a chat in a workspace's channel. The tag itself is not part of what the agent reads.
      const tag = new RegExp(`<@!?${client.user!.id}>`, "g");
      const answer = await handlers.message({
        channelId: message.channelId,
        messageId: message.id,
        authorId: message.author.id,
        text: message.content.replace(tag, "").trim(),
        tagged: tag.test(message.content),
        files,
      });
      if (answer) await message.reply({ content: answer });
    } catch {
      // A message that cannot be answered is left alone.
    }
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (!guild || interaction.guildId !== guild.id) return;
    try {
      if (interaction.isButton()) {
        await interaction.deferUpdate();
        const problem = await handlers.button({
          channelId: interaction.channelId,
          authorId: interaction.user.id,
          buttonId: interaction.customId,
        });
        if (problem) await interaction.followUp({ content: problem, flags: MessageFlags.Ephemeral });
      } else if (interaction.isChatInputCommand()) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const answer = await handlers.command({
          channelId: interaction.channelId,
          authorId: interaction.user.id,
          name: interaction.commandName,
        });
        await interaction.editReply({ content: answer });
      }
    } catch {
      // Discord gives only a few seconds to answer; a late answer is dropped.
    }
  });

  return {
    async start() {
      const ready = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Discord did not answer in time.")),
          SIGN_IN_TIMEOUT_MS,
        );
        client.once(Events.ClientReady, () => {
          clearTimeout(timer);
          resolve();
        });
      });
      // A failed sign-in is reported once, by the line below.
      ready.catch(() => undefined);
      try {
        await client.login(token);
        await ready;
      } catch (error) {
        await client.destroy().catch(() => undefined);
        throw explain(error as Error);
      }
      started = true;
      const applicationId = client.application?.id ?? client.user!.id;
      return {
        botName: client.user!.username,
        inviteUrl: `https://discord.com/oauth2/authorize?client_id=${applicationId}&scope=bot+applications.commands&permissions=${invitePermissions()}`,
        servers: allServers(),
      };
    },

    async choose(serverId) {
      guild = serverId === null ? null : (client.guilds.cache.get(serverId) ?? null);
      if (guild) await guild.commands.set(COMMANDS).catch(() => undefined);
    },

    async ownerName(serverId) {
      const owner = await client.guilds.cache.get(serverId)?.fetchOwner();
      if (!owner) return null;
      // The account's own name is unique in Discord. The name it shows is not, so it never stands alone.
      const { username, displayName } = owner.user;
      return displayName === username ? username : `${displayName} (${username})`;
    },

    async stop() {
      await client.destroy();
    },

    async ensureChannel(name, existingId, topic) {
      if (!guild) throw new Error("The bot is not in a server.");
      if (existingId !== null) {
        const existing = await guild.channels.fetch(existingId).catch(() => null);
        if (existing && existing.type === ChannelType.GuildText) return existing.id;
      }
      await guild.channels.fetch();
      let category = guild.channels.cache.find(
        (channel) => channel.type === ChannelType.GuildCategory && channel.name === CATEGORY,
      );
      // The agents' channels are closed to everyone, because what an agent
      // writes may not be meant for others. Discord still shows them to the
      // server's owner and administrators, which no setting of a channel stops.
      // Each channel is closed itself too, because the server possibly had an open category of this name already.
      const closed = [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        {
          id: client.user!.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.CreatePublicThreads,
            PermissionFlagsBits.SendMessagesInThreads,
            // Discord refuses a rule that gives the bot a right it does not have, such as one invited before threads.
          ].filter((right) => guild!.members.me?.permissions.has(right) !== false),
        },
      ];
      category ??= await guild.channels.create({
        name: CATEGORY,
        type: ChannelType.GuildCategory,
        permissionOverwrites: closed,
      });
      const created = await guild.channels.create({
        name,
        type: ChannelType.GuildText,
        parent: category.id,
        topic,
        permissionOverwrites: closed,
      });
      return created.id;
    },

    async startThread(channelId, messageId, name) {
      const channel = await textChannel(channelId);
      if (channel.isThread()) throw new Error("A thread cannot be opened inside another thread.");
      try {
        const message = await channel.messages.fetch(messageId);
        const thread = await message.startThread({ name: name.slice(0, 100), autoArchiveDuration: THREAD_ARCHIVE_MINUTES });
        return thread.id;
      } catch (error) {
        // Discord's code for a permission the bot lacks in this channel.
        if ((error as { code?: number }).code === 50013) throw new Error(NO_THREADS);
        throw error;
      }
    },

    async renameChannel(channelId, name) {
      await (await textChannel(channelId)).setName(name);
    },

    async send(channelId, message) {
      const sent = await (await textChannel(channelId)).send({
        content: message.content,
        components: components(message),
      });
      return sent.id;
    },

    async upload(channelId, file) {
      try {
        await (await textChannel(channelId)).send({
          ...(file.note ? { content: file.note } : {}),
          files: [{ attachment: Buffer.from(file.bytes), name: file.name }],
        });
        return null;
      } catch (error) {
        // Discord's code for a permission the bot lacks in this channel.
        if ((error as { code?: number }).code === 50013) {
          return "The bot is not allowed to attach files in this channel. Give it the Attach Files permission in your Discord server's settings.";
        }
        throw error;
      }
    },

    async edit(channelId, messageId, message) {
      await (await textChannel(channelId)).messages.edit(messageId, {
        content: message.content,
        components: components(message),
      });
    },
  };
}
