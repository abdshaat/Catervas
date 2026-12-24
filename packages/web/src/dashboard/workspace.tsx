import { useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown, LogOut, Monitor, PanelLeft, Square, SquarePen, X } from "lucide-react";
import type { StoredEvent } from "@catervas/core";
import {
  RemoteError,
  type ComputerLink,
  type LinkState,
  type PhoneGroup,
  type PhoneAgent,
  type LiveMessage,
  type PhoneQuestion,
} from "@catervas/remote";
import { Logo, Cato } from "../ui";
import { setThemeChoice } from "../theme";
import type { Session, BrowserAccess } from "./browser";

type Thread = { agentId: string; sessionId: string; title: string | null; lastActiveAt: number };
type History = { events: StoredEvent[]; more: boolean };
type Place = { agentId: string; sessionId: string };
const merge = (before: StoredEvent[], after: StoredEvent[]) =>
  Array.from(new Map([...before, ...after].map((e) => [e.seq, e])).values()).sort((a, b) => a.seq - b.seq);
function paragraphs(events: StoredEvent[]) {
  const rows: { key: number; role: string; text: string }[] = [];
  for (const { seq, event } of events) {
    if (event.type !== "message.delta" || event.parent) continue;
    const last = rows.at(-1);
    if (last && last.role === event.role && event.role === "assistant") last.text += event.text;
    else rows.push({ key: seq, role: event.role, text: event.text });
  }
  return rows;
}
const label = (state: LinkState) =>
  ({
    connecting: "Connecting",
    online: "Online",
    "no-network": "Connection lost",
    "computer-away": "Offline",
    waiting: "Waiting",
    removed: "Access ended",
  })[state];

function Questions({
  questions,
  submit,
  disabled,
}: {
  questions: PhoneQuestion[];
  submit: (answers: { picked: string[]; own: string | null }[]) => void;
  disabled: boolean;
}) {
  return (
    <form
      className="desk-ask"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        submit(
          questions.map((_, i) => ({ picked: data.getAll("choice" + i).map(String), own: String(data.get("answer" + i) ?? "").trim() || null })),
        );
      }}
    >
      {questions.map((q, i) => (
        <fieldset key={i} disabled={disabled}>
          <legend>{q.question}</legend>
          {q.details && <p>{q.details}</p>}
          {(q.kind === "yes-no" ? ["Yes", "No"] : q.choices).map((choice) => (
            <label key={choice}>
              <input type={q.multiple ? "checkbox" : "radio"} name={"choice" + i} value={choice} /> {choice}
            </label>
          ))}
          {q.kind === "sign-in" ? (
            <p>Finish this sign-in on your main computer.</p>
          ) : (
            <input aria-label="Your answer" placeholder="Your answer" name={"answer" + i} />
          )}
        </fieldset>
      ))}
      {!questions.some((q) => q.kind === "sign-in") && (
        <button className="primary" disabled={disabled}>
          Send answer
        </button>
      )}
    </form>
  );
}

export function Workspace({ session, access, problem }: { session: Session; access: BrowserAccess; problem: string }) {
  const computer = session.main?.name || "Main computer";
  const [link, setLink] = useState<ComputerLink | null>(null);
  const [state, status] = useState<LinkState>("connecting");
  const [groups, setGroups] = useState<PhoneGroup[]>([]);
  const [agents, setAgents] = useState<PhoneAgent[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [place, select] = useState<Place | null>(null);
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, report] = useState("");
  const [draft, write] = useState("");
  const [sidebar, showSidebar] = useState(false);
  const [devices, settings] = useState(false);
  const [loading, load] = useState(true);
  const open = useRef(place);
  open.current = place;
  const drafts = useRef(new Map<string, string>());
  const messages = useRef<HTMLDivElement>(null);
  const online = state === "online" && !problem;
  const agent = agents.find((a) => a.id === place?.agentId);
  const group = groups.find((g) => g.id === agent?.groupId);
  const current = threads.find((t) => t.sessionId === place?.sessionId && t.agentId === place.agentId);
  const key = place?.agentId + "/" + place?.sessionId;
  const base = agent ? "/api/agents/" + agent.id : "";
  const path = base + "/sessions/" + place?.sessionId;
  const working = !!agent?.waitingForResult;
  const fail = (e: unknown) =>
    report(
      e instanceof RemoteError && e.status < 500
        ? e.message
        : "The main computer did not confirm this action. Check the thread before you try again.",
    );
  function choose(next: Place) {
    const id = next.agentId + "/" + next.sessionId;
    if (id !== key) {
      drafts.current.set(key, draft);
      write(drafts.current.get(id) ?? "");
      setEvents([]);
      setMore(false);
      report("");
      open.current = next;
      select(next);
    }
    settings(false);
    showSidebar(false);
  }
  useEffect(() => {
    let done = false;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    async function list() {
      if (!connection || done) return;
      try {
        const [spaces, all] = await Promise.all([
          connection.call<PhoneGroup[]>("GET", "/api/groups"),
          connection.call<PhoneAgent[]>("GET", "/api/agents"),
        ]);
        const available = all.filter((a) => !a.jobsOnly && spaces.some((g) => g.id === a.groupId));
        const rows: Thread[] = [];
        for (const space of spaces) {
          if (done) return;
          const r = await connection.call<{ threads: Thread[] }>("GET", "/api/groups/" + space.id + "/threads");
          rows.push(...r.threads.filter((t) => available.some((a) => a.id === t.agentId && a.groupId === space.id)));
        }
        rows.sort((a, b) => b.lastActiveAt - a.lastActiveAt);
        if (done) return;
        setGroups(spaces);
        setAgents(available);
        setThreads(rows);
        load(false);
        if (!open.current || !available.some((a) => a.id === open.current?.agentId)) {
          const next = rows[0] ?? (available[0] ? { agentId: available[0].id, sessionId: "" } : null);
          setEvents([]);
          write("");
          open.current = next;
          select(next);
        }
      } catch (e) {
        if (!done) fail(e);
      }
    }
    const live = (m: LiveMessage) => {
      if (done) return;
      if (m.type === "event" && open.current?.agentId === m.agentId && open.current?.sessionId === m.sessionId) {
        setEvents((prev) => merge(prev, [m as unknown as StoredEvent]));
      }
      if (m.type === "agent") {
        const a = m.agent as PhoneAgent;
        setAgents((prev) => prev.map((v) => (v.id === a.id ? a : v)));
      }
      if (["threads", "groups", "removed", "gap"].includes(m.type)) {
        clearTimeout(refresh);
        refresh = setTimeout(() => void list(), 400);
      }
    };
    const connection = access.open((s) => {
      if (done) return;
      status(s);
      if (s === "online") void list();
      if (s === "removed") {
        setGroups([]);
        setAgents([]);
        setEvents([]);
        setThreads([]);
        write("");
        select(null);
      }
    }, live);
    setLink(connection);
    connection?.start();
    const wake = () => connection?.wake();
    window.addEventListener("online", wake);
    return () => {
      done = true;
      clearTimeout(refresh);
      connection?.stop();
      window.removeEventListener("online", wake);
    };
  }, [session.id, session.main?.key]);
  useEffect(() => {
    if (!place || !link || !online) return;
    let stopped = false;
    link.follow(place.agentId);
    if (place.sessionId)
      void link
        .call<History>("GET", path + "/history")
        .then((r) => {
          if (!stopped) {
            setEvents((prev) => merge(prev, r.events));
            setMore(r.more);
          }
        })
        .catch((e) => {
          if (!stopped) fail(e);
        });
    return () => {
      stopped = true;
      link.leave(place.agentId);
    };
  }, [key, online, link]);
  const atEnd = useRef(true);
  useEffect(() => {
    atEnd.current = true;
  }, [key]);
  useEffect(() => {
    const view = messages.current;
    if (view && atEnd.current) view.scrollTop = view.scrollHeight;
  }, [events, working]);
  const lock = useRef(false);
  async function run(action: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    report("");
    try {
      await action();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const post = (url: string, body?: unknown) => link!.call("POST", url, body, crypto.randomUUID());
  async function send() {
    if (!agent || !draft.trim() || !online || !link) return;
    await run(async () => {
      if (agent.state !== "running") await post(base + "/start");
      let target = place!.sessionId;
      if (!target) {
        target = ((await post(base + "/sessions")) as { id: string }).id;
        const next = { agentId: agent.id, sessionId: target };
        open.current = next;
        select(next);
      }
      const verb = working && agent.canSteer ? "steer" : "prompt";
      await post(base + "/sessions/" + target + "/" + verb, { text: draft.trim() });
      write("");
      drafts.current.delete(key);
      atEnd.current = true;
    });
  }
  const rows = paragraphs(events);
  const locked = busy || !online;
  return (
    <div className="desk" data-sidebar={sidebar}>
      <aside className="desk-side" aria-label="Workspaces">
        <div className="desk-row">
          <Logo size={20} />
          <button className="compact" aria-label="Close sidebar" onClick={() => showSidebar(false)}>
            <X size={18} />
          </button>
        </div>
        <button disabled={!agent || busy} onClick={() => agent && choose({ agentId: agent.id, sessionId: "" })}>
          <SquarePen size={17} />
          New chat
        </button>
        <nav>
          {groups.map((g) => (
            <section key={g.id}>
              <h2>{g.name}</h2>
              {agents
                .filter((a) => a.groupId === g.id)
                .map((a) => (
                  <div key={a.id}>
                    <button
                      disabled={busy}
                      aria-current={agent?.id === a.id && !devices}
                      onClick={() => choose(threads.find((t) => t.agentId === a.id) ?? { agentId: a.id, sessionId: "" })}
                    >
                      <Cato program="brand" size={22} />
                      <span>{a.name}</span>
                      {a.waitingForResult && <i aria-label="Working" />}
                    </button>
                    {agent?.id === a.id &&
                      threads
                        .filter((t) => t.agentId === a.id)
                        .map((t) => (
                          <button
                            disabled={busy}
                            className="thread"
                            key={t.sessionId}
                            aria-current={t.sessionId === current?.sessionId && !devices}
                            onClick={() => choose(t)}
                          >
                            <span>{t.title || "New thread"}</span>
                          </button>
                        ))}
                  </div>
                ))}
            </section>
          ))}
        </nav>
        <button
          onClick={() => {
            settings(true);
            showSidebar(false);
          }}
        >
          <Monitor size={17} />
          Devices
        </button>
        <button onClick={() => void run(() => access.remove(session.id))}>
          <LogOut size={17} />
          <span>Sign out</span>
        </button>
        <small>{session.email}</small>
      </aside>
      <main>
        <header className="desk-row">
          <button className="compact" aria-label="Show sidebar" onClick={() => showSidebar(true)}>
            <PanelLeft size={19} />
          </button>
          <strong>{devices ? "Devices" : current?.title || agent?.name || "Catervas"}</strong>
          <button onClick={() => settings(!devices)} aria-label="Device status">
            <Monitor size={16} />
            <span>{computer}</span>
            <small role="status">{label(state)}</small>
            <ChevronDown size={14} />
          </button>
        </header>
        {!online && (
          <div className="desk-note" role="status">
            {problem ||
              (state === "removed"
                ? "This session ended. Sign in again."
                : state === "connecting"
                  ? "Connecting to " + computer + "…"
                  : !navigator.onLine
                    ? "This device is offline."
                    : "We cannot reach " + computer + ". Check that it is awake and Catervas is open.")}{" "}
            {state === "removed" ? <a href="/dashboard">Sign in</a> : <button onClick={() => link?.wake()}>Try again</button>}
          </div>
        )}
        {error && (
          <div className="desk-note" role="alert">
            {error}
          </div>
        )}
        {devices ? (
          <section className="desk-page">
            <h1>Devices</h1>
            <h2>Main computer</h2>
            <p>
              {computer} · {label(state)}
            </p>
            <p>Your agents run here. Keep this computer awake for access from other devices.</p>
            <h2>Browsers</h2>
            {session.devices.map((d) => (
              <div className="desk-row" key={d.id}>
                <span>
                  {d.name} {d.id === session.id ? "· This device" : ""}
                </span>
                <small>{new Date(d.seen).toLocaleString()}</small>
                <button disabled={busy} onClick={() => void run(() => access.remove(d.id))}>
                  {d.id === session.id ? "Sign out" : "Remove access"}
                </button>
              </div>
            ))}
            <h2>Appearance</h2>
            <button onClick={() => setThemeChoice(document.documentElement.dataset.theme === "dark" ? "light" : "dark")}>Switch theme</button>
            <button onClick={() => settings(false)}>Back to chat</button>
          </section>
        ) : (
          <>
            <div
              className="desk-log"
              ref={messages}
              onScroll={(e) => {
                const n = e.currentTarget;
                atEnd.current = n.scrollHeight - n.scrollTop - n.clientHeight < 100;
              }}
            >
              <div>
                {more && (
                  <button
                    disabled={locked}
                    onClick={() =>
                      void run(async () => {
                        const older = await link!.call<History>("GET", path + "/history?before=" + events[0]?.seq);
                        setEvents((prev) => merge(prev, older.events));
                        setMore(older.more);
                      })
                    }
                  >
                    Earlier messages
                  </button>
                )}
                {!rows.length && (
                  <section className="desk-empty">
                    <Cato program="brand" size={54} />
                    <h1>
                      {!online ? computer : loading ? "Opening your workspace…" : agent ? "What should " + agent.name + " do?" : "No agents yet"}
                    </h1>
                    <p>{agent ? group?.name : online && !loading ? "Create your first project on " + computer + "." : ""}</p>
                  </section>
                )}
                {rows.map((row) => (
                  <article key={row.key} className={row.role}>
                    {row.role === "assistant" && (
                      <div>
                        <Cato program="brand" size={22} />
                        {agent?.name}
                      </div>
                    )}
                    {row.text}
                  </article>
                ))}
                {working && (
                  <p role="status">
                    {agent?.name} is at work on {computer}.
                  </p>
                )}
                {agent?.pendingPermissions
                  .filter((p) => p.sessionId === place?.sessionId)
                  .map((p) => {
                    const detail = events.find((e) => e.event.type === "permission.request" && e.event.id === p.id)?.event;
                    return (
                      <section className="desk-ask" key={p.id}>
                        <strong>
                          {p.tool} on {computer}
                        </strong>
                        {detail?.type === "permission.request" && <pre>{JSON.stringify(detail.input, null, 2)}</pre>}
                        {p.options.map((o) => (
                          <button
                            disabled={locked || (!detail && o.kind.startsWith("allow"))}
                            key={o.id}
                            onClick={() => void run(() => post(base + "/permissions/" + p.id, { optionId: o.id }))}
                          >
                            {o.label}
                          </button>
                        ))}
                      </section>
                    );
                  })}
                {agent?.chatQuestions
                  .filter((q) => q.sessionId === place?.sessionId)
                  .map((q) => (
                    <Questions
                      key={q.id}
                      questions={q.questions}
                      disabled={locked}
                      submit={(answers) => void run(() => post(path + "/questions/" + q.id, { answers }))}
                    />
                  ))}
              </div>
            </div>
            {agent && (
              <footer>
                <p>
                  Your agents run on <b>{computer}</b>. Changes affect files there.
                </p>
                <section>
                  <textarea
                    disabled={busy}
                    aria-label="Message"
                    value={draft}
                    onChange={(e) => write(e.target.value)}
                    placeholder={"Message " + agent.name}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void send();
                      }
                    }}
                  />
                  <div className="desk-row">
                    <span>
                      <Cato program="brand" size={22} />
                      {agent.name}
                    </span>
                    {working && place?.sessionId && (
                      <button disabled={locked} onClick={() => void run(() => post(path + "/cancel"))}>
                        <Square size={13} />
                        Stop
                      </button>
                    )}
                    <button className="primary" disabled={locked || !draft.trim() || (working && !agent.canSteer)} onClick={() => void send()}>
                      {working && agent.canSteer ? "Redirect" : "Send to " + computer}
                      <ArrowUp size={16} />
                    </button>
                  </div>
                </section>
              </footer>
            )}
          </>
        )}
      </main>
    </div>
  );
}
