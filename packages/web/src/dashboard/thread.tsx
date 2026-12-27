import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isCommandText } from "@catervas/core";
import { buildTranscript, sameItem, type ChatItem } from "../chatLogic";
import type { SymbolName } from "../phoneSymbols";
import { answeredWords, askedSteps, didNotWork, saidWords, stepsWords, stepWords, withSteps, type Shown } from "../phoneWords";
import { Approval, AskCard, Questions } from "./asked";
import { useAway, useDeskOf, useShared } from "./context";
import { chatKey, useDesk } from "./desk";
import { Away, AwayNote, Bar, Connection, fits, giveBack, MessageBox, Problem, useDraft } from "./frame";
import { useMenu, type MenuItem } from "./menu";
import { AgentCato, Calm, Done, Dot, Icon, IconButton, Spinner } from "./parts";
import { open, push, topOf } from "./route";
import { Text } from "./text";

/** From how near to an end of the thread it counts as that end. */
const AT_END = 80;
const NEAR_TOP = 600;
/** The room above a card that the thread goes to. */
const ASK_ROOM = 12;
/** How much of a card must show before the person knows that it is there. */
const ASK_SEEN = 60;

/** One thread, as it happens. The newest is at the bottom, near the thumb, where the person answers and writes. */
export function Thread({ agent: agentId, session }: { agent: string; session: string }) {
  const { desk, computer } = useShared();
  const key = chatKey(agentId, session);
  const chat = useDesk(desk, (state) => state.chats[key]);
  const sent = useDesk(desk, (state) => (state.sending?.key === key ? state.sending.text : null));
  const agent = useDesk(desk, (state) => state.agents.find((each) => each.id === agentId));
  const list = useDesk(desk, (state) => state.threads[agent?.groupId ?? ""]);
  const loaded = useDesk(desk, (state) => state.loaded);
  const online = useDesk(desk, (state) => state.link === "online");
  const older = useDesk(desk, (state) => state.older);
  const away = useAway();
  const { menu, opened, openMenu } = useMenu();
  const [text, setText] = useDraft(key);
  const [sending, setSending] = useState(false);
  const here = useRef(true);
  const thread = list?.find((each) => each.agentId === agentId && each.sessionId === session);

  useEffect(() => {
    here.current = true;
    void desk.openChat(agentId, session);
    return () => {
      here.current = false;
      desk.closeChat(agentId, session);
    };
  }, [desk, agentId, session]);

  const events = chat?.events;
  const { items, busy } = useMemo(() => buildTranscript(events ?? [], session), [events, session]);
  const shown = useMemo(() => withSteps(items.filter(visible), askedSteps(events ?? [])), [items, events]);
  const works = busy || sent !== null;
  const permissions = agent?.pendingPermissions.filter((each) => each.sessionId === session) ?? [];
  const questions = agent?.chatQuestions.filter((each) => each.sessionId === session) ?? [];
  const asks = permissions.length + questions.length;
  /** The plan that an approval is about, from the thread itself. */
  const planOf = (id: string) => items.flatMap((item) => (item.kind === "permission" && item.id === id ? [item.detail ?? null] : []))[0] ?? null;

  const { scroller, content, below, toEnd, toAsk } = useReading(key, chat?.events[0]?.seq, [...permissions, ...questions].map((each) => each.id).join(" "), () => desk.earlier(agentId, session));

  const send = async () => {
    const words = text.trim();
    if (sending || words === "") return;
    if (busy && !agent?.canSteer) return desk.tell(`${agent?.name ?? "The agent"} still works. Send this when it finishes, or stop it first.`);
    setSending(true);
    setText("");
    toEnd();
    // The words are in the thread at once. When the computer did not take them, they come back to the box.
    if (!(await desk.send(agentId, session, words, busy))) {
      const back = giveBack(desk, key, words);
      if (here.current) setText(back);
    }
    if (here.current) setSending(false);
  };
  const more = (): MenuItem[] => [
    ...(thread && !thread.state.settled && !older && !works && asks === 0 && online ? [{ key: "settle", title: "Settle this thread", mark: <Icon name="ok" />, onPress: () => void desk.settle(agentId, session) }] : []),
    { key: "all", title: `All threads of ${agent?.name ?? "this agent"}`, mark: <Icon name="list" />, onPress: () => open({ at: "agent", agent: agentId }) },
  ];

  if (!agent) {
    return (
      <>
        <Bar title="Thread" below={<Connection />} />
        <div className="d-scroll">
          <div className="d-column">{away ? <Away /> : loaded ? <Calm title="This thread is not here" words={`It was deleted, or its agent left ${computer}.`} /> : <Spinner />}</div>
        </div>
      </>
    );
  }
  return (
    <>
      <Bar
        title={thread?.title?.trim() || (list ? "New thread" : "")}
        below={
          <>
            <AgentCato id={agentId} size={15} />
            <span>{agent.name}</span>
            {thread?.state.settled && (
              <span className="d-is-settled">
                <Icon name="ok" size={15} />
                Settled
              </span>
            )}
            {!online && !away && <Dot tone="working" />}
          </>
        }
      >
        <IconButton icon="edit" size={21} label="New thread" onClick={() => open({ at: "home" })} />
        <IconButton icon="dots" label="More for this thread" aria-haspopup="menu" aria-expanded={opened} onClick={(event) => openMenu(event.currentTarget, "This thread", more(), { width: 300, end: true })} />
        {menu}
      </Bar>
      <div className="d-notes">
        <Problem />
        <AwayNote />
      </div>
      <div className="d-thread">
        <div ref={scroller} className="d-scroll">
          <div ref={content} className="d-talk" role="log" aria-label="Messages">
            {chat?.loading && (shown.length === 0 ? sent === null : chat.read || chat.more) && <Spinner />}
            {chat?.read && shown.length === 0 && !works && asks === 0 && (
              <div className="d-nothing">
                <AgentCato id={agentId} size={52} />
                <p>No messages yet. Write the first one below.</p>
              </div>
            )}
            {shown.map((item) => (
              <Item key={`${item.kind}${item.key}`} item={item} />
            ))}
            {sent !== null && <Mine text={sent} />}
            {permissions.map((permission) => (
              <AskCard key={permission.id} label="Approval">
                <Approval agentId={agentId} permission={permission} plan={planOf(permission.id)} />
              </AskCard>
            ))}
            {questions.map((each) => (
              <AskCard key={each.id} label="Question">
                <Questions agentId={agentId} sessionId={session} id={each.id} questions={each.questions} />
              </AskCard>
            ))}
            {works && asks === 0 && (
              <p role="status" className="d-works">
                <Dot tone="working" />
                {!online ? `Waiting for ${computer}` : `${agent.name} is working`}
              </p>
            )}
          </div>
        </div>
        {below && (
          <button type="button" className="d-newest" aria-label={below === "ask" ? "Go to what waits on you" : "Go to the newest message"} onClick={() => (below === "ask" ? toAsk() : toEnd())}>
            <Icon name="down" />
            {below === "ask" && <span aria-hidden className="d-pink" />}
          </button>
        )}
      </div>
      {agent.retired === null && (
        <MessageBox label="Message" placeholder={fits(agent.name) ? `Reply to ${agent.name}…` : "Reply…"} text={text} onText={setText} onSend={() => void send()} sending={sending} disabled={!online} onStop={busy ? () => void desk.stopReply(agentId, session) : undefined} />
      )}
    </>
  );
}

/**
 * Where the person reads. At the end, the thread stays at its newest while a reply grows, a card opens or the keyboard
 * comes. A question that is longer than the screen shows from its beginning. Further up, what is read stays in its
 * place, also when earlier turns come in above it.
 */
function useReading(key: string, first: number | undefined, asks: string, earlier: () => void) {
  // In the state, because the thread is drawn only after its agent is known.
  const [field, scroller] = useState<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement>(null);
  /** What the thread holds on to: its end, the beginning of the first card, or the place where the person reads. */
  const stays = useRef<"end" | "ask" | null>("end");
  const [below, setBelow] = useState<"ask" | "newest" | null>(null);
  const ask = useRef(earlier);
  ask.current = earlier;
  const before = useRef({ first, height: 0 });

  /** How far the first card stands under the top of what the person sees, or null without a card. */
  const cardAt = () => {
    const card = content.current?.querySelector(".d-ask");
    return card ? card.getBoundingClientRect().top - field!.getBoundingClientRect().top : null;
  };
  /** The place where the thread rests: its end, or the beginning of a card that does not fit above the end. */
  const rest = () => {
    const end = field!.scrollHeight - field!.clientHeight;
    const card = cardAt();
    const top = card === null ? end : Math.min(end, field!.scrollTop + card - ASK_ROOM);
    stays.current = top < end ? "ask" : "end";
    return top;
  };
  const glide = (top: number) => {
    if (!field) return;
    const glides = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    // From far up it glides only the last part of the way.
    if (glides) field.scrollTop = Math.max(field.scrollTop, top - 1.5 * field.clientHeight);
    field.scrollTo({ top, behavior: glides ? "smooth" : "auto" });
  };
  const toEnd = () => {
    stays.current = "end";
    if (field) glide(field.scrollHeight - field.clientHeight);
  };
  const toAsk = () => field && glide(rest());

  useLayoutEffect(() => {
    if (!field) return;
    const grew = field.scrollHeight - before.current.height;
    if (first !== undefined && before.current.first !== undefined && first < before.current.first && stays.current === null) field.scrollTop += grew;
    before.current = { first, height: field.scrollHeight };
  });
  useLayoutEffect(() => {
    if (!field) return;
    const left = topOf(location.hash);
    if (left === undefined) return void (field.scrollTop = rest());
    field.scrollTop = left;
    stays.current = null;
    // Its turns are not in memory any more, so that place is not there yet.
    if (field.scrollTop < left - AT_END) field.scrollTop = rest();
  }, [key, field]);
  const seen = useRef(asks);
  useLayoutEffect(() => {
    const isNew = asks !== "" && !seen.current.includes(asks);
    seen.current = asks;
    if (field && isNew && stays.current !== null) field.scrollTop = rest();
  }, [asks, field]);
  useEffect(() => {
    if (!field || !content.current) return;
    const look = () => {
      const left = field.scrollHeight - field.scrollTop - field.clientHeight;
      const card = cardAt();
      stays.current = left < AT_END ? "end" : card !== null && Math.abs(card - ASK_ROOM) < 4 ? "ask" : null;
      setBelow(card !== null && card > field.clientHeight - ASK_SEEN ? "ask" : left > 400 && card === null ? "newest" : null);
      if (field.scrollTop < NEAR_TOP) ask.current();
    };
    const sizes = new ResizeObserver(() => {
      // While the person writes on a card, their words stay in sight (page.ts), and nothing moves under them.
      if (stays.current && !document.activeElement?.closest(".d-ask")) field.scrollTop = stays.current === "ask" ? rest() : field.scrollHeight;
      before.current.height = field.scrollHeight;
      // Turns that do not fill the screen leave nothing to scroll, so the ones before them are read by themselves. A
      // card that came while the person reads further up is told on the button.
      look();
    });
    sizes.observe(content.current);
    sizes.observe(field);
    field.addEventListener("scroll", look, { passive: true });
    return () => {
      sizes.disconnect();
      field.removeEventListener("scroll", look);
    };
  }, [key, field]);
  return { scroller, content, below, toEnd, toAsk };
}

/** Thoughts stay on the computer's screen, and what waits for an answer has its card at the bottom. */
function visible(item: ChatItem): boolean {
  if (item.kind === "thought" || item.kind === "asked-card") return false;
  if (item.kind === "permission") return item.choice !== undefined && item.options.length > 0;
  if (item.kind === "questions") return item.answers !== undefined;
  return true;
}

const Line = ({ children, icon, bad }: { children: ReactNode; icon?: SymbolName; bad?: boolean }) => (
  <p className="d-said" data-bad={bad || undefined}>
    {icon && <Icon name={icon} size={18} />}
    <span>{children}</span>
  </p>
);

/** Something the agent made or changed. An artifact opens here, and a file on the computer. */
function Made({ title, detail, onPress }: { title: string; detail: string; onPress?: () => void }) {
  const inside = (
    <>
      <Icon name="file" />
      <span>
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
      {onPress && <Icon name="next" size={18} />}
    </>
  );
  return onPress ? (
    <button type="button" className="d-made" onClick={onPress}>
      {inside}
    </button>
  ) : (
    <div className="d-made">{inside}</div>
  );
}

/** The steps between two messages as one line, which opens in its place. */
function StepLine({ tools }: { tools: Extract<Shown, { kind: "steps" }>["tools"] }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <div className="d-steps">
      <button type="button" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
        <Icon name="list" size={18} />
        <span>{stepsWords(tools)}</span>
        <Icon name="down" size={18} />
      </button>
      {isOpen && (
        <ul>
          {tools.map((tool) => {
            // What ran is told exactly, because "Ran a command" alone says too little to the person who opens it.
            const exact = tool.toolKind === "execute" || tool.toolKind === "read" || tool.toolKind === "edit";
            return (
              <li key={tool.key} data-exact={exact || undefined} data-bad={didNotWork(tool) || undefined}>
                {`${exact ? tool.name : stepWords(tool)}${tool.asked === "waits" ? " (waits for your answer)" : tool.asked ? " (not run)" : didNotWork(tool) ? " (did not work)" : ""}`}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The person's own message. A command shows as one, in the letters of code. */
export const Mine = ({ text }: { text: string }) => (
  <p className="d-mine" data-command={isCommandText(text) || undefined}>
    <span className="sr-only">You: </span>
    {text}
  </p>
);

const same = (before: Shown, after: Shown): boolean =>
  before.kind === "steps" ? after.kind === "steps" && before.tools.length === after.tools.length && before.tools.every((tool, at) => sameItem(tool, after.tools[at]!)) : after.kind !== "steps" && sameItem(before, after);

const Item = memo(
  function Item({ item }: { item: Shown }) {
    const desk = useDeskOf();
    const older = useDesk(desk, (state) => state.older);
    switch (item.kind) {
      case "user":
        if (item.fromCatervas || item.automatic) return <Line>Catervas sent a message.</Line>;
        return <Mine text={`${item.text}${item.files?.map((file) => `\n${file.name}`).join("") ?? ""}`} />;
      case "assistant":
        return <Text text={item.text} />;
      case "steps":
        return <StepLine tools={item.tools} />;
      case "permission": {
        const option = item.options.find((each) => each.id === item.choice);
        return <Done no={!option || option.kind.startsWith("reject")}>{`${option ? saidWords(option.kind) : "Nobody answered"}: ${item.tool}`}</Done>;
      }
      case "questions":
        return <Done>{answeredWords(item.answers ?? [])}</Done>;
      case "plan":
        return (
          <ul className="d-plan" aria-label="The agent's plan">
            {item.steps.map((step, index) => (
              <li key={index} data-now={step.status === "in_progress" || undefined}>
                <span>{step.status === "done" ? <Icon name="ok" size={18} /> : <Dot tone={step.status === "in_progress" ? "working" : "quiet"} />}</span>
                {step.text}
                <span className="sr-only">{step.status === "done" ? ", done" : step.status === "in_progress" ? ", now" : ""}</span>
              </li>
            ))}
          </ul>
        );
      case "error":
        return item.resolved ? null : (
          <Line icon="alert" bad>
            {item.message}
          </Line>
        );
      case "notice":
        return <Line>{item.text}</Line>;
      case "file":
        return <Made title={item.name} detail="A file. Open it on your computer." />;
      case "item":
        return <Made title={item.name} detail={item.shown ? "In the workspace" : `${item.made ? "Made" : "Changed"} in the workspace`} {...(!older && { onPress: () => push({ at: "artifact", id: item.itemId }) })} />;
      case "outside":
        return <Made title={item.link.title || item.link.url} detail="Changed outside Catervas" />;
      default:
        return null;
    }
  },
  (before, after) => same(before.item, after.item),
);
