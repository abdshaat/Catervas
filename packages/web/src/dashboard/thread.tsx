import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isCommandText } from "@catervas/core";
import { buildTranscript, sameItem, type ChatItem } from "../chatLogic";
import type { SymbolName } from "../phoneSymbols";
import { answeredWords, saidWords, stepsWords, stepWords, withSteps, type Shown } from "../phoneWords";
import { Approval, AskCard, Questions } from "./asked";
import { useAway, useDeskOf, useShared } from "./context";
import { chatKey, useDesk } from "./desk";
import { Away, AwayNote, Bar, Connection, giveBack, MessageBox, Problem, useDraft } from "./frame";
import { useMenu, type MenuItem } from "./menu";
import { AgentCato, Calm, Done, Dot, Icon, IconButton, Spinner } from "./parts";
import { open, push } from "./route";
import { Text } from "./text";

/** From how near to an end of the thread it counts as that end. */
const AT_END = 80;
const NEAR_TOP = 600;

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
  const shown = useMemo(() => withSteps(items.filter(visible)), [items]);
  const works = busy || sent !== null;
  const permissions = agent?.pendingPermissions.filter((each) => each.sessionId === session) ?? [];
  const questions = agent?.chatQuestions.filter((each) => each.sessionId === session) ?? [];
  const asks = permissions.length + questions.length;
  /** The plan that an approval is about, from the thread itself. */
  const planOf = (id: string) => items.flatMap((item) => (item.kind === "permission" && item.id === id ? [item.detail ?? null] : []))[0] ?? null;

  const { scroller, content, readsEarlier, toEnd } = useReading(key, chat?.events[0]?.seq, () => desk.earlier(agentId, session));

  const send = async () => {
    const words = text.trim();
    if (sending || words === "") return;
    if (busy && !agent?.canSteer) return desk.tell(`${agent?.name ?? "The agent"} still works. Send this when it finishes, or stop it first.`);
    setSending(true);
    setText("");
    toEnd(true);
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
            <span>{[agent.name, ...(thread?.state.settled ? ["settled"] : [])].join(", ")}</span>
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
        {readsEarlier && (
          <button type="button" className="d-newest" aria-label="Go to the newest message" onClick={() => toEnd(true)}>
            <Icon name="down" />
          </button>
        )}
      </div>
      {agent.retired === null && (
        <MessageBox label="Message" placeholder={`Reply to ${agent.name}…`} text={text} onText={setText} onSend={() => void send()} sending={sending} disabled={!online} onStop={busy ? () => void desk.stopReply(agentId, session) : undefined} />
      )}
    </>
  );
}

/**
 * Where the person reads. At the end, the thread stays at its newest while a reply grows, a card opens or the keyboard
 * comes. Further up, what is read stays in its place, also when earlier turns come in above it.
 */
function useReading(key: string, first: number | undefined, earlier: () => void) {
  // In the state, because the thread is drawn only after its agent is known.
  const [field, scroller] = useState<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [readsEarlier, setReadsEarlier] = useState(false);
  const ask = useRef(earlier);
  ask.current = earlier;
  const before = useRef({ first, height: 0 });

  const toEnd = (smooth = false) => {
    atEnd.current = true;
    if (!field) return;
    const glides = smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    // From far up it glides only the last part of the way.
    if (glides) field.scrollTop = Math.max(field.scrollTop, field.scrollHeight - 2.5 * field.clientHeight);
    field.scrollTo({ top: field.scrollHeight, behavior: glides ? "smooth" : "auto" });
  };
  useLayoutEffect(() => {
    if (!field) return;
    const grew = field.scrollHeight - before.current.height;
    if (first !== undefined && before.current.first !== undefined && first < before.current.first && !atEnd.current) field.scrollTop += grew;
    before.current = { first, height: field.scrollHeight };
  });
  useEffect(() => {
    if (!field || !content.current) return;
    atEnd.current = true;
    field.scrollTop = field.scrollHeight;
    const look = () => {
      const left = field.scrollHeight - field.scrollTop - field.clientHeight;
      atEnd.current = left < AT_END;
      setReadsEarlier(left > 400);
      if (field.scrollTop < NEAR_TOP) ask.current();
    };
    const sizes = new ResizeObserver(() => {
      if (atEnd.current) field.scrollTop = field.scrollHeight;
      before.current.height = field.scrollHeight;
      // Turns that do not fill the screen leave nothing to scroll, so the ones before them are read by themselves.
      if (field.scrollTop < NEAR_TOP) ask.current();
    });
    sizes.observe(content.current);
    sizes.observe(field);
    field.addEventListener("scroll", look, { passive: true });
    return () => {
      sizes.disconnect();
      field.removeEventListener("scroll", look);
    };
  }, [key, field]);
  return { scroller, content, readsEarlier, toEnd };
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
  const failed = tools.filter((tool) => tool.status === "failed").length;
  return (
    <div className="d-steps">
      <button type="button" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
        <Icon name="list" size={18} />
        <span>{`${stepsWords(tools)}${failed > 0 ? `, ${failed} did not work` : ""}`}</span>
        <Icon name="down" size={18} />
      </button>
      {isOpen && (
        <ul>
          {tools.map((tool) => {
            // What ran is told exactly, because "Ran a command" alone says too little to the person who opens it.
            const exact = tool.toolKind === "execute" || tool.toolKind === "read" || tool.toolKind === "edit";
            return (
              <li key={tool.key} data-exact={exact || undefined} data-bad={tool.status === "failed" || undefined}>
                {`${exact ? tool.name : stepWords(tool)}${tool.status === "failed" ? " (did not work)" : ""}`}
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
