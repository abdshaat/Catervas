import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import type { DiscordStatus } from "@catervas/daemon";
import { store } from "./store";
import { Button, buttonClass, ConfirmButton, FIELD, PageHeader } from "./ui";

const COMMANDS: [string, string][] = [
  ["/agents", "lists your agents and what each is doing"],
  ["/status", "says what this channel's agent is doing"],
  ["/start, /stop, /restart", "run this channel's agent"],
  ["/new", "begins a new conversation in an agent's own channel. In a workspace's channel, tag the bot instead"],
  ["/cancel", "stops the reply being written"],
];

/** Where the owner connects their own Discord bot, as a second way to reach agents. */
export function Discord({
  status,
  onBack,
  alwaysBack = false,
}: {
  status: DiscordStatus;
  onBack: () => void;
  /** Show the way back on wide screens too, for when there is no left column. */
  alwaysBack?: boolean;
}) {
  // While the bot is being connected, invited or confirmed, look again every few seconds.
  const settling = status.state === "waiting" || status.state === "connecting" || status.state === "confirming";
  useEffect(() => {
    void store.refreshDiscord();
    if (!settling) return;
    const timer = setInterval(() => void store.refreshDiscord(), 3000);
    return () => clearInterval(timer);
  }, [settling]);

  return (
    <main className="fade-in min-h-0 flex-1 overflow-y-auto">
      {/* With no sidebar beside it, the page sits in the middle of the window. */}
      <div className="mx-auto w-full max-w-3xl">
        <PageHeader
          title="Discord"
          subtitle="A second way to reach your agents, for when you are away from this machine. Each workspace gets its own private channel in your Discord server, and the bot is one you register yourself, so nothing passes through anyone else's service."
          onBack={onBack}
          alwaysBack={alwaysBack}
        />
        <div className="space-y-4 px-4 pb-8 md:px-6">
          {status.problem && (
            <p
              role="alert"
              className="notice px-3 py-2 text-[13px] [overflow-wrap:anywhere]"
            >
              {status.problem}
            </p>
          )}
          {status.state === "on" ? (
            <Connected status={status} />
          ) : status.state === "waiting" ? (
            <Invite status={status} />
          ) : status.state === "confirming" ? (
            <ConfirmOwner status={status} />
          ) : (
            <Setup connecting={status.state === "connecting" && status.problem === null} />
          )}
        </div>
      </div>
    </main>
  );
}

function Setup({ connecting }: { connecting: boolean }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    if (await store.connectDiscord(token)) setToken("");
    setBusy(false);
  }

  return (
    <section className="panel p-4">
      <h2 className="text-[13px] font-semibold">Connect your bot</h2>
      <ol className="mt-3 list-decimal space-y-3 pl-5 text-[13px] marker:text-ink-3">
        <li>
          Open the{" "}
          <a
            className="font-medium underline underline-offset-2"
            href="https://discord.com/developers/applications"
            target="_blank"
            rel="noreferrer"
          >
            Discord Developer Portal
          </a>{" "}
          and create a new application. Any name will do.
        </li>
        <li>
          On the application&rsquo;s <b className="font-medium">Bot</b> page,
          switch on <b className="font-medium">Message Content Intent</b>.
          Without it the bot cannot read what you write to your agents.
        </li>
        <li>
          On the same page, switch off <b className="font-medium">Public Bot</b>
          , so that nobody else can invite your bot into their own server.
        </li>
        <li>
          On the same page, press <b className="font-medium">Reset Token</b> and
          copy the token it shows.
        </li>
        <li>Paste the token here.</li>
      </ol>
      <form
        className="mt-4 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label htmlFor="discord-token" className="sr-only">
          Bot token
        </label>
        <input
          id="discord-token"
          type="password"
          required
          autoComplete="off"
          spellCheck={false}
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder="Paste the bot token…"
          className={`${FIELD} min-w-0 flex-1 font-mono text-[12px] placeholder:font-sans placeholder:text-[13px]`}
        />
        <Button
          variant="primary"
          type="submit"
          disabled={busy || connecting || token.trim() === ""}
        >
          {busy || connecting ? "Connecting…" : "Connect"}
        </Button>
      </form>
      <p className="mt-2 text-[12px] text-ink-2">
        Catervas keeps the token encrypted on this machine and never shows it again.
      </p>
    </section>
  );
}

function Invite({ status }: { status: DiscordStatus }) {
  return (
    <section className="panel p-4">
      <h2 className="text-[13px] font-semibold">One step left</h2>
      <p className="mt-2 max-w-prose text-[13px]">
        The bot <b className="font-medium">{status.botName}</b> is connected,
        but it is not in a server yet. Invite it into a server that you own. The
        bot obeys only the owner of the server it is in. After the invitation,
        this screen shows you who that is, and you confirm it.
      </p>
      <div className="mt-4 flex gap-2">
        <ConfirmButton confirmLabel="Disconnect" onConfirm={() => void store.disconnectDiscord()}>
          Disconnect
        </ConfirmButton>
        {status.inviteUrl && (
          <a
            href={status.inviteUrl}
            target="_blank"
            rel="noreferrer"
            className={buttonClass({ variant: "primary" })}
          >
            Invite the bot
            <ExternalLink size={14} aria-hidden />
          </a>
        )}
      </div>
      <p className="mt-3 max-w-prose text-[12px] text-ink-2">
        This screen notices by itself when the bot has been invited. Whoever
        controls your Discord account can then direct your agents, so switch on
        two-step sign-in for that account in Discord&rsquo;s own settings.
      </p>
    </section>
  );
}

/** The Discord account that owns the server, by its name, or by its number while Discord has not said the name. */
function ownerWords(status: DiscordStatus): string {
  return status.ownerName ?? `the account with the number ${status.ownerId}`;
}

/** Asked before the bot obeys anyone in a server, and again when the server has a new owner. */
function ConfirmOwner({ status }: { status: DiscordStatus }) {
  const [busy, setBusy] = useState(false);
  return (
    <section className="panel p-4">
      <h2 className="text-[13px] font-semibold">Is this your Discord account?</h2>
      <p className="mt-2 max-w-prose text-[13px] [overflow-wrap:anywhere]">
        The bot <b className="font-medium">{status.botName}</b> is in the server{" "}
        <b className="font-medium">{status.serverName}</b>, which belongs to{" "}
        <b className="font-medium">{ownerWords(status)}</b>. Whoever owns the server can
        give work to all your agents and approve what they ask. The bot obeys nobody
        until you confirm that this account is yours.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <ConfirmButton confirmLabel="Disconnect" onConfirm={() => void store.disconnectDiscord()}>
          No, disconnect the bot
        </ConfirmButton>
        <Button
          variant="primary"
          disabled={busy || status.ownerId === null}
          onClick={async () => {
            setBusy(true);
            await store.confirmDiscordOwner(status.ownerId!);
            setBusy(false);
          }}
        >
          Yes, this is my account
        </Button>
      </div>
      <p className="mt-3 max-w-prose text-[12px] text-ink-2">
        Catervas asks this one time, and again if the server gets a new owner.
      </p>
    </section>
  );
}

function Connected({ status }: { status: DiscordStatus }) {
  return (
    <>
      <section className="panel p-4">
        <h2 className="text-[13px] font-semibold">Connected</h2>
        <p className="mt-2 max-w-prose text-[13px] [overflow-wrap:anywhere]">
          The bot <b className="font-medium">{status.botName}</b> is in{" "}
          <b className="font-medium">{status.serverName}</b>, and obeys only{" "}
          <b className="font-medium">{ownerWords(status)}</b>, who owns that server. If
          this is not your account, disconnect the bot. Each workspace has a channel
          there, under the heading Catervas. You, the bot and the administrators of the
          server can see it. To start a chat with a workspace's agent, write in its channel and tag
          the bot. The chat goes on in a thread of its own. An agent in no workspace
          has a channel of its own. When an agent asks for approval, the question
          arrives with buttons to answer it.
        </p>
      </section>
      <section className="panel">
        <h2 className="px-4 pt-3 pb-1 text-[13px] font-semibold">
          Commands in Discord
        </h2>
        <dl className="divide-y divide-line text-[13px]">
          {COMMANDS.map(([command, meaning]) => (
            <div
              key={command}
              className="flex flex-wrap gap-x-4 gap-y-0.5 px-4 py-2"
            >
              <dt className="w-44 shrink-0 font-mono text-[12px]">{command}</dt>
              <dd className="min-w-0 flex-1 text-ink-2">{meaning}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="panel mt-8 p-4">
        <h2 className="text-[13px] font-semibold">Disconnect the bot</h2>
        <p className="mt-0.5 text-[12px] text-ink-2">
          Your agents can no longer be reached from Discord until you connect a
          bot again.
        </p>
        <div className="mt-3">
          <ConfirmButton
            variant="danger"
            confirmLabel="Disconnect the bot"
            question="You will need the token again to reconnect."
            onConfirm={() => void store.disconnectDiscord()}
          >
            Disconnect the bot…
          </ConfirmButton>
        </div>
      </section>
    </>
  );
}
