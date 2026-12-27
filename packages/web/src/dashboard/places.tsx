import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PhoneAgent, PhoneJob, PhonePage, PhoneSheet } from "@catervas/remote";
import { artifactTree, byDay, greeting, settledAt, threadsOfAgent } from "../phonePlaces";
import { ago, agentState, cameTo, jobRunState, needsYou, threadsOf, threadState, waitingOf, whenWords, type PhoneThread, type Tone } from "../phoneWords";
import { setThemeChoice, useThemeChoice, type ThemeChoice } from "../theme";
import { LogoMark } from "../ui";
import { Approval, AskCard, Questions } from "./asked";
import { useAgentsOf, useAway, useDeskOf, useShared, useSpaces } from "./context";
import { useDesk } from "./desk";
import { Away, Bar, Connection, MessageBox, PlaceOf, Problem, useDraft } from "./frame";
import { useMenu } from "./menu";
import { AgentCato, Button, Calm, Count, Done, Dot, Heading, Icon, IconButton, keepsKeyboard, Row, Spinner, StateMark, Switch, Tile } from "./parts";
import { open, push } from "./route";
import { momentWords } from "./say";
import { Mine } from "./thread";
import { pageText, Text } from "./text";

/**
 * A new thread from its first message. The words stand on the page while the thread is made. When something on the way
 * does not work, they come back to the box, and the next try uses the thread that is there, so that none stays empty.
 */
function useNewThread(agent: PhoneAgent | null, place: string) {
  const desk = useDeskOf();
  const [text, setText] = useDraft(place);
  const [sent, setSent] = useState<string | null>(null);
  const made = useRef<{ agent: string; session: string } | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const send = async () => {
    const words = text.trim();
    if (sent !== null || !agent || words === "") return;
    setSent(words);
    setText("");
    if (made.current?.agent !== agent.id) {
      const session = await desk.newThread(agent.id);
      made.current = session ? { agent: agent.id, session } : null;
    }
    const session = made.current?.session;
    if (session && (await desk.send(agent.id, session, words))) {
      made.current = null;
      // A person who went to another place meanwhile stays there.
      if (here.current) open({ at: "thread", agent: agent.id, session });
      return;
    }
    // What the person wrote meanwhile is newer than what comes back.
    if (!desk.drafts.get(place)) desk.drafts.set(place, words);
    if (here.current) {
      setText(desk.drafts.get(place) ?? words);
      setSent(null);
    }
  };
  return { text, setText, sent, send: () => void send() };
}

/** The first screen: a new thread in the workspace on the screen (mobile/app/index.tsx). */
export function NewThread() {
  const { desk, computer } = useShared();
  const away = useAway();
  const online = useDesk(desk, (state) => state.link === "online");
  const loaded = useDesk(desk, (state) => state.loaded);
  const { space, waiting } = useSpaces();
  const { chosen } = useAgentsOf(space);
  const { text, setText, sent, send } = useNewThread(chosen, "new");
  const count = waiting[space?.id ?? ""] ?? 0;
  return (
    <>
      <Bar bare below={away ? undefined : <Connection />} />
      <Problem />
      {sent !== null ? (
        <div className="d-leaving">
          <Mine text={sent} />
          <p role="status" className="d-works">
            <Dot tone="working" />
            {!online ? `Waiting for ${computer}` : chosen && agentState(chosen).tone === "ready" ? `${chosen.name} reads this` : `${chosen?.name ?? "The agent"} starts`}
          </p>
        </div>
      ) : (
        <div className="d-scroll d-first">
          {away ? (
            <Away />
          ) : (
            <div key={space?.id ?? "none"} className="d-hello">
              <LogoMark size={52} />
              <h1>{greeting(space?.name ?? null)}</h1>
              {count > 0 && (
                <button type="button" className="d-waits" onClick={() => open({ at: "waiting" })}>
                  <Dot tone="waiting" />
                  {count === 1 ? "1 thing waits on you" : `${count} things wait on you`}
                  <Icon name="next" size={16} />
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {chosen ? (
        <MessageBox tall label="Message for a new thread" placeholder={`Ask ${chosen.name}…`} text={text} onText={setText} onSend={send} sending={sent !== null} disabled={!online} below={<AgentChoice />} />
      ) : (
        loaded && <p className="d-no-agent">{space ? `${space.name} has no agent yet. Make one in Catervas on ${computer}.` : `${computer} has no workspace yet. Make one in Catervas there.`}</p>
      )}
    </>
  );
}

/** Under the message box: the agent it writes to, from the agents of this workspace only. */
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
        <AgentCato id={chosen.id} size={24} />
        <span>{chosen.name}</span>
        {!only && <Icon name="down" size={17} />}
      </button>
      {menu}
    </div>
  );
}

/** A thread in a list. It opens the thread, whose Back leads to the list again. */
function ThreadRow({ thread, agent, detail, quiet }: { thread: PhoneThread; /** Whether the row names the agent, where the list holds more than one. */ agent?: boolean; detail?: ReactNode; /** Leaves out the state, where the heading says it. */ quiet?: boolean }) {
  const state = threadState(thread.state);
  return (
    <Row
      title={thread.title?.trim() || "New thread"}
      before={agent && <AgentCato id={thread.agentId} />}
      detail={detail ?? (quiet || (state.tone === "quiet" && !thread.state.settled) ? undefined : <StateMark {...state} dot={!thread.state.settled} />)}
      after={ago(thread.lastActiveAt, Date.now())}
      onPress={() => push({ at: "thread", agent: thread.agentId, session: thread.sessionId })}
    />
  );
}

/** All threads of one agent, newest first, and a box whose first message starts a new one. */
export function AgentPage({ agent: id }: { agent: string }) {
  const { desk, computer } = useShared();
  const agent = useDesk(desk, (state) => state.agents.find((each) => each.id === id));
  const list = useDesk(desk, (state) => state.threads[agent?.groupId ?? ""]);
  const loaded = useDesk(desk, (state) => state.loaded);
  const online = useDesk(desk, (state) => state.link === "online");
  const older = useDesk(desk, (state) => state.older);
  const away = useAway();
  const { menu, opened, openMenu } = useMenu();
  const { text, setText, sent, send } = useNewThread(agent ?? null, `agent ${id}`);
  const days = useMemo(() => byDay(threadsOfAgent(list ?? [], id), Date.now(), (each) => each.lastActiveAt), [list, id]);
  if (!agent) return <PlaceOf title="Agent">{away ? <Away /> : loaded ? <Calm title="This agent is not here" words={`It was deleted, or it left ${computer}.`} /> : <Spinner />}</PlaceOf>;
  const runs = agent.state === "running" || agent.state === "starting";
  const trouble = agent.retired ?? agent.error;
  return (
    <>
      <Bar title={agent.name} below={online ? agentState(agent).words : <Connection />}>
        {agent.retired === null && online && !older && (
          <IconButton icon="dots" label={`More for ${agent.name}`} aria-haspopup="menu" aria-expanded={opened} onClick={(event) => openMenu(event.currentTarget, agent.name, [{ key: "run", title: runs ? "Stop this agent" : "Start this agent", onPress: () => void desk.run(agent.id, runs ? "stop" : "start") }], { width: 240, end: true })} />
        )}
        {menu}
      </Bar>
      <div className="d-scroll">
        <div className="d-column">
          <Problem />
          {away && <Away />}
          {trouble && (
            <p className="d-trouble">
              <Icon name="alert" size={20} />
              {trouble}
            </p>
          )}
          {sent !== null && (
            <div className="d-sent">
              <Mine text={sent} />
              <p role="status" className="d-works">
                <Dot tone="working" />
                {online ? "Starts a new thread" : `Waiting for ${computer}`}
              </p>
            </div>
          )}
          {!list && !away && <Spinner />}
          {list && days.length === 0 && !away && sent === null && (
            <div className="d-nothing">
              <AgentCato id={agent.id} size={52} />
              <p>No threads yet. Write the first message below.</p>
            </div>
          )}
          {days.map((day) => (
            <section key={day.label}>
              <Heading>{day.label}</Heading>
              {day.threads.map((thread) => (
                <ThreadRow key={thread.sessionId} thread={thread} />
              ))}
            </section>
          ))}
        </div>
      </div>
      {agent.retired === null && <MessageBox label="Message for a new thread" placeholder={`Ask ${agent.name}…`} text={text} onText={setText} onSend={send} sending={sent !== null} disabled={!online} />}
    </>
  );
}

/** The most threads of the last group that show. All of them are with their agent. */
const IDLE_SHOWN = 5;
const NONE: PhoneThread[] = [];

/** What waits on the person in this workspace, with its answers, then the work that goes on. Other workspaces are named below. */
export function WaitingOnYou() {
  const desk = useDeskOf();
  const loaded = useDesk(desk, (state) => state.loaded);
  const everybody = useDesk(desk, (state) => state.agents);
  const { space, spaces, waiting: counts } = useSpaces();
  const all = useDesk(desk, (state) => state.threads[space?.id ?? ""]) ?? NONE;
  const away = useAway();
  // What the person answered shows where the question was, until they leave this place.
  const [said, setSaid] = useState<{ key: string; thread: string; words: string; no: boolean }[]>([]);

  const agents = everybody.filter((agent) => agent.groupId === space?.id);
  const elsewhere = spaces.filter((each) => each.id !== space?.id && (counts[each.id] ?? 0) > 0);
  const waiting = waitingOf(agents).filter((each) => !said.some(({ key }) => key === each.key));
  // The list of threads follows an answer about a second later, so a thread that was answered is not named meanwhile.
  const others = needsYou(all, waitingOf(agents)).filter((thread) => !said.some((each) => each.thread === thread.sessionId));
  const rows = (list: PhoneThread[]) => list.map((thread) => <ThreadRow key={`${thread.agentId}/${thread.sessionId}`} thread={thread} agent quiet detail={thread.state.settled || thread.state.reason !== "needs-you" || !thread.state.detail ? thread.agentName : thread.state.detail} />);
  const group = (words: string, tone: Tone, list: PhoneThread[]) =>
    list.length > 0 && (
      <section>
        <Heading mark={<Dot tone={tone} />}>{words}</Heading>
        {rows(list)}
      </section>
    );

  if (away)
    return (
      <PlaceOf title="Waiting on you" below={space?.name}>
        <Away />
      </PlaceOf>
    );
  return (
    <PlaceOf title="Waiting on you" below={space?.name}>
      {!loaded && <Spinner />}
      {said.map((each) => (
        <Done key={each.key} no={each.no}>
          {each.words}
        </Done>
      ))}
      {waiting.map((each) => {
        const onSaid = (words: string, no: boolean) => setSaid((have) => [...have, { key: each.key, thread: each.sessionId ?? "", words, no }]);
        const { sessionId } = each;
        const openThread = () => sessionId && push({ at: "thread", agent: each.agent.id, session: sessionId });
        const title = all.find((thread) => thread.agentId === each.agent.id && thread.sessionId === sessionId)?.title?.trim() || "New thread";
        const detail = `${each.agent.name}, ${ago(each.askedAt, Date.now())}`;
        return (
          <AskCard
            key={each.key}
            label={title}
            head={
              <button type="button" className="d-ask-head" aria-label={`${title}, ${detail}. Open the thread`} onClick={openThread}>
                <AgentCato id={each.agent.id} />
                <span>
                  <strong>{title}</strong>
                  <small>{detail}</small>
                </span>
                <Icon name="next" size={18} />
              </button>
            }
          >
            {each.permission && <Approval agentId={each.agent.id} permission={each.permission} onOpen={openThread} onSaid={onSaid} />}
            {each.question && sessionId && <Questions agentId={each.agent.id} sessionId={sessionId} id={each.question.id} questions={each.question.questions} onSaid={onSaid} />}
          </AskCard>
        );
      })}
      {rows(others)}
      {loaded && waiting.length === 0 && others.length === 0 && <Calm title="Nothing waits on you" words="Your agents go on with their work." />}
      {elsewhere.length > 0 && (
        <section>
          <Heading>In other workspaces</Heading>
          {elsewhere.map((each) => (
            <Row key={each.id} title={each.name} before={<Tile name={each.name} colour={each.colour} size={30} />} after={<Count>{counts[each.id]!}</Count>} onPress={() => desk.chooseSpace(each.id)} />
          ))}
        </section>
      )}
      {group("Working", "working", threadsOf(all, "working"))}
      {group("Waiting for merge", "merge", threadsOf(all, "merge"))}
      {group("Idle", "quiet", threadsOf(all, "idle").slice(0, IDLE_SHOWN))}
    </PlaceOf>
  );
}

function Older() {
  const { computer } = useShared();
  return <Calm title="Update Catervas first" words={`This place needs a newer Catervas on ${computer}. Update it there, then come back.`} />;
}

/** The most settled threads that show. The older ones are on the page of their agent. */
const SETTLED_SHOWN = 100;

/** The finished threads of the workspace, by the day they were settled, each with what came of it. */
export function Settled() {
  const desk = useDeskOf();
  const away = useAway();
  const { space } = useSpaces();
  const older = useDesk(desk, (state) => state.older);
  const threads = useDesk(desk, (state) => state.threads[space?.id ?? ""]);
  const days = useMemo(() => byDay((threads ?? []).filter((thread) => thread.state.settled).sort((a, b) => settledAt(b) - settledAt(a)).slice(0, SETTLED_SHOWN), Date.now(), settledAt), [threads]);
  return (
    <PlaceOf title="Settled" below={space?.name}>
      {away ? <Away /> : older ? <Older /> : !threads && <Spinner />}
      {!older &&
        days.map((day) => (
          <section key={day.label}>
            <Heading>{day.label}</Heading>
            {day.threads.map((thread) => (
              <ThreadRow key={`${thread.agentId}/${thread.sessionId}`} thread={thread} agent detail={cameTo(thread.requests) ?? thread.agentName} />
            ))}
          </section>
        ))}
      {threads && !older && days.length === 0 && !away && <Calm title="No thread is settled yet" words="When an agent finishes every request of a thread, the thread shows here." />}
    </PlaceOf>
  );
}

/** From this many artifacts on, a field finds one by its name. */
const SEARCH_FROM = 9;

/** Everything that people and agents made in the workspace, each under the one it sits inside. */
export function Artifacts() {
  const desk = useDeskOf();
  const away = useAway();
  const online = useDesk(desk, (state) => state.link === "online");
  const older = useDesk(desk, (state) => state.older);
  const { space } = useSpaces();
  const group = space?.id ?? "";
  const artifacts = useDesk(desk, (state) => state.artifacts[group]);
  const [words, setWords] = useState("");
  useEffect(() => {
    if (group && online) void desk.readArtifacts(group);
  }, [desk, group, online]);
  const rows = useMemo(() => artifactTree(artifacts ?? [], words), [artifacts, words]);
  return (
    <PlaceOf title="Artifacts" below={space?.name}>
      {away ? <Away /> : older ? <Older /> : !artifacts && <Spinner />}
      {!away && artifacts && artifacts.length >= SEARCH_FROM && (
        <label className="d-search">
          <Icon name="search" size={19} />
          <input type="search" aria-label="Search the artifacts" placeholder="Search" autoComplete="off" autoCorrect="off" enterKeyHint="search" value={words} onChange={(event) => setWords(event.target.value)} />
        </label>
      )}
      {!away &&
        rows.map(({ artifact, depth }) => (
          <button key={artifact.id} type="button" className="d-artifact" style={{ paddingLeft: 20 + Math.min(depth, 4) * 22 }} onClick={() => push({ at: "artifact", id: artifact.id })}>
            <span className="d-artifact-mark">{artifact.emoji ?? <Icon name={artifact.kind === "sheet" ? "grid" : artifact.kind === "design_system" ? "palette" : "file"} size={21} />}</span>
            <span className="d-artifact-name">{artifact.name}</span>
            <small>{ago(artifact.updatedAt, Date.now())}</small>
          </button>
        ))}
      {!away && artifacts?.length === 0 && <Calm title="No artifacts yet" words="Ask an agent for a document, a plan or a sheet. It then shows here." />}
      {!away && artifacts && artifacts.length > 0 && rows.length === 0 && <p className="d-quiet">Nothing has this name.</p>}
    </PlaceOf>
  );
}

/** One artifact, to read. Agents and the computer change it. */
export function Artifact({ id }: { id: string }) {
  const { desk, computer } = useShared();
  const away = useAway();
  const { space } = useSpaces();
  const lists = useDesk(desk, (state) => state.artifacts);
  const group = Object.keys(lists).find((each) => lists[each]!.some((one) => one.id === id)) ?? space?.id;
  const known = lists[group ?? ""]?.find((each) => each.id === id);
  const online = useDesk(desk, (state) => state.link === "online");
  const older = useDesk(desk, (state) => state.older);
  const [page, setPage] = useState<PhonePage | null>(null);
  const [sheet, setSheet] = useState<PhoneSheet | null>(null);
  const [missing, setMissing] = useState(false);
  // The list says what kind it is and when it changed. A page that is opened by its address has no list yet.
  const listed = group ? lists[group] !== undefined : false;
  useEffect(() => {
    if (online && group && !listed) void desk.readArtifacts(group);
  }, [desk, online, group, listed]);
  const changed = known?.updatedAt;
  const design = known?.kind === "design_system";
  useEffect(() => {
    if (!online || !group || !listed || design) return;
    let here = true;
    void desk.artifact(group, id).then((got) => {
      if (!here || got === undefined) return;
      setMissing(got === null);
      if (got === null) return;
      if ("page" in got) setPage(got.page);
      else setSheet(got.sheet);
    });
    return () => void (here = false);
  }, [desk, id, group, listed, design, changed, online]);
  const text = useMemo(() => (page ? pageText(page.content) : ""), [page]);
  const name = page?.name ?? sheet?.name ?? known?.name ?? "";
  const shows = page !== null || sheet !== null;
  return (
    <>
      <Bar title={name || "Artifact"} below={online ? undefined : <Connection />} />
      <div className="d-scroll">
        <div className="d-column d-reading">
          <Problem />
          {away && !shows ? (
            <Away />
          ) : older ? (
            <Older />
          ) : design ? (
            <Calm drawing={<Icon name="palette" size={44} />} title={name} words={`A design system. Open it in Catervas on ${computer} to see its colours and screens.`} />
          ) : missing && !shows ? (
            <Calm title="This does not open here" words={`It is gone, or too large for this page. Look at it on ${computer}.`} />
          ) : (
            !shows && <Spinner />
          )}
          {page && (
            <article className="d-article">
              {page.emoji && <span className="d-emoji">{page.emoji}</span>}
              <h2>{page.name}</h2>
              {text.trim() === "" ? <p className="d-quiet">This page is empty.</p> : <Text text={text} />}
            </article>
          )}
          {sheet && <Grid sheet={sheet} />}
        </div>
      </div>
    </>
  );
}

function Grid({ sheet }: { sheet: PhoneSheet }) {
  if (sheet.columns.length === 0) return <p className="d-quiet">This sheet is empty.</p>;
  return (
    <>
      <div className="d-grid" data-sideways tabIndex={0}>
        <table>
          <thead>
            <tr>
              {sheet.columns.map((column) => (
                <th key={column.id} data-type={column.type}>
                  {column.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row) => (
              <tr key={row.id}>
                {sheet.columns.map((column) => {
                  const value = row.cells[column.id];
                  return (
                    <td key={column.id} data-type={column.type}>
                      {column.type === "checkbox" ? value === true && <span role="img" aria-label="Yes"><Icon name="tick" size={18} /></span> : <span>{value === null || value === undefined ? "" : String(value)}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="d-quiet">{sheet.rows.length < sheet.total ? `The first ${sheet.rows.length} of ${sheet.total} rows. The others are on your computer.` : `${sheet.total} ${sheet.total === 1 ? "row" : "rows"}`}</p>
    </>
  );
}

/** The jobs of the workspace: when each wakes up, how its last run ended, and its switch. */
export function Schedule() {
  const desk = useDeskOf();
  const away = useAway();
  const online = useDesk(desk, (state) => state.link === "online");
  const older = useDesk(desk, (state) => state.older);
  const { space } = useSpaces();
  const group = space?.id ?? "";
  const jobs = useDesk(desk, (state) => state.jobs[group]);
  useEffect(() => {
    if (group && online) void desk.readJobs(group);
  }, [desk, group, online]);
  // The next to wake up is first. Those that are switched off come last.
  const sorted = [...(jobs ?? [])].sort((a, b) => Number(b.on) - Number(a.on) || (a.nextWake ?? Infinity) - (b.nextWake ?? Infinity) || a.name.localeCompare(b.name));
  return (
    <PlaceOf title="Schedule" below={space?.name}>
      {away ? <Away /> : older ? <Older /> : !jobs && <Spinner />}
      {!away && sorted.map((job) => <Job key={job.id} job={job} group={group} />)}
      {!away && jobs?.length === 0 && <Calm title="No jobs yet" words="Tell an agent what must happen and when. The job then shows here." />}
    </PlaceOf>
  );
}

function Job({ job, group }: { job: PhoneJob; group: string }) {
  const { desk, computer } = useShared();
  const online = useDesk(desk, (state) => state.link === "online");
  const [busy, setBusy] = useState(false);
  const last = jobRunState(job.lastRun.result);
  return (
    <section className="d-job" aria-label={job.name}>
      <div>
        <h2>{job.name}</h2>
        <p>{job.scheduleWords.charAt(0).toUpperCase() + job.scheduleWords.slice(1)}</p>
      </div>
      <Switch label={`${job.name} is on`} on={job.on} disabled={!online || (!job.ready && !job.on)} onChange={(on) => desk.switchJob(group, job.id, on)} />
      <div className="d-job-last">
        {last ? <StateMark words={`${last.words}${job.lastRun.at ? `, ${ago(job.lastRun.at, Date.now())}` : ""}`} tone={last.tone} /> : <span>{job.on && job.nextWake ? `Next: ${whenWords(job.nextWake, Date.now())}` : job.ready ? "Not run yet" : `Complete it on ${computer}`}</span>}
      </div>
      {job.ready && job.lastRun.result !== "running" && (
        <Button
          kind="quiet"
          icon="play"
          busy={busy}
          disabled={!online}
          aria-label={`Run ${job.name} now`}
          onClick={() => {
            setBusy(true);
            void desk.runJob(group, job.id).finally(() => setBusy(false));
          }}
        >
          Run now
        </Button>
      )}
    </section>
  );
}

const THEMES: [ThemeChoice, string][] = [
  ["system", "Automatic"],
  ["light", "Light"],
  ["dark", "Dark"],
];

/** The main computer, the browsers that reach it, and the account. */
export function Devices() {
  const { desk, session, access, computer } = useShared();
  const link = useDesk(desk, (state) => state.link);
  const away = useAway();
  const theme = useThemeChoice();
  const [name, setName] = useState<string | null>(null);
  const [asks, ask] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      desk.tell(error instanceof Error ? error.message : "That did not work. Try again.");
    }
    setBusy(false);
  };
  const browsers = [...session.devices].sort((a, b) => Number(b.id === session.id) - Number(a.id === session.id) || b.seen - a.seen);
  return (
    <PlaceOf title="Devices and account">
      {away && <Away />}
      <Heading>Main computer</Heading>
      {name === null ? (
        <div className="d-device">
          <Icon name="laptop" />
          <div>
            <strong>{computer}</strong>
            <small>{link === "online" ? "Connected. Your agents run on it." : link === "connecting" ? "Connecting" : "Not connected"}</small>
          </div>
          <Button kind="quiet" onClick={() => setName(computer)}>
            Rename
          </Button>
        </div>
      ) : (
        <form
          className="d-rename"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await access.rename(name.trim());
              setName(null);
            });
          }}
        >
          <input aria-label="Name of the main computer" value={name} maxLength={80} autoFocus autoComplete="off" onChange={(event) => setName(event.target.value)} />
          <Button type="submit" kind="primary" busy={busy} disabled={!name.trim()}>
            Save
          </Button>
          <Button onClick={() => setName(null)}>Cancel</Button>
        </form>
      )}
      <Heading>Browsers</Heading>
      {browsers.map((each) => (
        <div key={each.id} className="d-device">
          <Icon name="browser" />
          <div>
            <strong>{each.name}</strong>
            <small>{each.id === session.id ? "This browser" : `Last here ${momentWords(each.seen, Date.now())}`}</small>
          </div>
          {each.id !== session.id &&
            (asks === each.id ? (
              <Button kind="danger" busy={busy} onClick={() => void run(async () => (await access.remove(each.id), ask(null)))}>
                Remove
              </Button>
            ) : (
              <Button kind="quiet" aria-label={`Remove ${each.name}`} onClick={() => ask(each.id)}>
                Remove…
              </Button>
            ))}
        </div>
      ))}
      <Heading>Appearance</Heading>
      <div className="d-themes" role="radiogroup" aria-label="Appearance">
        {THEMES.map(([value, words]) => (
          <label key={value}>
            <input type="radio" name="appearance" checked={theme === value} onChange={() => setThemeChoice(value)} />
            <span>{words}</span>
          </label>
        ))}
      </div>
      <Heading>Account</Heading>
      <p className="d-account">{session.email}</p>
      <a className="d-row" href="/passkey" target="_blank" rel="noopener noreferrer">
        <span className="d-row-words">
          <span className="d-row-title">Passkey</span>
          <span className="d-row-detail">A second check after the code from your email</span>
        </span>
        <span className="d-row-after">
          <Icon name="out" size={18} />
        </span>
        <span className="sr-only">Opens in a new tab</span>
      </a>
      <Row title="Sign out" onPress={() => void run(() => access.remove(session.id))} />
    </PlaceOf>
  );
}
