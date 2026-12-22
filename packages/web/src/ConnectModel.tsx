import { KeyRound, LoaderCircle } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { AgentView } from "@catervas/daemon";
import { ClaudeSignInButton, ClaudeSignInState } from "./ClaudeSignIn";
import { CONNECT_WORDS as WORDS, connectableKinds, needsModel, pastedKeyKind } from "./connectModel";
import { store, useCatervas } from "./store";
import { Button, FIELD, Seal } from "./ui";

/** The key in this browser that says the person closed the panel, because the agent has a sign-in that Catervas does not see. */
const closedKey = (agentId: string) => `catervas.connect-closed.${agentId}`;

function isClosed(agentId: string): boolean {
  try {
    return localStorage.getItem(closedKey(agentId)) !== null;
  } catch {
    return false;
  }
}

function closePanel(agentId: string): void {
  try {
    localStorage.setItem(closedKey(agentId), "1");
  } catch {
    // A browser that keeps nothing asks again at the next visit.
  }
}

/**
 * Whether this agent's chat shows "Connect <agent> to a model" in place of the message box. It reads the agent's own
 * Model center once, because a key there also gives the agent a model.
 */
export function useNeedsModel(agent: AgentView | null): boolean {
  const { modelCenters } = useCatervas();
  const groupId = agent?.group?.id ?? null;
  const candidate = agent !== null && agent.retired === undefined && groupId !== null;
  // Read again each time the agent starts or stops, because a running agent takes a Model center key only at its
  // start, and the Model center then names the key it uses.
  useEffect(() => {
    if (!candidate || agent === null) return;
    void store.loadModelCenter(agent.id);
  }, [candidate, agent?.id, agent?.state]);
  if (!candidate || agent === null) return false;
  return needsModel(agent, modelCenters[agent.id]) && !isClosed(agent.id);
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
  const [busy, setBusy] = useState<null | "chatgpt" | "key">(null);
  const titleId = useId();
  const keyId = useId();
  const running = agent.state === "running";
  const center = useCatervas().modelCenters[agent.id];
  const signingIn = center?.signingIn ?? null;
  const kinds = connectableKinds(center);
  // An agent on this computer signs in to Claude itself. One in a container still takes a pasted token.
  const signsIn = center?.agent.claudeSignIn === true;
  const claudeWaits = useCatervas().claudeConnectors[agent.id]?.signingIn != null;
  const takesKey = kinds.includes("claude") || kinds.includes("anthropic");

  async function signInChatGpt() {
    setProblem(null);
    setBusy("chatgpt");
    onBusy(true);
    // The plan joins the agent's Model center; the agent takes it when it starts again.
    if (await store.addChatGptPlan(agent.id)) await store.lifecycle(agent.id, running ? "restart" : "start");
    setBusy(null);
    onBusy(false);
  }

  async function saveKey() {
    if (pastedKeyKind(key) === null) {
      setProblem(WORDS.refused(agent.name));
      return;
    }
    setProblem(null);
    setBusy("key");
    onBusy(true);
    // The key joins the agent's Model center, and takes effect at its next start, so it starts again here.
    const refused = await store.addModelKey(agent.id, key.trim());
    if (refused) setProblem(refused);
    else {
      setKey("");
      await store.lifecycle(agent.id, running ? "restart" : "start");
    }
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
        </div>
      </header>

      {kinds.includes("chatgpt") && (
        <div className="flex flex-col items-start gap-1 px-4 pt-3 last-of-type:pb-1">
          <Button variant="primary" disabled={busy !== null || signingIn !== null} aria-busy={busy === "chatgpt"} onClick={() => void signInChatGpt()}>
            Sign in with ChatGPT
          </Button>
          <p className="text-[12px] text-pretty text-ink-3">{WORDS.chatgpt}</p>
        </div>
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
        <div className="mx-4 mt-3 rounded-md border border-line bg-sunken px-3 py-2.5 text-[13px]" aria-live="polite">
          {signingIn.page ? (
            <>
              <a href={signingIn.page} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
                Open the sign-in page
              </a>
              {signingIn.code && (
                <p className="mt-1">
                  Enter this code only on the OpenAI page: <code className="select-all font-mono font-semibold">{signingIn.code}</code>
                </p>
              )}
              <span className="block text-[12px] text-ink-3">Sign in there. Then {agent.name} starts again, and this box closes.</span>
            </>
          ) : (
            <span className="flex items-center gap-2 text-ink-2">
              <LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />
              Getting the sign-in page…
            </span>
          )}
        </div>
      )}

      {takesKey && (
        <form
          className="px-4 pt-3"
          onSubmit={(event) => {
            event.preventDefault();
            void saveKey();
          }}
        >
          <label htmlFor={keyId} className="flex items-center gap-1.5 text-[13px] font-medium">
            <KeyRound size={14} aria-hidden className="text-ink-3" />
            {signsIn ? WORDS.apiKeyLabel : WORDS.keyLabel}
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
          {busy === "key" && (
            <p role="status" className="mt-1.5 flex items-center gap-2 text-[12px] text-ink-2">
              <LoaderCircle size={13} aria-hidden className="shrink-0 animate-spin motion-reduce:animate-none" />
              {WORDS.starting(agent.name)}
            </p>
          )}
          <ul id={`${keyId}-where`} className="mt-2 space-y-0.5 text-[12px] text-pretty text-ink-3">
            {!signsIn && <li>{WORDS.claudeWhere}</li>}
            <li>{WORDS.anthropicWhere}</li>
          </ul>
        </form>
      )}

      <div className="px-3 pt-2 pb-3">
        <Button
          variant="quiet"
          dense
          disabled={busy !== null}
          onClick={() => {
            closePanel(agent.id);
            onClose();
          }}
        >
          {WORDS.otherWay}
        </Button>
      </div>
    </section>
  );
}
