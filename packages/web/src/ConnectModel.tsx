import { KeyRound, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { PLAN_WARNINGS } from "@catervas/core";
import type { AgentView } from "@catervas/daemon";
import { ClaudeSignInButton, ClaudeSignInState } from "./ClaudeSignIn";
import { CONNECT_WORDS as WORDS, afterFirstKey, closePanel, connectableKinds, isPanelClosed, needsModel, pastedKeyKind } from "./connectModelLogic";
import { withFirstMessage } from "./firstMessage";
import { PlanSignIn } from "./PlanSignIn";
import { PlanWarning } from "./PlanWarning";
import { store, useCatervas } from "./store";
import { Button, FIELD, Seal } from "./ui";

/**
 * Whether this agent's chat shows "Connect <agent> to a model" in place of the message box. It reads the agent's own
 * Model center once, because a key there also gives the agent a model.
 */
export function useNeedsModel(agent: AgentView | null): boolean {
  const { modelCenters, claudeConnectors } = useCatervas();
  const groupId = agent?.group?.id ?? null;
  const candidate = agent !== null && agent.retired === undefined && groupId !== null;
  // Read again each time the agent starts or stops, because a running agent takes a Model center key only at its
  // start, and the Model center then names the key it uses.
  useEffect(() => {
    if (!candidate || agent === null) return;
    void store.loadModelCenter(agent.id);
  }, [candidate, agent?.id, agent?.state]);
  // An agent can also be signed in to Claude itself, which its Model center does not list.
  const center = candidate ? modelCenters[agent.id] : undefined;
  const asksClaude = center?.agent.claudeSignIn === true && center.agent.sourceId === null && center.agent.answered !== true;
  useEffect(() => {
    if (asksClaude && agent !== null) void store.loadClaudeConnectors(agent.id);
  }, [asksClaude, agent?.id]);
  if (!candidate || agent === null) return false;
  return needsModel(agent, center, claudeConnectors[agent.id]?.account != null) && !isPanelClosed(agent.id);
}

/**
 * The panel a new agent's chat shows while its own Model center gives it no model. It offers what the agent's program
 * can use: ChatGPT is a button, and a Claude token and an Anthropic key share one field. Everything goes in this
 * agent's own Model center, which no other agent shares (owner, 20 December 2026). Once a key is there, the panel
 * closes and the message box takes its place.
 */
export function ConnectModel({
  agent,
  onBusy,
  onClose,
}: {
  agent: AgentView;
  /** Told while a key is being connected, so that the chat keeps the panel open until the agent has started again. */
  onBusy: (busy: boolean) => void;
  /** Told when the person closes the panel because the agent has a sign-in of another kind. */
  onClose: () => void;
}) {
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [signInProblem, setSignInProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "chatgpt" | "key">(null);
  const attempt = useRef(0);
  const titleId = useId();
  const keyId = useId();
  const running = agent.state === "running";
  const center = useCatervas().modelCenters[agent.id];
  const signingIn = center?.signingIn ?? null;
  const kinds = connectableKinds(center);
  // An agent on Claude Code signs in to Claude itself, on this computer or in a container.
  const signsIn = center?.agent.claudeSignIn === true;
  const claudeWaits = useCatervas().claudeConnectors[agent.id]?.signingIn != null;
  const gemini = kinds.includes("google");
  const takesKey = gemini || kinds.includes("claude") || kinds.includes("anthropic");

  // A sign-in that began before this page was loaded goes on, and shows here.
  useEffect(() => {
    if (signsIn) void store.loadClaudeConnectors(agent.id);
  }, [signsIn, agent.id]);

  /** Sign in to the person's ChatGPT plan in the browser. The plan joins the agent's Model center, and the agent starts on it. */
  async function signIn(way: "browser" | "code" = "browser") {
    const mine = ++attempt.current;
    setProblem(null);
    setBusy("chatgpt");
    onBusy(true);
    await withFirstMessage(agent.id, async () => {
      const refused = await store.signInChatGpt(agent.id, way);
      // A sign-in that was stopped answers late, and the one that took its place goes on.
      if (mine !== attempt.current) return;
      if (refused) setSignInProblem(refused);
      else await store.lifecycle(agent.id, running ? "restart" : "start");
    });
    if (mine !== attempt.current) return;
    setBusy(null);
    onBusy(false);
  }

  async function stopSignIn() {
    attempt.current++;
    await store.stopPlanSignIn(agent.id);
    setBusy(null);
    onBusy(false);
  }

  async function saveKey() {
    if (!gemini && pastedKeyKind(key) === null) {
      setProblem(WORDS.refused(agent.name, signsIn));
      return;
    }
    setProblem(null);
    setBusy("key");
    onBusy(true);
    // The key joins the agent's Model center. A running agent that takes it at once is left alone. Any other agent
    // reads the key at its next start, so it starts here.
    await withFirstMessage(agent.id, async () => {
      const refused = await store.addModelKey(agent.id, key.trim());
      if (refused) setProblem(refused);
      else {
        setKey("");
        const next = afterFirstKey(running, store.snapshot().modelCenters[agent.id]);
        if (next) await store.lifecycle(agent.id, next);
      }
    });
    setBusy(null);
    onBusy(false);
  }

  return (
    <section aria-labelledby={titleId} className="panel pop-in overflow-hidden">
      <header className="flex items-start gap-3 border-b border-line px-4 py-3">
        <Seal agent={agent} size={30} />
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-[14px] font-semibold [overflow-wrap:anywhere]">
            {WORDS.title(agent.name)}
          </h2>
          <p className="mt-0.5 text-[12px] text-pretty text-ink-2 [overflow-wrap:anywhere]">
            {WORDS.lead(agent.name)} {WORDS.shared(agent.name)}
          </p>
          {agent.runtime.type === "local" && (
            <p className="mt-1 text-[12px] text-pretty text-ink-3 [overflow-wrap:anywhere]">{WORDS.here(agent.name)}</p>
          )}
        </div>
      </header>

      {kinds.includes("chatgpt") && (
        <div className="flex flex-col items-start gap-1 px-4 pt-3 last-of-type:pb-1">
          <Button variant="primary" disabled={busy !== null || signingIn !== null} aria-busy={busy === "chatgpt"} onClick={() => void signIn()}>
            {WORDS.signInChatGpt}
          </Button>
          <p className="text-[12px] text-pretty text-ink-3">{WORDS.chatgpt}</p>
        </div>
      )}
      {signInProblem && !signingIn && (
        <p role="alert" className="mx-4 mt-2 text-[12px] text-pretty text-fail-ink">
          {signInProblem}
        </p>
      )}

      {signsIn && (
        <div className="space-y-2.5 px-4 pt-3">
          {!claudeWaits && (
            <div className="flex flex-col items-start gap-1">
              <ClaudeSignInButton agentId={agent.id} disabled={busy !== null} />
              <p className="text-[12px] text-pretty text-ink-3">{WORDS.claude}</p>
            </div>
          )}
          <ClaudeSignInState agentId={agent.id} />
        </div>
      )}

      {signingIn && (
        <div className="mx-4 mt-3 rounded-md border border-line bg-sunken px-3 py-2.5">
          <PlanSignIn
            agentId={agent.id}
            name="ChatGPT"
            signingIn={signingIn}
            onUseCode={() => void stopSignIn().then(() => signIn("code"))}
          />
          <Button variant="quiet" dense className="mt-2 -ml-2" onClick={() => void stopSignIn()}>
            Cancel
          </Button>
        </div>
      )}

      {takesKey && (
        <form
          className={gemini ? "px-4 py-3" : "px-4 pt-3"}
          onSubmit={(event) => {
            event.preventDefault();
            void saveKey();
          }}
        >
          <div aria-live="polite">{(pastedKeyKind(key) === "claude" || (!signsIn && kinds.includes("claude"))) && <PlanWarning warning={signsIn ? PLAN_WARNINGS.claudeToken : PLAN_WARNINGS.claudeTokenOnly} className="mb-2" />}</div>
          <label htmlFor={keyId} className="flex items-center gap-1.5 text-[13px] font-medium">
            <KeyRound size={14} aria-hidden className="text-ink-3" />
            {gemini ? "Paste a Gemini API key" : signsIn ? WORDS.apiKeyLabel : WORDS.keyLabel}
          </label>
          <div className="mt-1.5 flex items-center gap-2">
            <input
              id={keyId}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              placeholder={gemini ? "AIza… or AQ.…" : "sk-ant-…"}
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
          {busy === "key" && (
            <p role="status" className="mt-1.5 flex items-center gap-2 text-[12px] text-ink-2">
              <LoaderCircle size={13} aria-hidden className="shrink-0 animate-spin motion-reduce:animate-none" />
              {WORDS.starting(agent.name)}
            </p>
          )}
          <ul id={`${keyId}-where`} className="mt-2 space-y-0.5 text-[12px] text-pretty text-ink-3">
            {gemini ? <li>Get a key from Google AI Studio at aistudio.google.com.</li> : (
              <>
                {!signsIn && <li>{WORDS.claudeWhere}</li>}
                <li>{WORDS.anthropicWhere}</li>
              </>
            )}
          </ul>
        </form>
      )}

      {!gemini && <div className="px-3 pt-2 pb-3">
        <Button
          variant="quiet"
          dense
          disabled={busy !== null}
          onClick={() => {
            closePanel(agent.id);
            onClose();
            store.sendFirstMessages();
          }}
        >
          {WORDS.otherWay}
        </Button>
        <p className="px-2 text-[12px] text-pretty text-ink-3 [overflow-wrap:anywhere]">{WORDS.otherWayWhy(agent.name)}</p>
      </div>}
    </section>
  );
}
