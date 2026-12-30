import { useEffect, useRef, useState, type ReactNode } from "react";
import { askedLine, type MessageHit, type ToolKind } from "@catervas/core";
import type { PhoneAgent } from "@catervas/remote";
import { greeting } from "../phonePlaces";
import { agentState, needsYou, threadsOf, waitingOf, type PhoneThread } from "../phoneWords";
import { Cato, LogoMark } from "../ui";
import { fits, giveBack, MessageBox, useDraft } from "./composer";
import { useAgentsOf, useAway, useDeskOf, useShared, useSpaces } from "./context";
import { chatKey, useDesk } from "./desk";
import { Away, Bar, Connection, PlaceOf, Problem } from "./frame";
import { useMenu } from "./menu";
import { AgentCato, Dot, Heading, Icon, keepsKeyboard, Row, Spinner } from "./parts";
import { open, push } from "./route";
import { Search, ThreadRow } from "./rows";
import type { BoxFile } from "./sending";
import { shortCommand } from "../phoneText";
import { Leaving, Works } from "./thread";

/**
 * A new thread from its first message. The words stand on the page while the thread is made. When something on the way
 * does not work, they come back to the box, and the next try uses the thread that is there, so that none stays empty.
 */
export function useNewThread(agent: PhoneAgent | null, place: string) {
  const desk = useDeskOf();
  const [text, setText] = useDraft(place);
  const [sent, setSent] = useState<{ text: string; files: BoxFile[] } | null>(null);
  const made = useRef<{ agent: string; session: string } | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const send = async (words: string, withFiles: boolean) => {
    if (sent !== null || !agent) return;
    // They go with these words, whatever the person changes in the box while the thread is made.
    const files = withFiles ? desk.files.take(place) : null;
    setSent({ text: words, files: files?.files ?? [] });
    setText("");
    if (made.current?.agent !== agent.id) {
      const session = await desk.newThread(agent.id);
      made.current = session ? { agent: agent.id, session } : null;
    }
    const session = made.current?.session;
    const ready = session !== undefined && (await desk.applyWanted(agent.id, session));
    if (session && ready && (await desk.send(agent.id, session, words, false, files))) {
      made.current = null;
      // A person who went to another place meanwhile stays there.
      if (here.current) open({ at: "thread", agent: agent.id, session });
      return;
    }
    // A message that was refused brought its files back already.
    if (!ready) files?.back();
    giveBack(desk, place, words);
    if (here.current) setSent(null);
  };
  return { text, setText, sent, send: (words: string, withFiles: boolean) => void send(words, withFiles) };
}

/** How many threads the first screen shows of what works now, and of the rest. */
const WORKS_SHOWN = 4;
const RECENT_SHOWN = 6;
const NONE: PhoneThread[] = [];

/** The first screen: what waits on the person and what goes on, and under it the message box for a new thread. */
export function NewThread() {
  const { desk, computer } = useShared();
  const away = useAway();
  const online = useDesk(desk, (state) => state.link === "online");
  const loaded = useDesk(desk, (state) => state.loaded);
  const { space } = useSpaces();
  const { chosen } = useAgentsOf(space);
  const { text, setText, sent, send } = useNewThread(chosen, "new");
  return (
    <>
      <Bar bare below={away ? undefined : <Connection />}>
        {space && !away && (
          <button type="button" className="d-icon-button" aria-label="Search" onClick={() => push({ at: "search" })}>
            <Icon name="search" />
          </button>
        )}
      </Bar>
      <Problem />
      {sent !== null ? (
        <div className="d-leaving">
          <Leaving {...sent} />
          {chosen && <Works agentId={chosen.id} waitsFor={online ? null : computer} now={{ icon: "list", words: agentState(chosen).tone === "ready" ? "Reading this" : "Starting", exact: null }} />}
        </div>
      ) : (
        <div className="d-scroll d-first">{away ? <Away /> : !loaded ? <Cato program="brand" size={64} /> : <Now key={space?.id ?? "none"} name={space?.name ?? null} id={space?.id ?? ""} />}</div>
      )}
      {chosen ? (
        <MessageBox place="new" agent={chosen} session={null} label="Message for a new thread" placeholder={fits(chosen.name) ? `Ask ${chosen.name}…` : "Write a message…"} text={text} onText={setText} onSend={send} sending={sent !== null} above={<AgentChoice />} />
      ) : (
        loaded && <p className="d-no-agent">{space ? `${space.name} has no agent yet. Make one in Catervas on ${computer}.` : `${computer} has no workspace yet. Make one in Catervas there.`}</p>
      )}
    </>
  );
}

/** The state of the workspace: what waits first, then what works, then the newest threads. */
function Now({ name, id }: { name: string | null; id: string }) {
  const desk = useDeskOf();
  const threads = useDesk(desk, (state) => state.threads[id]) ?? NONE;
  const everybody = useDesk(desk, (state) => state.agents);
  const waiting = waitingOf(everybody.filter((agent) => agent.groupId === id));
  const others = needsYou(threads, waiting);
  const titleOf = (agentId: string, session: string | null) => threads.find((each) => each.agentId === agentId && each.sessionId === session)?.title?.trim() || "New thread";
  const works = threadsOf(threads, "working").filter((thread) => !waiting.some((each) => each.sessionId === thread.sessionId));
  const recent = [...threadsOf(threads, "merge"), ...threadsOf(threads, "idle")].sort((a, b) => b.lastActiveAt - a.lastActiveAt).slice(0, RECENT_SHOWN);
  const quiet = waiting.length + others.length + works.length + recent.length === 0;
  const part = (words: string, rows: ReactNode[]) =>
    rows.length > 0 && (
      <section>
        <Heading>{words}</Heading>
        {rows}
      </section>
    );
  const row = (thread: PhoneThread, detail?: ReactNode) => <ThreadRow key={chatKey(thread.agentId, thread.sessionId)} thread={thread} agent quiet detail={detail} />;
  return (
    <div className="d-now" data-quiet={quiet || undefined}>
      <div className="d-hello">
        {quiet ? <LogoMark size={52} /> : <Cato program="brand" size={38} />}
        <h1>{greeting(name)}</h1>
      </div>
      {part("Waiting on you", [
        ...waiting.map((each) => (
          <Row
            key={each.key}
            title={titleOf(each.agent.id, each.sessionId)}
            detail={each.permission ? `Asks to ${shortCommand(askedLine({ tool: each.permission.tool, toolKind: each.permission.toolKind as ToolKind | undefined }))}` : (each.question?.questions[0]?.question ?? "Asks you something")}
            after={<Dot tone="waiting" />}
            onPress={() => (each.sessionId ? push({ at: "thread", agent: each.agent.id, session: each.sessionId }) : open({ at: "waiting" }))}
          />
        )),
        ...others.map((thread) => row(thread, thread.state.settled ? undefined : (thread.state.detail ?? thread.agentName))),
      ])}
      {part("Working", works.slice(0, WORKS_SHOWN).map((thread) => row(thread)))}
      {part("Recent", recent.map((thread) => row(thread)))}
    </div>
  );
}

/** At the top of the message box: the agent it writes to, from the agents of this workspace only. */
function AgentChoice() {
  const desk = useDeskOf();
  const { space } = useSpaces();
  const { members, chosen } = useAgentsOf(space);
  const { menu, opened, openMenu } = useMenu();
  if (!space || !chosen) return null;
  const only = members.length === 1;
  return (
    <div className="d-choice-of-agent">
      <button
        type="button"
        aria-label={only ? `Agent: ${chosen.name}` : `Agent: ${chosen.name}. Change it`}
        aria-haspopup={only ? undefined : "menu"}
        aria-expanded={only ? undefined : opened}
        disabled={only}
        {...keepsKeyboard}
        onClick={(event) =>
          openMenu(
            event.currentTarget,
            `Agents of ${space.name}`,
            members.map((agent) => ({ key: agent.id, title: agent.name, detail: agentState(agent).words, mark: <AgentCato id={agent.id} size={28} />, chosen: agent.id === chosen.id, onPress: () => desk.chooseAgent(space.id, agent.id) })),
          )
        }
      >
        <AgentCato id={chosen.id} size={22} />
        <span>{chosen.name}</span>
        {!only && <Icon name="down" size={16} />}
      </button>
      {menu}
    </div>
  );
}

/** How long the person rests before the messages are searched, and from how many letters on. */
const SEARCH_AFTER_MS = 350;
const SEARCH_FROM_LETTERS = 2;
const TITLES_SHOWN = 20;

/** Finds a thread of the workspace by its title and by what was said in it. */
export function Find() {
  const desk = useDeskOf();
  const away = useAway();
  const { space } = useSpaces();
  const id = space?.id ?? "";
  const threads = useDesk(desk, (state) => state.threads[id]) ?? NONE;
  const online = useDesk(desk, (state) => state.link === "online");
  const reads = useDesk(desk, (state) => state.can.includes("search"));
  const [words, setWords] = useDraft(`search ${id}`);
  const [found, setFound] = useState<{ words: string; hits: MessageHit[] | null } | null>(null);
  const wanted = words.trim();
  const long = wanted.length >= SEARCH_FROM_LETTERS;
  useEffect(() => {
    if (!long || !reads || !online || id === "") return;
    let here = true;
    const timer = setTimeout(
      () =>
        void desk.search(id, wanted).then(
          (hits) => here && setFound({ words: wanted, hits }),
          () => here && setFound({ words: wanted, hits: null }),
        ),
      SEARCH_AFTER_MS,
    );
    return () => {
      here = false;
      clearTimeout(timer);
    };
  }, [desk, id, wanted, long, reads, online]);
  const newest = [...threads].sort((a, b) => b.lastActiveAt - a.lastActiveAt);
  const titled = long ? newest.filter((thread) => `${thread.title ?? ""} ${thread.agentName}`.toLowerCase().includes(wanted.toLowerCase())).slice(0, TITLES_SHOWN) : [];
  const hits = long ? (found?.hits ?? []).filter((hit) => threads.some((each) => each.sessionId === hit.sessionId && each.agentId === hit.agentId)) : [];
  const searches = long && reads && online && found?.words !== wanted;
  return (
    <PlaceOf title="Search" below={space?.name}>
      {away && <Away />}
      {!away && <Search label="Search the threads" words={words} onWords={setWords} focus />}
      {!away && !long && newest.slice(0, RECENT_SHOWN).map((thread) => <ThreadRow key={chatKey(thread.agentId, thread.sessionId)} thread={thread} agent />)}
      {titled.length > 0 && (
        <section>
          <Heading>Threads</Heading>
          {titled.map((thread) => (
            <ThreadRow key={chatKey(thread.agentId, thread.sessionId)} thread={thread} agent />
          ))}
        </section>
      )}
      {hits.length > 0 && (
        <section aria-busy={searches || undefined}>
          <Heading>Messages</Heading>
          {hits.map((hit) => {
            const thread = threads.find((each) => each.sessionId === hit.sessionId)!;
            return <ThreadRow key={`${hit.sessionId}/${hit.key}`} thread={thread} agent detail={<Marked text={hit.line} words={wanted} />} />;
          })}
        </section>
      )}
      {searches && <Spinner />}
      {!away && long && !searches && titled.length + hits.length === 0 && <p className="d-quiet">{found?.hits === null ? "The messages could not be searched. Try again in a moment." : `No thread holds “${wanted}”.`}</p>}
    </PlaceOf>
  );
}

/** A line with the words that were looked for. */
function Marked({ text, words }: { text: string; words: string }) {
  const at = text.toLowerCase().indexOf(words.toLowerCase());
  if (at === -1) return <>{text}</>;
  // The words stay in sight in a line that is cut at its end.
  // It begins with a whole word.
  const from = at > 24 ? at - 18 + Math.max(0, text.slice(at - 18, at).search(/(?<=\s)\S/)) : 0;
  return (
    <>
      {from > 0 && "…"}
      {text.slice(from, at)}
      <mark>{text.slice(at, at + words.length)}</mark>
      {text.slice(at + words.length)}
    </>
  );
}
