import { KeyRound, LoaderCircle } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { AgentView } from "@catervas/daemon";
import { CONNECT_CATO_WORDS as WORDS, catoKeyKind, needsModel } from "./connectCato";
import { store, useCatervas } from "./store";
import { Button, FIELD, Seal } from "./ui";

/**
 * Whether this agent's chat shows "Connect Cato to a model" in place of the message box. It reads the workspace's
 * Model center once, because a key there also gives the agent a model.
 */
export function useNeedsModel(agent: AgentView | null): boolean {
  const { modelCenters, offers, firstUse } = useCatervas();
  const groupId = agent?.group?.id ?? null;
  const [unread, setUnread] = useState(false);
  const candidate = agent !== null && agent.harness.id === "goose" && agent.modelAccount === undefined && !offers.hostedAgents;
  // Read again each time the agent starts or stops, because a running agent takes a Model center key only at its
  // start, and the Model center then names the key it uses.
  useEffect(() => {
    if (!candidate || groupId === null) return;
    let live = true;
    void store.loadModelCenter(groupId).then((read) => live && setUnread(!read));
    return () => {
      live = false;
    };
  }, [candidate, groupId, agent?.state]);
  if (!candidate || agent === null) return false;
  // An agent that has answered once has a model from somewhere, such as its own settings file, so the box stays.
  if (firstUse?.replies[agent.id] !== undefined) return false;
  // An agent in no workspace has no Model center.
  const center = groupId === null || unread ? null : modelCenters[groupId];
  return needsModel(agent, center);
}

/**
 * The panel a new Cato agent's chat shows while it has no model (Cato build 3). ChatGPT and OpenRouter are buttons;
 * an Anthropic key and a Claude token share one field, which also takes an OpenRouter key. A key of any other kind is
 * refused here, because Cato would hand it to OpenRouter. Once a sign-in or a key is in place, the panel closes and
 * the message box takes its place.
 */
export function ConnectCato({
  agent,
  onBusy,
  onSkip,
}: {
  agent: AgentView;
  /** Told while a key is being connected, so that the chat keeps the panel open until the agent has started again. */
  onBusy: (busy: boolean) => void;
  /** Shows the message box anyway, for an agent whose model was set another way, such as in its settings file. */
  onSkip: () => void;
}) {
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "chatgpt" | "key">(null);
  const [wait, setWait] = useState<string | null>(null);
  const titleId = useId();
  const keyId = useId();
  const running = agent.state === "running";
  // In a workspace, every model goes in the workspace's Model center, which all its agents share (owner, 12 December
  // 2026). An agent in no workspace keeps its own account, as before.
  const groupId = agent.group?.id ?? null;
  const center = useCatervas().modelCenters[groupId ?? ""];
  const signingIn = groupId !== null ? (center?.signingIn ?? null) : agent.account.signingIn;
  const chatgpt = agent.account.methods.find((method) => method.id === "chatgpt");
  const openrouter = agent.account.methods.find((method) => method.via === "openrouter");

  async function signInChatGpt() {
    setProblem(null);
    setBusy("chatgpt");
    if (groupId !== null) {
      // The plan joins the Model center; the agent takes it when it starts again.
      if (await store.addChatGptPlan(groupId)) await store.lifecycle(agent.id, "restart");
    } else {
      // Catervas starts the agent again by itself once the sign-in is done.
      await store.harnessSignIn(agent.id, "chatgpt");
    }
    setBusy(null);
  }

  async function saveKey() {
    const kind = catoKeyKind(key);
    if (kind === null) {
      setProblem(WORDS.refused);
      return;
    }
    setProblem(null);
    setBusy("key");
    onBusy(true);
    setWait(kind === "claude-token" ? WORDS.claudeWait : WORDS.starting);
    // In a workspace the key joins its Model center. Elsewhere it is saved as an account, so that the person's next
    // Cato agents can use it with one click. Either takes effect at the agent's next start, so it starts again here.
    let saved: boolean;
    if (groupId !== null) {
      const refused = await store.addModelKey(groupId, key.trim());
      if (refused) setProblem(refused);
      saved = refused === null;
    } else {
      saved = await store.saveHarnessAccount(agent.id, agent.harness.id, key.trim());
    }
    if (saved) {
      setKey("");
      await store.lifecycle(agent.id, running ? "restart" : "start");
    }
    setBusy(null);
    setWait(null);
    onBusy(false);
  }

  return (
    <section aria-labelledby={titleId} className="panel pop-in overflow-hidden">
      <header className="flex items-start gap-3 border-b border-line px-4 py-3">
        <Seal agent={agent} size={30} />
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-[14px] font-semibold">
            {WORDS.title}
          </h2>
          <p className="mt-0.5 text-[12px] text-pretty text-ink-2">
            {WORDS.lead}
            {groupId !== null && ` ${WORDS.shared}`}
          </p>
        </div>
      </header>

      <div className="grid gap-2 px-4 pt-3 sm:grid-cols-2">
        {chatgpt && (
          <div className="flex flex-col gap-1">
            <Button
              variant="primary"
              disabled={busy !== null || signingIn !== null || !running}
              aria-busy={busy === "chatgpt"}
              title={running ? undefined : "Cato is starting. Wait a moment."}
              onClick={() => void signInChatGpt()}
            >
              Sign in with ChatGPT
            </Button>
            <p className="text-[12px] text-pretty text-ink-3">{WORDS.chatgpt}</p>
          </div>
        )}
        {openrouter && groupId === null && (
          <div className="flex flex-col gap-1">
            <Button disabled={busy !== null || signingIn !== null} onClick={() => void store.openRouterSignIn(agent.id)}>
              Sign in with OpenRouter
            </Button>
            <p className="text-[12px] text-pretty text-ink-3">{WORDS.openrouter}</p>
          </div>
        )}
      </div>

      {signingIn && (
        <div className="mx-4 mt-3 rounded-md border border-line bg-sunken px-3 py-2.5 text-[13px]" aria-live="polite">
          {signingIn.page ? (
            <>
              <a href={signingIn.page} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
                Open the sign-in page
              </a>
              <span className="block text-[12px] text-ink-3">Sign in there. Then Cato starts again, and this box closes.</span>
            </>
          ) : (
            <span className="flex items-center gap-2 text-ink-2">
              <LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />
              Cato gets the sign-in page…
            </span>
          )}
        </div>
      )}

      <form
        className="px-4 pt-3 pb-4"
        onSubmit={(event) => {
          event.preventDefault();
          void saveKey();
        }}
      >
        <label htmlFor={keyId} className="flex items-center gap-1.5 text-[13px] font-medium">
          <KeyRound size={14} aria-hidden className="text-ink-3" />
          {WORDS.keyLabel}
        </label>
        <div className="mt-1.5 flex items-center gap-2">
          <input
            id={keyId}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            placeholder="sk-ant-…"
            aria-invalid={problem !== null}
            aria-describedby={`${keyId}-where`}
            disabled={busy === "key"}
            className={`${FIELD} min-w-0 flex-1`}
            onChange={(event) => {
              setKey(event.target.value);
              setProblem(null);
            }}
          />
          <Button type="submit" disabled={key.trim() === "" || busy === "key"} aria-busy={busy === "key"}>
            Connect
          </Button>
        </div>
        {problem && (
          <p role="alert" className="mt-1.5 text-[12px] text-pretty text-fail-ink">
            {problem}
          </p>
        )}
        {wait && (
          <p role="status" className="mt-1.5 flex items-center gap-2 text-[12px] text-ink-2">
            <LoaderCircle size={13} aria-hidden className="shrink-0 animate-spin motion-reduce:animate-none" />
            {wait}
          </p>
        )}
        <ul id={`${keyId}-where`} className="mt-2 space-y-0.5 text-[12px] text-pretty text-ink-3">
          <li>{WORDS.anthropicWhere}</li>
          <li>{WORDS.claudeWhere}</li>
          {groupId !== null && <li>{WORDS.openrouterWhere}</li>}
        </ul>
        <button type="button" className="mt-2 text-[12px] text-ink-3 underline underline-offset-2 hover:text-ink" onClick={onSkip}>
          {WORDS.skip}
        </button>
      </form>
    </section>
  );
}
