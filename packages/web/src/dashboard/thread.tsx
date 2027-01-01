import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isCommandText } from "@catervas/core";
import type { PhoneWaiting } from "@catervas/remote";
import { buildTranscript, sameItem, type ChatItem } from "../chatLogic";
import type { SymbolName } from "../phoneSymbols";
import { answeredWords, askedSteps, didNotWork, saidWords, sentLine, stepsWords, waitsFor, withSteps, type Shown, type ToolItem } from "../phoneWords";
import { kindSymbol } from "../phoneArtifacts";
import { ArtifactCard } from "./artifacts";
import { Approval, AskCard, Questions } from "./asked";
import { fits, giveBack, hasKeyboard, MessageBox, useDraft } from "./composer";
import { useAway, useDeskOf, useShared } from "./context";
import { chatKey, useDesk } from "./desk";
import { Away, AwayNote, Bar, Connection, Problem } from "./frame";
import { AboutSheet, ChangesSheet, GivenFile, SentFile, StepSheet } from "./look";
import { useMenu, type MenuItem } from "./menu";
import { AgentCato, Button, Calm, Copy, Done, Dot, Icon, IconButton, Spinner } from "./parts";
import { nowLine, stepLine, type StepLine as OneLine } from "../phoneSteps";
import { changedNames, clockWords, tookWords, withEnds, type TurnEnd } from "./reading";
import { open, push, topOf } from "./route";
import type { BoxFile } from "./sending";
import { Text } from "./text";

/** From how near to an end of the thread it counts as that end. */
const AT_END = 80;
const NEAR_TOP = 600;
/** The room above a card that the thread goes to. */
const ASK_ROOM = 12;
/** How much of a card must show before the person knows that it is there. */
const ASK_SEEN = 60;
/** How much of the card of an artifact must show before the person knows that it is there. */
const WORK_SEEN = 40;
/** The room above the message that the person just sent. */
const TURN_ROOM = 14;
/** How long the way to that message takes. */
const GLIDE_MS = 450;
/** How much must be out of sight below before a button leads there. */
const MORE_BELOW = 120;

const WRITES: OneLine = { icon: "edit", words: "Writing", exact: null };

/** What each approval of the thread was about: its kind, and its step where that is in the thread. */
const Asked = createContext<ReadonlyMap<string, { kind: ToolItem["toolKind"]; tool: ToolItem | undefined }>>(new Map());
/** The thread that an item belongs to, for the parts of it that open. */
const Here = createContext({ agentId: "", session: "" });

/** One thread, as it happens. The newest is at the bottom, near the thumb, where the person answers and writes. */
export function Thread({ agent: agentId, session }: { agent: string; session: string }) {
  const { desk, computer } = useShared();
  const key = chatKey(agentId, session);
  const chat = useDesk(desk, (state) => state.chats[key]);
  const sent = useDesk(desk, (state) => (state.sending?.key === key ? state.sending : null));
  const agent = useDesk(desk, (state) => state.agents.find((each) => each.id === agentId));
  const list = useDesk(desk, (state) => state.threads[agent?.groupId ?? ""]);
  const loaded = useDesk(desk, (state) => state.loaded);
  const online = useDesk(desk, (state) => state.link === "online");
  const older = useDesk(desk, (state) => state.older);
  const tells = useDesk(desk, (state) => state.can.includes("about"));
  const [about, setAbout] = useState(false);
  const away = useAway();
  const { menu, opened, openMenu } = useMenu();
  const [text, setText] = useDraft(key);
  const [sending, setSending] = useState(false);
  /** The person said no and wants to say what must change, so the message box asks for that. */
  const [refused, setRefused] = useState(false);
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
  // What is on the screen is no news any more.
  const newest = thread?.lastActiveAt;
  useEffect(() => {
    if (newest === undefined) return;
    const look = () => document.visibilityState === "visible" && desk.see(session, newest);
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [desk, session, newest]);

  const events = chat?.events;
  const { items, busy } = useMemo(() => buildTranscript(events ?? [], session), [events, session]);
  const shown = useMemo(() => withEnds(withSteps(items.filter(visible), askedSteps(events ?? [])), events ?? [], items), [items, events]);
  const now = items.findLast((item): item is ToolItem => item.kind === "tool" && (item.status === "running" || item.status === "waiting"));
  const writes = busy && items.at(-1)?.kind === "assistant";
  const began = busy ? events?.findLast(({ event }) => event.type === "turn.start")?.ts : undefined;
  const place = useMemo(() => ({ agentId, session }), [agentId, session]);
  /** The step that an approval is about, whose change the person reads before the answer. */
  const stepOf = (id: string) => {
    const asked = events?.findLast(({ event }) => event.type === "permission.request" && event.id === id)?.event;
    const call = asked?.type === "permission.request" ? asked.toolCallId : undefined;
    return call === undefined ? null : (items.findLast((item) => item.kind === "tool" && item.id === call)?.key ?? null);
  };
  const asked = useMemo(
    () =>
      new Map(
        (events ?? []).flatMap(({ event }) => (event.type === "permission.request" ? [[event.id, { kind: event.toolKind ?? "execute", tool: event.toolCallId === undefined ? undefined : items.findLast((item): item is ToolItem => item.kind === "tool" && item.id === event.toolCallId) }] as const] : [])),
      ),
    [items, events],
  );
  const works = busy || sent !== null;
  const permissions = agent?.pendingPermissions.filter((each) => each.sessionId === session) ?? [];
  const questions = agent?.chatQuestions.filter((each) => each.sessionId === session) ?? [];
  const asks = permissions.length + questions.length;
  const waiting = agent?.waitingMessages?.filter((each) => each.sessionId === session) ?? [];
  /** The plan that an approval is about, from the thread itself. */
  const planOf = (id: string) => items.flatMap((item) => (item.kind === "permission" && item.id === id ? [item.detail ?? null] : []))[0] ?? null;

  const { scroller, content, room, below, unseen, toEnd, toAsk, toWork, toSent } = useReading(key, chat?.events[0]?.seq, [...permissions, ...questions].map((each) => each.id).join(" "), works, () => desk.earlier(agentId, session));

  /** The artifacts of the newest reply whose cards are still out of sight below. */
  const unseenWork = useMemo(() => {
    const ids = unseen.split(" ");
    return shown.flatMap((item) => (item.kind === "item" && ids.includes(item.itemId) ? [item] : [])).filter((item, at, all) => all.findLastIndex((each) => each.itemId === item.itemId) === at);
  }, [shown, unseen]);

  const send = async (words: string, withFiles: boolean) => {
    if (sending) return;
    if (busy && !agent?.canSteer) return desk.tell(`${agent?.name ?? "The agent"} still works. Send this when it finishes, or stop it first.`);
    setSending(true);
    setText("");
    setRefused(false);
    toSent();
    // The words are in the thread at once. When the computer did not take them, they come back to the box.
    if (!(await desk.send(agentId, session, words, busy, withFiles ? desk.files.take(key) : null))) giveBack(desk, key, words);
    if (here.current) setSending(false);
  };
  const more = (): MenuItem[] => [
    ...(tells && online ? [{ key: "about", title: "About this thread", detail: "Requests, pull requests and files", mark: <Icon name="info" />, onPress: () => setAbout(true) }] : []),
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
            <AgentCato id={agentId} size={18} />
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
        {about && <AboutSheet agentId={agentId} session={session} title={thread?.title?.trim() || "New thread"} changes={about ? shown.flatMap((item) => (item.kind === "end" ? item.changes : [])) : []} onGone={() => setAbout(false)} />}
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
            <Here.Provider value={place}>
              <Asked.Provider value={asked}>
                {shown.map((item) => (
                  <Item key={`${item.kind}${item.key}`} item={item} />
                ))}
              </Asked.Provider>
            </Here.Provider>
            {sent !== null && <Leaving text={sent.text} files={sent.files} />}
            {permissions.map((permission) => (
              <AskCard key={permission.id} label="Approval">
                <Approval agentId={agentId} permission={permission} plan={planOf(permission.id)} step={stepOf(permission.id)} onNo={() => setRefused(true)} />
              </AskCard>
            ))}
            {questions.map((each) => (
              <AskCard key={each.id} label="Question">
                <Questions agentId={agentId} sessionId={session} id={each.id} questions={each.questions} />
              </AskCard>
            ))}
            {works && asks === 0 && <Works agentId={agentId} waitsFor={online ? null : computer} now={now ? nowLine(now) : writes ? WRITES : null} since={busy ? began : undefined} />}
            {waiting.length > 0 && <WaitingMessages agentId={agentId} session={session} messages={waiting} why={waitsFor(agent, session)} can={online} />}
          </div>
          <div ref={room} aria-hidden />
        </div>
        {below !== "ask" && unseenWork.length > 0 && (
          <button type="button" className="d-unseen" onClick={() => (unseenWork.length === 1 ? push({ at: "artifact", id: unseenWork[0]!.itemId, group: unseenWork[0]!.groupId }) : toWork())}>
            <Icon name={kindSymbol(unseenWork.length === 1 ? unseenWork[0]!.itemKind : "page")} size={18} />
            <span>{unseenWork.length === 1 ? unseenWork[0]!.name : `${unseenWork.length} artifacts`}</span>
            <Icon name={unseenWork.length === 1 ? "next" : "down"} size={18} />
          </button>
        )}
        {below && (
          <button type="button" className="d-newest" aria-label={below === "ask" ? "Go to what waits on you" : "Go to the newest message"} onClick={() => (below === "ask" ? toAsk() : toEnd())}>
            <Icon name="down" />
            {below === "ask" && <span aria-hidden className="d-pink" />}
          </button>
        )}
      </div>
      {agent.retired === null && (
        <MessageBox place={key} agent={agent} session={session} label="Message" asksFor={refused} placeholder={refused ? "What must change?" : busy && agent.canSteer ? (innerWidth < 360 ? "Add…" : "Add to this work…") : fits(agent.name) ? `${shown.length === 0 && !works ? "Ask" : "Reply to"} ${agent.name}…` : shown.length === 0 && !works ? "Write a message…" : "Reply…"} text={text} onText={setText} onSend={(words, withFiles) => void send(words, withFiles)} sending={sending} items={items} title={thread?.title?.trim() || undefined} onStop={busy ? () => void desk.stopReply(agentId, session) : undefined} />
      )}
    </>
  );
}

/**
 * Where the person reads. A message that was just sent goes to the top, and its answer grows under it without moving the
 * words that are read. What is longer than the screen moves up only as far as the beginning of the newest words of the
 * agent. A thread without work stays at its end, also when a card opens or the keyboard comes. A question that is longer
 * than the screen shows from its beginning. Further up, what is read stays in its place, also when earlier turns come in
 * above it.
 */
function useReading(key: string, first: number | undefined, asks: string, works: boolean, earlier: () => void) {
  // In the state, because the thread is drawn only after its agent is known.
  const [field, scroller] = useState<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement>(null);
  /** Empty room under a short turn, so that its message can stand at the top. */
  const room = useRef<HTMLDivElement>(null);
  /** What the thread holds on to: its end, the beginning of the first card, the turn that runs, or the place where the person reads. */
  const stays = useRef<"end" | "ask" | "turn" | null>("end");
  const [below, setBelow] = useState<"ask" | "newest" | null>(null);
  /** The ids of the artifacts that the newest reply made and whose cards are out of sight below. */
  const [unseen, setUnseen] = useState("");
  const ask = useRef(earlier);
  ask.current = earlier;
  const before = useRef({ first, height: 0 });
  /** A message was sent, and the thread glides to it when it is drawn. */
  const sent = useRef(false);
  const glidesUntil = useRef(0);
  /** Where the thread was put for the turn or the card. Another place is one that the person chose. */
  const putAt = useRef(0);
  /** How high the thread was on the screen, and whether its end was in sight. */
  const saw = useRef({ height: 0, end: true });

  const topIn = (each: Element) => each.getBoundingClientRect().top - field!.getBoundingClientRect().top + field!.scrollTop;
  /** How far the first card stands under the top of what the person sees, or null without a card. */
  const cardAt = () => {
    const card = content.current?.querySelector(".d-ask");
    return card ? card.getBoundingClientRect().top - field!.getBoundingClientRect().top : null;
  };
  /** The cards of artifacts under the person's newest message that are not in sight yet. */
  const workBelow = () => {
    const parts = [...content.current!.children];
    const end = field!.getBoundingClientRect().bottom - WORK_SEEN;
    return parts.slice(parts.findLastIndex((each) => each.matches(".d-mine")) + 1).filter((each): each is HTMLElement => each instanceof HTMLElement && each.dataset.artifact !== undefined && each.getBoundingClientRect().top > end);
  };
  /** Gives the turn the empty room that it needs, so that its message can stand at the top. Tells where the turn stands. */
  const makeRoom = () => {
    const parts = [...content.current!.children];
    // The message that began the turn. One that was added to the work stands among its steps, and the thread stays there.
    const from = parts.findLastIndex((each, at) => each.matches(".d-mine, .d-sent-files") && (at === 0 || parts[at - 1]!.matches(".d-end")));
    const end = Math.max(0, content.current!.offsetHeight - field!.clientHeight);
    const top = from < 0 ? 0 : Math.max(0, topIn(parts[from]!) - TURN_ROOM);
    room.current!.style.height = `${from < 0 ? 0 : Math.max(0, top - end)}px`;
    return { parts, from, end, top };
  };
  /** A turn that grew, such as by a card, needs less of its room. */
  const lessRoom = () => void (room.current!.offsetHeight > 0 && makeRoom());
  /** The place where the thread rests: its end, or the beginning of a card that does not fit above the end. */
  const rest = () => {
    lessRoom();
    const end = field!.scrollHeight - field!.clientHeight;
    const card = cardAt();
    const top = card === null ? end : Math.min(end, field!.scrollTop + card - ASK_ROOM);
    stays.current = card === null ? "end" : "ask";
    putAt.current = top;
    return top;
  };
  /** The place of the turn that runs, with the room that it needs. */
  const turnAt = () => {
    const { parts, from, end, top } = makeRoom();
    if (from >= 0 && end <= top) return top;
    const words = parts.slice(from + 1).findLast((each) => each.matches(".d-md"));
    if (!words) return end;
    const start = topIn(words) - TURN_ROOM;
    // A short question stays in sight above its answer.
    return Math.max(top, Math.min(end, from >= 0 && start - top < field!.clientHeight * 0.4 ? top : start));
  };
  const glide = (top: number) => {
    if (!field) return;
    const glides = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    // From far up it glides only the last part of the way.
    if (glides) field.scrollTop = Math.max(field.scrollTop, top - 1.5 * field.clientHeight);
    field.scrollTo({ top, behavior: glides ? "smooth" : "auto" });
  };
  const toTurn = () => {
    if (!field || !content.current) return;
    // What waits on the person comes before a message that they added.
    if (cardAt() !== null) {
      sent.current = false;
      field.scrollTop = rest();
      return;
    }
    if (sent.current) {
      sent.current = false;
      glidesUntil.current = Date.now() + GLIDE_MS;
      glide(turnAt());
      setTimeout(() => stays.current === "turn" && toTurn(), GLIDE_MS + 20);
      return;
    }
    const top = turnAt();
    if (Date.now() < glidesUntil.current) return;
    if (Math.abs(field.scrollTop - top) > 1) field.scrollTop = top;
    putAt.current = field.scrollTop;
  };
  const toSent = () => {
    stays.current = "turn";
    sent.current = true;
  };
  const toEnd = () => {
    stays.current = "end";
    if (field) glide(field.scrollHeight - field.clientHeight);
  };
  const toAsk = () => {
    if (!field) return;
    glidesUntil.current = Date.now() + GLIDE_MS;
    glide(rest());
  };

  const toWork = () => {
    const first = field && workBelow()[0];
    if (!field || !first) return;
    glidesUntil.current = 0;
    stays.current = null;
    glide(Math.min(field.scrollHeight - field.clientHeight, topIn(first) - field.clientHeight * 0.4));
  };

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
    // The keyboard of the phone goes away from an empty box, so that the person sees what they are asked.
    const at = document.activeElement;
    if (isNew && !hasKeyboard() && at instanceof HTMLTextAreaElement && at.value === "" && at.closest(".d-box")) at.blur();
    if (field && isNew && stays.current !== null) field.scrollTop = rest();
  }, [asks, field]);
  useLayoutEffect(() => {
    if (!field || !works || asks !== "" || (stays.current !== "end" && stays.current !== "ask")) return;
    stays.current = "turn";
    toTurn();
  }, [works, asks, field]);
  useEffect(() => {
    if (!field || !content.current) return;
    const look = (scrolled?: Event) => {
      // The thread got another height, which can move it too. The sizes tell that right after this.
      if (scrolled && field.clientHeight !== saw.current.height) return;
      const left = field.scrollHeight - field.scrollTop - field.clientHeight - (room.current?.offsetHeight ?? 0);
      const card = cardAt();
      // The turn and the card keep hold of the thread until the person moves it.
      if ((stays.current !== "turn" && stays.current !== "ask") || (Date.now() > glidesUntil.current && Math.abs(field.scrollTop - putAt.current) > 4)) stays.current = left < AT_END ? "end" : card !== null && Math.abs(card - ASK_ROOM) < 4 ? "ask" : null;
      saw.current = { height: field.clientHeight, end: left <= 1 };
      setBelow(card !== null && card > field.clientHeight - ASK_SEEN ? "ask" : left > MORE_BELOW && card === null ? "newest" : null);
      setUnseen(workBelow().map((each) => each.dataset.artifact).join(" "));
      if (field.scrollTop < NEAR_TOP) ask.current();
    };
    const sizes = new ResizeObserver(() => {
      // The message box took a part of the screen, such as for a long message. The end that was in sight stays there.
      if (stays.current === "turn" && saw.current.end && field.clientHeight < saw.current.height && Date.now() > glidesUntil.current) stays.current = "end";
      if (stays.current !== "turn") lessRoom();
      // While the person writes on a card, their words stay in sight (page.ts), and nothing moves under them.
      if (stays.current && !document.activeElement?.closest(".d-ask")) {
        if (stays.current === "turn") toTurn();
        else field.scrollTop = stays.current === "ask" ? rest() : field.scrollHeight;
      }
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
  return { scroller, content, room, below, unseen, toEnd, toAsk, toWork, toSent };
}

/** What the agent does at this moment, and for how long it works. Its Cato is awake meanwhile. */
export function Works({ agentId, waitsFor, now, since }: { agentId: string; /** The computer, while it cannot be reached. */ waitsFor: string | null; now: OneLine | null; since?: number | undefined }) {
  const [at, setAt] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setAt(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  // The clock of the phone can stand a little behind the one of the computer.
  const took = since === undefined ? 0 : at - since;
  return (
    <div className="d-works">
      <AgentCato id={agentId} size={26} alive />
      <p>
        <span role="status" className="d-works-words">
          {waitsFor !== null ? `Waiting for ${waitsFor}` : (now?.words ?? "Thinking")}
        </span>
        {waitsFor === null && now?.exact && <code>{now.exact}</code>}
      </p>
      {took >= 1_000 && <small aria-hidden>{tookWords(took)}</small>}
    </div>
  );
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

/** Something that the agent changed in another service. */
function Made({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="d-made">
      <Icon name="file" />
      <span>
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
    </div>
  );
}

/** What a step came to, where it was not simply done. */
const stepState = (tool: ToolItem) => (tool.asked === "waits" ? "Waits for your answer" : tool.asked ? "Not run" : didNotWork(tool) ? "Failed" : null);

/**
 * The steps between two messages as one quiet line, which opens in its place. Each step opens a sheet with what went in
 * and what came out. A line of one step opens that sheet at once.
 */
function StepLine({ tools }: { tools: ToolItem[] }) {
  const [isOpen, setOpen] = useState(false);
  const [looks, setLooks] = useState<number | null>(null);
  const { agentId, session } = useContext(Here);
  const can = useDesk(useDeskOf(), (state) => state.can.includes("steps"));
  const tool = tools.find((each) => each.key === looks);
  const one = can && tools.length === 1;
  const [, start = "", last = ""] = /^([^]*?)(\S*)$/.exec(stepsWords(tools)) ?? [];
  return (
    <div className="d-steps">
      <button type="button" aria-expanded={one ? undefined : isOpen} aria-haspopup={one ? "dialog" : undefined} onClick={() => (one ? setLooks(tools[0]!.key) : setOpen(!isOpen))}>
        <span>
          {start}
          {/* The arrow stays beside the last word. */}
          <span className="d-steps-end">
            {last}
            <Icon name="next" size={18} />
          </span>
        </span>
      </button>
      {tool && <StepSheet agentId={agentId} session={session} tool={tool} onGone={() => setLooks(null)} />}
      {isOpen && (
        <ul>
          {tools.map((tool) => {
            const { icon, words, exact } = stepLine(tool);
            const state = stepState(tool);
            const inside = (
              <>
                <Icon name={icon} size={18} />
                <span>
                  <span className="d-step-words">
                    {/* The symbol says that a command ran, and the command says the rest. */}
                    {icon === "terminal" && exact !== null ? <span className="sr-only">{words}</span> : words}
                    {exact !== null && " "}
                    {exact !== null && <code>{exact}</code>}
                  </span>
                  {state && <small>{state}</small>}
                </span>
              </>
            );
            return (
              <li key={tool.key} data-bad={didNotWork(tool) || undefined}>
                {can ? (
                  <button type="button" aria-haspopup="dialog" onClick={() => setLooks(tool.key)}>
                    {inside}
                  </button>
                ) : (
                  <div>{inside}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** What the person answered to an approval, and what it was about in one line. It opens the step, which shows that whole. */
function Said({ item }: { item: Extract<Shown, { kind: "permission" }> }) {
  const [looks, setLooks] = useState(false);
  const { agentId, session } = useContext(Here);
  const about = useContext(Asked).get(item.id);
  const can = useDesk(useDeskOf(), (state) => state.can.includes("steps"));
  const option = item.options.find((each) => each.id === item.choice);
  const no = !option || option.kind.startsWith("reject");
  const { words, exact } = stepLine({ name: item.tool, toolKind: about?.kind ?? "execute" });
  const tool = can ? about?.tool : undefined;
  const inside = (
    <>
      <Icon name={no ? "no" : "ok"} size={20} />
      <span>
        <span>{option ? saidWords(option.kind) : "Nobody answered"}</span>
        {exact !== null ? <code>{exact}</code> : <small>{words}</small>}
      </span>
      {tool && <Icon name="next" size={18} />}
    </>
  );
  return (
    <div className="d-answer" data-no={no || undefined}>
      {tool ? (
        <button type="button" aria-haspopup="dialog" onClick={() => setLooks(true)}>
          {inside}
        </button>
      ) : (
        <div>{inside}</div>
      )}
      {looks && tool && <StepSheet agentId={agentId} session={session} tool={tool} onGone={() => setLooks(false)} />}
    </div>
  );
}

/** From when on the person's own message shows only its beginning. */
const LONG_LETTERS = 600;
const LONG_LINES = 12;

/** The person's own message. A command shows as one, in the letters of code. */
export function Mine({ text }: { text: string }) {
  const [whole, setWhole] = useState(false);
  const long = text.length > LONG_LETTERS || text.split("\n").length > LONG_LINES;
  return (
    <div className="d-mine" data-command={isCommandText(text) || undefined} data-long={long ? (whole ? "whole" : "start") : undefined}>
      <span className="sr-only">You: </span>
      <span>{text}</span>
      {long && (
        <button type="button" aria-expanded={whole} onClick={() => setWhole(!whole)}>
          {whole ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  );
}

/** A message on its way, with the pictures as they were in the box. */
export function Leaving({ text, files }: { text: string; files: BoxFile[] }) {
  return (
    <>
      {files.length > 0 && (
        <div className="d-sent-files">
          {files.map((file) =>
            file.small ? (
              <span key={file.key} className="d-thumb">
                <span>
                  <img src={file.small} alt={file.name} />
                </span>
              </span>
            ) : (
              <span key={file.key} className="d-sent-file">
                <Icon name="file" />
                <span>
                  <strong>{file.name}</strong>
                </span>
              </span>
            ),
          )}
        </div>
      )}
      {text !== "" && <Mine text={text} />}
    </>
  );
}

/** What the person wrote while the agent worked. The computer keeps it and sends it when the agent is free. */
function WaitingMessages({ agentId, session, messages, why, can }: { agentId: string; session: string; messages: PhoneWaiting[]; why: string; /** Whether the computer can be asked now. */ can: boolean }) {
  const desk = useDeskOf();
  const [asked, setAsked] = useState<string | null>(null);
  const takeBack = async (id: string) => {
    setAsked(id);
    await desk.takeBackWaiting(agentId, session, id);
    setAsked(null);
  };
  return (
    <section className="d-waiting" aria-label="Messages waiting to be sent">
      {messages.map((message) => (
        <div key={message.id}>
          {message.files.length > 0 && (
            <div className="d-sent-files">
              {message.files.map((file, index) => (
                <span key={index} className="d-sent-file">
                  <Icon name="file" />
                  <span>
                    <strong>{file.name}</strong>
                  </span>
                </span>
              ))}
            </div>
          )}
          {message.text !== "" && <Mine text={message.text} />}
          <p>
            <span>{message.sending ? "Sending…" : (message.problem ?? why)}</span>
            {!message.sending && (
              <Button kind="quiet" disabled={!can || asked !== null} onClick={() => void takeBack(message.id)}>
                Take back
              </Button>
            )}
          </p>
        </div>
      ))}
    </section>
  );
}

/**
 * The end of a turn: its reply to copy, how long it took and when it ended. Above it stands what the turn changed in all,
 * when that was more than one step, which has its own line.
 */
function End({ end }: { end: TurnEnd }) {
  const [opened, setOpened] = useState(false);
  const { agentId, session } = useContext(Here);
  const can = useDesk(useDeskOf(), (state) => state.can.includes("steps"));
  const names = changedNames(end.changes.map((each) => each.name));
  return (
    <div className="d-end">
      {can && end.changes.length > 1 && (
        <button type="button" className="d-made" aria-haspopup="dialog" onClick={() => setOpened(true)}>
          <Icon name="changes" />
          <span>
            <strong>{names.length > 1 ? `Changed ${names.length} files` : "Changed 1 file"}</strong>
            <small>{names.join(", ")}</small>
          </span>
          <Icon name="next" size={18} />
        </button>
      )}
      {opened && <ChangesSheet agentId={agentId} session={session} steps={end.changes} onGone={() => setOpened(false)} />}
      <p>
        {end.reply !== "" && <Copy text={end.reply} label="Copy the reply" />}
        <span>{[end.took !== null && end.took >= 1000 ? `Worked ${tookWords(end.took)}` : "", clockWords(end.at, Date.now())].filter(Boolean).join(" · ")}</span>
      </p>
    </div>
  );
}

const same = (before: Shown | TurnEnd, after: Shown | TurnEnd): boolean =>
  before.kind === "end" || after.kind === "end" ? before.kind === "end" && after.kind === "end" && before.key === after.key && before.reply === after.reply && before.changes.length === after.changes.length : before.kind === "steps" ? after.kind === "steps" && before.tools.length === after.tools.length && before.tools.every((tool, at) => sameItem(tool, after.tools[at]!)) : after.kind !== "steps" && sameItem(before, after);

const Item = memo(
  function Item({ item }: { item: Shown | TurnEnd }) {
    const { agentId, session } = useContext(Here);
    switch (item.kind) {
      case "user":
        if (item.fromCatervas || item.automatic) return <Line>{sentLine(item.fromCatervas)}</Line>;
        return (
          <>
            {item.files && (
              <div className="d-sent-files">
                {item.files.map((file, index) => (
                  <SentFile key={index} agentId={agentId} session={session} seq={item.key} index={index} file={file} />
                ))}
              </div>
            )}
            {item.text !== "" && <Mine text={item.text} />}
          </>
        );
      case "assistant":
        return <Text text={item.text} />;
      case "end":
        return <End end={item} />;
      case "steps":
        return <StepLine tools={item.tools} />;
      case "permission":
        return <Said item={item} />;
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
        return item.warn ? <Line icon="alert">{item.text}</Line> : <Line>{item.text}</Line>;
      case "file":
        return <GivenFile groupId={item.groupId} fileId={item.fileId} name={item.name} bytes={item.bytes} note={item.note} />;
      case "item":
        return <ArtifactCard item={item} />;
      case "outside":
        return <Made title={item.link.title || item.link.url} detail="Changed outside Catervas" />;
      default:
        return null;
    }
  },
  (before, after) => same(before.item, after.item),
);
