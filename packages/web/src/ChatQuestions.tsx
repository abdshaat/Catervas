import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AgentView } from "@catervas/daemon";
import type { ChatAnswer } from "@catervas/core";
import type { ChatItem } from "./chat";
import { canSendAnswers, oneClickAnswer, answeredWords, type Draft } from "./chatQuestions";
import { ServiceLogo } from "./Catalog";
import { mayManagePeople } from "./people";
import { store, useCatervas } from "./store";
import { Button } from "./ui";
import { sleepsWhenIdle } from "./wake";

/** How often a sign-in begun on the card is looked at, until the connector says it is signed in. */
const SIGN_IN_CHECK_MS = 3000;
/** How long the card looks, after the Sign in button was pressed, before it leaves the person to say so. */
const SIGN_IN_WATCH_MS = 10 * 60_000;
/** How many times the card tries to send its own answer after a sign-in, a few seconds apart. */
const SIGN_IN_SEND_TRIES = 10;

/**
 * A card of questions the agent asked inside its chat with ask_in_chat (owner, 26 November 2026): choices to
 * pick one, choices to pick several, or yes and no, with a box under every question for the person's own words
 * (yes-or-no questions too since 7 December 2026). One question with one answer goes with a single click; otherwise Send answers sends them together.
 * The answers reach the agent as the person's next message in this conversation. Waiting on you shows the same
 * card until it is answered, and an answer given in either place closes both.
 */
export function ChatQuestions({
  item,
  agent,
  sessionId,
  shared = false,
  marked = true,
}: {
  item: Extract<ChatItem, { kind: "questions" }>;
  agent: Pick<AgentView, "id" | "name">;
  sessionId: string;
  shared?: boolean;
  /** False on Waiting on you, so that "Open the conversation" finds the chat's own card, not this copy. */
  marked?: boolean;
}) {
  if (item.questions.length === 1 && item.questions[0]!.kind === "sign-in" && item.questions[0]!.connector) {
    return <SignInQuestion item={item} agent={agent} sessionId={sessionId} shared={shared} marked={marked} />;
  }
  return <QuestionsCard item={item} agent={agent} sessionId={sessionId} shared={shared} marked={marked} />;
}

function QuestionsCard({
  item,
  agent,
  sessionId,
  shared,
  marked,
}: {
  item: Extract<ChatItem, { kind: "questions" }>;
  agent: Pick<AgentView, "id" | "name">;
  sessionId: string;
  shared: boolean;
  marked: boolean;
}) {
  const [drafts, setDrafts] = useState<Draft[]>(() => item.questions.map(() => ({ picked: [], own: "" })));
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (item.answers !== undefined) {
    return (
      <p className="flex items-center gap-1.5 text-[13px] text-ink-2">
        <Check size={14} aria-hidden className="shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{answeredWords(item.questions, shared ? item.answeredBy : undefined)}</span>
      </p>
    );
  }

  if (item.passed) {
    return (
      <p className="text-[13px] text-ink-3 [overflow-wrap:anywhere]">
        {item.questions.length === 1 ? `You replied in the chat instead: ${item.questions[0]!.question}` : `You replied in the chat instead of answering ${item.questions.length} questions`}
      </p>
    );
  }

  async function send(answers: ChatAnswer[]) {
    setSending(true);
    setProblem(null);
    const failed = await store.answerQuestions(agent.id, sessionId, item.id, answers);
    setSending(false);
    if (failed !== null) setProblem(failed);
  }

  const single = oneClickAnswer(item.questions);
  const set = (index: number, next: Draft) => setDrafts((current) => current.map((each, at) => (at === index ? next : each)));

  return (
    <div role="group" aria-label={`Questions from ${agent.name}`} data-question={marked ? item.id : undefined} className="panel pop-in border-line-mid px-4 py-3.5 text-[13px] shadow-xs">
      <p className="text-ink-2">
        <span className="font-medium text-ink">{agent.name}</span> {item.questions.length === 1 ? "asks you" : "asks you a few things"}:
      </p>
      <div className="mt-2 space-y-3.5">
        {item.questions.map((question, index) => {
          const draft = drafts[index]!;
          const ownId = `${item.id}-own-${index}`;
          return (
            <fieldset key={index} disabled={sending} className="min-w-0">
              <legend className="mb-2 text-pretty whitespace-pre-wrap font-medium [overflow-wrap:anywhere]">{question.question}</legend>
              <div role={question.multiple ? "group" : "radiogroup"} aria-label={question.question} className="flex flex-wrap gap-1.5">
                {question.choices.map((choice) => {
                  const chosen = draft.picked.includes(choice);
                  return (
                    <button
                      key={choice}
                      type="button"
                      role={question.multiple ? "checkbox" : "radio"}
                      aria-checked={chosen}
                      title={choice}
                      onClick={() => {
                        if (single) return void send([{ picked: [choice], own: null }]);
                        const picked = question.multiple
                          ? chosen
                            ? draft.picked.filter((each) => each !== choice)
                            : [...draft.picked, choice]
                          : chosen
                            ? []
                            : [choice];
                        set(index, { ...draft, picked });
                      }}
                      className={`inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-lg border px-3 py-1 text-left text-[13px] transition-colors pointer-coarse:min-h-11 ${
                        chosen ? "border-focus bg-surface font-medium text-ink shadow-xs" : "border-line-mid bg-surface text-ink-2 hover:border-line-strong hover:text-ink"
                      }`}
                    >
                      {question.multiple && (
                        <span
                          aria-hidden
                          className={`flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border ${chosen ? "border-focus bg-focus text-surface" : "border-line-strong"}`}
                        >
                          {chosen && <Check size={10} strokeWidth={3} />}
                        </span>
                      )}
                      <span className="min-w-0 [overflow-wrap:anywhere]">{choice}</span>
                    </button>
                  );
                })}
              </div>
              <label htmlFor={ownId} className="sr-only">
                Your own answer to {question.question}
              </label>
              <input
                id={ownId}
                value={draft.own}
                maxLength={2000}
                autoComplete="off"
                placeholder="Or write your own answer"
                className="field mt-2 w-full"
                onChange={(event) => set(index, { ...draft, own: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing && canSendAnswers(item.questions, drafts)) {
                    event.preventDefault();
                    void send(answersOf(drafts));
                  }
                }}
              />
            </fieldset>
          );
        })}
      </div>
      {(!single || drafts.some((draft) => draft.own.trim() !== "")) && (
        <div className="mt-3 flex items-center justify-end gap-2">
          <Button variant="primary" disabled={sending || !canSendAnswers(item.questions, drafts)} onClick={() => void send(answersOf(drafts))}>
            {sending ? "Sending…" : item.questions.length === 1 ? "Send answer" : "Send answers"}
          </Button>
        </div>
      )}
      {problem && (
        <p role="alert" className="mt-2 text-[12px] text-fail-ink">
          {problem}
        </p>
      )}
    </div>
  );
}

function answersOf(drafts: readonly Draft[]): ChatAnswer[] {
  return drafts.map((draft) => ({ picked: draft.picked, own: draft.own.trim() === "" ? null : draft.own.trim() }));
}

/**
 * A card that asks the person to sign in to one of the agent's connectors, from ask_to_sign_in (owner, 8 December
 * 2026). Sign in opens the service's own page in a new tab, as the Connectors tab does. Once the connector says it is
 * signed in, the card answers "I signed in" by itself; the person can also answer that, or "Not now", by hand. In the
 * cloud only an Owner signs in, as on the Connectors tab.
 */
function SignInQuestion({
  item,
  agent,
  sessionId,
  shared,
  marked,
}: {
  item: Extract<ChatItem, { kind: "questions" }>;
  agent: Pick<AgentView, "id" | "name">;
  sessionId: string;
  shared: boolean;
  marked: boolean;
}) {
  const question = item.questions[0]!;
  const connector = question.connector!;
  const [done, notNow] = [question.choices[0] ?? "I signed in", question.choices[1] ?? "Not now"];
  const state = useCatervas();
  const full = state.agents.find((each) => each.id === agent.id);
  const cloud = full !== undefined && sleepsWhenIdle(full);
  const people = state.people[full?.group?.id ?? ""];
  const maySignIn = !cloud || mayManagePeople(people);
  const signedIn = cloud
    ? state.cloudConnections[agent.id]?.connectors.find((each) => each.name === connector.name)?.signedIn === true
    : full?.connectors.find((each) => each.name === connector.name && each.inherited === connector.workspace)?.signedIn === true;
  // A card for a library service the agent did not hold when it asked adds it first (card kcard_8d973d82e8). What the
  // agent holds now decides, so that a second press after an add that worked only signs in.
  const held = cloud
    ? state.cloudConnections[agent.id]?.connectors.some((each) => each.name === connector.name)
    : full?.connectors.some((each) => each.name === connector.name);
  const adds = connector.add === true && held === false;
  const [nextWaking, setNextWaking] = useState(false);
  const [opening, setOpening] = useState(false);
  const [watching, setWatching] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const answered = item.answers !== undefined;
  const sent = useRef(false);

  // The cloud's connectors are read from the host; a person's own computer sends every change by itself.
  useEffect(() => {
    if (cloud && !answered && state.cloudConnections[agent.id] === undefined) void store.loadCloudConnections(agent.id);
  }, [cloud, answered, agent.id, state.cloudConnections]);

  // After Sign in, the card looks again every few seconds in the cloud, until the sign-in is done or ten minutes pass.
  useEffect(() => {
    if (!watching || !cloud || answered) return;
    const began = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - began > SIGN_IN_WATCH_MS) {
        clearInterval(timer);
        setWatching(false);
      } else void store.loadCloudConnections(agent.id);
    }, SIGN_IN_CHECK_MS);
    return () => clearInterval(timer);
  }, [watching, cloud, answered, agent.id]);

  /**
   * Send the answer. The answer that the card sends by itself after a sign-in is tried a few times: on a person's own
   * computer Catervas restarts the agent as soon as the sign-in works, and a message cannot reach it until it is back.
   */
  async function send(choice: string, tries = 1) {
    if (sent.current) return;
    sent.current = true;
    setSending(true);
    setProblem(null);
    let failed: string | null = null;
    for (let attempt = 1; attempt <= tries; attempt++) {
      failed = await store.answerQuestions(agent.id, sessionId, item.id, [{ picked: [choice], own: null }]);
      // An answer that Catervas refused for good, such as one given already in another place, is not tried again.
      if (failed === null || attempt === tries || /already been answered|no longer waiting/.test(failed)) break;
      await new Promise((settle) => setTimeout(settle, SIGN_IN_CHECK_MS));
    }
    setSending(false);
    if (failed !== null) {
      sent.current = false;
      setProblem(failed);
    }
  }

  // The sign-in begun on this card is done: the agent is told at once, so that it goes on. A connector that already
  // showed as signed in when the button was pressed, as for a sign-in to do again, must first show as not signed in,
  // so that opening the tab alone never answers for the person.
  const wasSignedIn = useRef(false);
  useEffect(() => {
    if (watching && !signedIn) wasSignedIn.current = false;
    if (watching && signedIn && !answered && !wasSignedIn.current) {
      setWatching(false);
      void send(done, SIGN_IN_SEND_TRIES);
    }
    // send is the same function in effect on every render; only these values decide.
  }, [watching, signedIn, answered]);

  async function signIn() {
    setProblem(null);
    if (adds && !cloud) {
      // On a person's own computer the library's entry is put on the shelf, given to the agent, and signed in to, with
      // the tab opened at once as on the Connectors tab.
      const entry = state.catalog.find((each) => each.name === connector.name);
      if (!entry) return setProblem(`${connector.title} is not in the library of this Catervas. Add it on the agent's Connectors tab.`);
      setOpening(true);
      const added = await store.connectFromCatalog(agent.id, entry, {});
      setOpening(false);
      if (!added) return;
      wasSignedIn.current = false;
      setWatching(true);
      return;
    }
    if (cloud) {
      // The window is opened at once, while the click still counts, and sent to the service once its address is known.
      const opened = window.open("", "_blank");
      setOpening(true);
      if (adds) {
        const added = await store.addCloudConnector(agent.id, connector.name, {});
        if (!added) {
          setOpening(false);
          return void opened?.close();
        }
        setNextWaking(added.nextWaking);
      }
      const url = await store.connectorSignIn(agent.id, connector.name);
      setOpening(false);
      if (url && opened) opened.location.href = url;
      else if (url) window.location.href = url;
      else return void opened?.close();
    } else {
      setOpening(true);
      await store.signIn(connector.workspace && full?.group ? full.group.id : agent.id, connector.name);
      setOpening(false);
    }
    wasSignedIn.current = signedIn;
    setWatching(true);
  }

  if (answered) {
    const picked = item.answers![0]?.picked[0];
    const by = shared && item.answeredBy ? `${item.answeredBy}: ` : "";
    return (
      <p className="flex items-center gap-1.5 text-[13px] text-ink-2">
        <Check size={14} aria-hidden className="shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {by}
          {picked ? `${connector.title}: ${picked}` : answeredWords(item.questions)}
        </span>
      </p>
    );
  }

  if (item.passed) {
    return <p className="text-[13px] text-ink-3 [overflow-wrap:anywhere]">You replied in the chat instead of signing in to {connector.title}</p>;
  }

  return (
    <div role="group" aria-label={`${agent.name} asks you to sign in to ${connector.title}`} data-question={marked ? item.id : undefined} className="panel pop-in border-line-mid px-4 py-3.5 text-[13px] shadow-xs">
      <div className="flex items-start gap-3">
        <ServiceLogo name={connector.name} size={36} />
        <div className="min-w-0 flex-1">
          <p className="text-ink-2">
            <span className="font-medium text-ink">{agent.name}</span> asks you to sign in to <span className="font-medium text-ink">{connector.title}</span>
            {connector.workspace ? " for the whole workspace" : ""}
          </p>
          <p className="mt-1 text-pretty whitespace-pre-wrap [overflow-wrap:anywhere]">{question.question}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {maySignIn ? (
          <Button variant="primary" onClick={() => void signIn()} disabled={opening || sending} aria-busy={opening}>
            {adds ? `Add and sign in to ${connector.title}` : signedIn ? `Sign in to ${connector.title} again` : `Sign in to ${connector.title}`}
          </Button>
        ) : (
          <span className="text-ink-2">An Owner of this workspace signs in.</span>
        )}
        <Button variant={signedIn ? "plain" : "quiet"} onClick={() => void send(done, SIGN_IN_SEND_TRIES)} disabled={sending}>
          {done}
        </Button>
        <Button variant="quiet" onClick={() => void send(notNow)} disabled={sending}>
          {notNow}
        </Button>
      </div>
      {(adds || nextWaking) && (
        <p className="mt-2 text-[12px] text-ink-3">
          {adds ? `This gives ${agent.name} ${connector.title} first. ` : ""}
          {agent.name} can use {connector.title} {nextWaking ? "from its next waking" : "after its next start"}.
        </p>
      )}
      {watching && !signedIn && (
        <p role="status" className="mt-2 text-[12px] text-ink-3">
          Finish the sign-in in the new tab. {agent.name} hears of it by itself.
        </p>
      )}
      {problem && (
        <p role="alert" className="mt-2 text-[12px] text-fail-ink">
          {problem}
        </p>
      )}
    </div>
  );
}
