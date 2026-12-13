import { useEffect, useState } from "react";
import type { AgentView } from "@catervas/daemon";
import { CLAUDE_SUBSCRIPTION, subscriptionWarning, workspaceKeyWords } from "./cloudWords";
import { mayManagePeople } from "./people";
import { store, useCatervas } from "./store";
import { Terminal } from "./Terminal";
import { Button } from "./ui";
import { COLOURED_LOGOS } from "./logos";
import { CLOUD_CATO_KEY_WORDS, CONNECT_CATO_WORDS, catoKeyKind, cloudCatoKeyProblem } from "./connectCato";

/** Claude's own mark, beside the words of a button that uses a Claude subscription. */
const CLAUDE_MARK = <img src={COLOURED_LOGOS["claude-docs"]} alt="" width={14} height={14} aria-hidden />;

/**
 * Which model account a cloud agent thinks with: the workspace's model key, or one person's own Claude
 * subscription. With a subscription, that person signs in to Claude Code inside the agent's own computer, on
 * Anthropic's own page. Catervas never sees or keeps the sign-in, so it ends each time the agent sleeps.
 */
export function CloudModelAccount({ agent }: { agent: AgentView }) {
  if (agent.harness.id === "goose") return <GooseModelAccount agent={agent} />;
  return <ClaudeModelAccount agent={agent} />;
}

function ClaudeModelAccount({ agent }: { agent: AgentView }) {
  const { me, people, keys } = useCatervas();
  const groupId = agent.group?.id ?? null;
  const keyKind = groupId ? keys[groupId]?.key.kind : undefined;
  useEffect(() => {
    if (groupId && !keys[groupId]) void store.loadKeys(groupId);
  }, [groupId, keys]);
  const [asking, setAsking] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const account = agent.modelAccount ?? { uses: "workspace-key", person: null, signedIn: null, email: null, waitingForSignIn: false, subscriptionsOffered: false };
  const owner = agent.group ? mayManagePeople(people[agent.group.id]) : false;
  const claudeCode = agent.harness.id === "claude-code";
  const mine = account.uses === "subscription" && account.person?.id === me?.personId;
  const person = account.person?.name ?? "Someone";

  async function choose(uses: "subscription" | "workspace-key") {
    setSwitching(true);
    const done = await store.chooseModelAccount(agent.id, uses);
    setSwitching(false);
    if (!done) return;
    setAsking(false);
    setSigningIn(uses === "subscription");
    setSaid(
      uses === "workspace-key"
        ? `${agent.name} was signed out of the Claude subscription. ${workspaceKeyWords(agent.name, keyKind)}`
        : null,
    );
  }

  return (
    <div className="space-y-3 text-[13px]">
      {account.uses === "workspace-key" ? (
        <p>{workspaceKeyWords(agent.name, keyKind)}</p>
      ) : (
        <div className="space-y-1">
          <p>
            {agent.name} thinks with <b className="font-medium">{mine ? "your" : `${person}'s`} Claude subscription</b>.{" "}
            {account.signedIn === true
              ? `It is signed in${account.email ? ` as ${account.email}` : ""}.`
              : account.signedIn === false
                ? "It is not signed in now."
                : "Its sign-in ends each time it goes to sleep, so it is signed in again when it wakes."}
          </p>
          <p className="text-ink-2">Spending is not counted for a subscription, and the workspace's spending limit does not apply to {agent.name}.</p>
          {account.waitingForSignIn && (
            <p role="status" className="notice px-3 py-2">
              Messages to {agent.name} are kept until {mine ? "you sign" : `${person} signs`} it in again.
            </p>
          )}
        </div>
      )}

      {said && (
        <p role="status" className="text-ink-2">
          {said}
        </p>
      )}

      {!owner && account.subscriptionsOffered && <p className="text-ink-3">Only an Owner of the workspace can change this.</p>}
      {owner && account.subscriptionsOffered && !claudeCode && account.uses === "workspace-key" && (
        <p className="text-ink-3">Only an agent that runs Claude Code can use a Claude subscription.</p>
      )}

      {owner && account.subscriptionsOffered && claudeCode && account.uses === "workspace-key" && !asking && (
        <Button icon={CLAUDE_MARK} onClick={() => setAsking(true)}>Use my Claude subscription</Button>
      )}

      {owner && claudeCode && account.uses === "subscription" && !mine && !asking && (
        <p className="text-ink-2">
          Only {person} can sign {agent.name} in. You can switch it to your own subscription or back to the workspace's
          key.
        </p>
      )}

      {asking && (
        <div className="notice space-y-2 px-3 py-3">
          {subscriptionWarning(agent.name, agent.group?.name ?? null).map((line) => (
            <p key={line}>{line}</p>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={switching} aria-busy={switching} onClick={() => void choose("subscription")}>
              Go on and sign in
            </Button>
            <Button variant="quiet" onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {owner && account.uses === "subscription" && !asking && (
        <div className="flex flex-wrap gap-2">
          {mine && (
            <Button variant={account.signedIn === true ? "plain" : "primary"} icon={CLAUDE_MARK} onClick={() => setSigningIn(true)}>
              Sign in to Claude
            </Button>
          )}
          {!mine && claudeCode && <Button icon={CLAUDE_MARK} onClick={() => setAsking(true)}>Use my subscription instead</Button>}
          <Button variant="quiet" disabled={switching} onClick={() => void choose("workspace-key")}>
            Use the workspace's key instead
          </Button>
        </div>
      )}

      {signingIn && mine && (
        <Terminal
          key={`${agent.id}-sign-in`}
          agent={agent}
          signIn={CLAUDE_SUBSCRIPTION}
          onEnded={() => setSigningIn(false)}
        />
      )}
    </div>
  );
}

/** How often the panel asks whether the person typed the device code on OpenAI's page. */
const CHATGPT_DEVICE_CHECK_MS = 3000;

/** The words of the ChatGPT sign-in with a device code, kept together so that the tests can read them. */
export const CHATGPT_DEVICE_WORDS = {
  copyAndOpen: "Copy the code and open OpenAI",
  copied: "The code is copied. Paste it on OpenAI's page and approve.",
  waiting: (name: string) => `This page notices by itself when OpenAI accepts the code. Then the plan joins the workspace's Model center, and ${name} starts again. The code works for 15 minutes.`,
  // OpenAI refuses the code until the person switched this on: the owner's sign-in in production failed this way
  // on 7 December 2026, while the words sat in small grey text under the code. So it is the first step now.
  switchOn:
    "First time only: in ChatGPT, open Settings, then Security, and switch on device code sign-in. On a ChatGPT Business or Enterprise plan, an admin of the ChatGPT workspace switches it on in its permissions.",
  notAllowed: "If OpenAI's page says that this sign-in is not allowed, this setting is still off.",
};

/**
 * Which model account a cloud agent on Cato (the program Goose) thinks with (owner, 5 December 2026): the workspace's
 * model key, a person's own OpenRouter account, whose key Catervas keeps outside the agent's computer, or a person's
 * own ChatGPT plan, which Goose signs in to itself inside the agent's computer. Since Cato build 4 the panel shows the
 * same four ways as on a person's own computer: ChatGPT and OpenRouter as buttons, and one field for an Anthropic key
 * or a Claude token, which becomes the workspace's model key. The field offers a Claude token only where the
 * deployment takes pasted tokens.
 *
 * Every choice stays on screen while a ChatGPT sign-in is under way, and each sign-in has a Cancel button: until
 * 8 December 2026 a click on one sign-in hid the others and left the person in it (owner, 7 December 2026).
 */
function GooseModelAccount({ agent }: { agent: AgentView }) {
  const { me, people, keys } = useCatervas();
  const groupId = agent.group?.id ?? null;
  const keyKind = groupId ? keys[groupId]?.key.kind : undefined;
  const tokensOffered = groupId ? keys[groupId]?.key.tokensOffered === true : false;
  useEffect(() => {
    if (groupId && !keys[groupId]) void store.loadKeys(groupId);
  }, [groupId, keys]);
  const [pasted, setPasted] = useState("");
  const [keyProblem, setKeyProblem] = useState<string | null>(null);
  const [keySaved, setKeySaved] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState(false);
  const [address, setAddress] = useState("");
  const [starting, setStarting] = useState<"device" | "browser" | "cancel" | null>(null);
  const [sent, setSent] = useState(false);
  const [copied, setCopied] = useState(false);
  const account = agent.modelAccount ?? { uses: "workspace-key", person: null, signedIn: null, email: null, waitingForSignIn: false, subscriptionsOffered: false };
  const owner = agent.group ? mayManagePeople(people[agent.group.id]) : false;
  const mine = account.person?.id === me?.personId;
  const whose = mine ? "your" : `${account.person?.name ?? "Someone"}'s`;
  const underWay = account.chatgptSignIn ?? null;
  const device = account.chatgptDevice ?? null;
  const [deviceProblem, setDeviceProblem] = useState<string | null>(null);

  async function startChatGpt() {
    setStarting("browser");
    setSent(false);
    setDeviceProblem(null);
    await store.cloudChatGptSignIn(agent.id);
    setStarting(null);
  }

  async function startChatGptDevice() {
    setStarting("device");
    setDeviceProblem(null);
    setCopied(false);
    await store.cloudChatGptDevice(agent.id);
    setStarting(null);
  }

  async function cancel() {
    setStarting("cancel");
    setDeviceProblem(null);
    await store.cloudChatGptCancel(agent.id);
    setStarting(null);
    setSent(false);
    setCopied(false);
  }

  /** One click copies the code and opens OpenAI's page, so that the person only pastes it there. */
  function copyAndOpen(code: string, page: string) {
    // The copy is asked for first, while the click still counts: opening a tab can end that.
    void navigator.clipboard?.writeText(code).then(
      () => setCopied(true),
      () => setCopied(false),
    );
    window.open(page, "_blank", "noopener,noreferrer");
  }

  // While a code waits to be typed on OpenAI's page, Catervas asks how it stands every few seconds.
  useEffect(() => {
    if (!device) return;
    const timer = setInterval(async () => {
      const answer = await store.cloudChatGptDeviceStatus(agent.id);
      if (answer?.status === "failed") setDeviceProblem(answer.error ?? "The sign-in did not finish. Start it again.");
    }, CHATGPT_DEVICE_CHECK_MS);
    return () => clearInterval(timer);
  }, [agent.id, device]);

  /**
   * Save a pasted Anthropic key or Claude token as the workspace's model key. An agent on another account comes back
   * to the workspace's key, which puts it to sleep. One already on the key is put to sleep too, because Cato starts
   * on a different service for each kind of key: its next message wakes it on the new one. The cloud has no restart.
   */
  async function saveKey() {
    if (!groupId) return;
    const problem = cloudCatoKeyProblem(pasted, tokensOffered);
    if (problem) return setKeyProblem(problem);
    const kind = catoKeyKind(pasted) as "anthropic-key" | "claude-token";
    setKeyProblem(null);
    setSavingKey(true);
    const saved = await store.saveModelKey(groupId, pasted.trim());
    if (saved) {
      if (account.uses !== "workspace-key") await store.chooseModelAccount(agent.id, "workspace-key");
      else await store.lifecycle(agent.id, "stop");
      setPasted("");
      setKeySaved(CLOUD_CATO_KEY_WORDS.saved(kind));
    }
    setSavingKey(false);
  }

  const busy = starting !== null;

  return (
    <div className="space-y-3 text-[13px]">
      {account.uses === "openrouter" ? (
        <p>
          {agent.name} thinks with <b className="font-medium">{whose} OpenRouter account</b>. Catervas keeps its key outside the agent's
          computer. Spending is not counted for it, and the workspace's spending limit does not apply to {agent.name}.
        </p>
      ) : account.uses === "chatgpt" ? (
        <p>
          {agent.name} thinks with <b className="font-medium">{whose} ChatGPT plan</b>. Cato keeps this sign-in in the agent's own
          folder. The workspace's spending limit does not apply to {agent.name}.
        </p>
      ) : (
        <p>{workspaceKeyWords(agent.name, keyKind)}</p>
      )}

      {!owner && <p className="text-ink-3">Only an Owner of the workspace can change this.</p>}

      {owner && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant={underWay || device ? "plain" : "primary"}
            disabled={busy}
            aria-busy={starting === "device"}
            onClick={() => void startChatGptDevice()}
          >
            {device ? "Get a new ChatGPT code" : "Sign in with ChatGPT"}
          </Button>
          <Button disabled={busy} onClick={() => void store.openRouterSignIn(agent.id)}>
            Sign in with OpenRouter
          </Button>
          {account.uses !== "workspace-key" && (
            <Button variant="quiet" disabled={busy} onClick={() => void store.chooseModelAccount(agent.id, "workspace-key")}>
              Use the Model center instead
            </Button>
          )}
        </div>
      )}
      {owner && (
        <p className="text-[12px] text-ink-3">
          A ChatGPT plan or an OpenRouter account that you add here goes in the workspace&apos;s Model center, in its Settings. Every agent of the workspace can use it.
        </p>
      )}

      {owner && (
        <form
          className="space-y-1"
          onSubmit={(event) => {
            event.preventDefault();
            void saveKey();
          }}
        >
          <label htmlFor={`cato-key-${agent.id}`} className="block font-medium">
            {CLOUD_CATO_KEY_WORDS.label(tokensOffered)}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id={`cato-key-${agent.id}`}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={pasted}
              placeholder={tokensOffered ? "sk-ant-api… or sk-ant-oat…" : "sk-ant-api…"}
              className="h-8 min-w-0 flex-1 rounded-md border border-line bg-canvas px-2 font-mono text-[12px]"
              onChange={(event) => {
                setPasted(event.target.value);
                setKeyProblem(null);
                setKeySaved(null);
              }}
            />
            <Button type="submit" disabled={savingKey || pasted.trim() === ""} aria-busy={savingKey}>
              Save the key
            </Button>
          </div>
          <p className="text-[12px] text-ink-3">{CONNECT_CATO_WORDS.anthropicWhere}</p>
          {tokensOffered && <p className="text-[12px] text-ink-3">{CONNECT_CATO_WORDS.claudeWhere}</p>}
          <p className="text-[12px] text-ink-3">{CLOUD_CATO_KEY_WORDS.shared}</p>
          {keyProblem && (
            <p role="alert" className="text-fail-ink">
              {keyProblem}
            </p>
          )}
          {keySaved && (
            <p role="status" className="text-ink-2">
              {keySaved}
            </p>
          )}
        </form>
      )}

      {deviceProblem && !device && <p role="alert" className="text-fail-ink">{deviceProblem}</p>}

      {owner && device && (
        <div className="notice space-y-2 px-3 py-3">
          <p className="font-medium">1. {CHATGPT_DEVICE_WORDS.switchOn}</p>
          <p className="flex flex-wrap items-center gap-3">
            <span>2.</span>
            <span className="font-mono text-[18px] font-semibold tracking-[0.15em]" aria-label="Your ChatGPT code">
              {device.userCode}
            </span>
            <Button variant="primary" onClick={() => copyAndOpen(device.userCode, device.verificationUrl)}>
              {CHATGPT_DEVICE_WORDS.copyAndOpen}
            </Button>
          </p>
          <p role="status">
            3. {copied ? CHATGPT_DEVICE_WORDS.copied : "Sign in to ChatGPT on OpenAI's page, type this code there and approve."}
          </p>
          <p className="text-ink-2">{CHATGPT_DEVICE_WORDS.waiting(agent.name)}</p>
          <p className="text-[12px] text-ink-2">{CHATGPT_DEVICE_WORDS.notAllowed} You can also sign in with the browser instead.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="quiet" disabled={busy} onClick={() => void cancel()}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {owner && underWay && (
        <div className="notice space-y-2 px-3 py-3">
          {underWay.page ? (
            <>
              <p>
                1.{" "}
                <a href={underWay.page} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
                  Open the ChatGPT sign-in page
                </a>{" "}
                and sign in.
              </p>
              <p>
                2. ChatGPT then sends your browser to a page that does not open, at an address that starts with
                "http://localhost:1455". This is expected: that page is meant for the agent's computer, not yours. Copy
                that whole address from the address bar, and paste it here within 5 minutes of opening the sign-in page.
              </p>
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void store.returnChatGptSignIn(agent.id, address.trim()).then((ok) => {
                    if (ok) {
                      setSent(true);
                      setAddress("");
                    }
                  });
                }}
              >
                <input
                  aria-label="The address from your browser"
                  value={address}
                  placeholder="http://localhost:1455/auth/callback?code=…"
                  className="h-8 min-w-0 flex-1 rounded-md border border-line bg-canvas px-2 font-mono text-[12px]"
                  onChange={(event) => setAddress(event.target.value)}
                />
                <Button type="submit" variant="primary" disabled={address.trim() === ""}>
                  Send
                </Button>
              </form>
              {sent && <p role="status" className="text-ink-2">Signed in. The plan joins the workspace&apos;s Model center, and {agent.name} starts again in a moment.</p>}
            </>
          ) : (
            <p role="status" className="text-ink-2">Waking {agent.name} and getting the ChatGPT sign-in page…</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="quiet" disabled={starting === "cancel"} onClick={() => void cancel()}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {owner && !underWay && (
        <p className="text-[12px] text-ink-3">
          The ChatGPT code does not work for you?{" "}
          <button
            type="button"
            disabled={busy}
            className="underline underline-offset-2 disabled:opacity-50"
            onClick={() => void startChatGpt()}
          >
            Sign in with ChatGPT in the browser instead
          </button>
          , which needs one address copied back.
        </p>
      )}
    </div>
  );
}
