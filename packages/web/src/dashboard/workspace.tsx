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
import { useReceipts } from "./receipts";
import { buildTranscript } from "../chatLogic";
import { Logo, Cato } from "../ui";
import { setThemeChoice } from "../theme";
import type { Session, BrowserAccess } from "./browser";

type Thread = { agentId: string; sessionId: string; title: string | null; lastActiveAt: number };
type History = { events: StoredEvent[]; more: boolean; before?: number };
type Place = { agentId: string; sessionId: string };
const merge = (before: StoredEvent[], after: StoredEvent[]) =>
  Array.from(new Map([...before, ...after].map((e) => [e.seq, e])).values()).sort((a, b) => a.seq - b.seq);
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
  const before = useRef<number | undefined>(undefined);
  const [gap, refreshHistory] = useState(0);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, report] = useState("");
  const [draft, write] = useState("");
  const [sidebar, showSidebar] = useState(false);
  const [devices, settings] = useState(false);
  const [rename, setName] = useState<string | null>(null);
  const [unread, mark] = useState<Set<string>>(() => new Set());
  const [loading, load] = useState(true);
  const open = useRef(place);
  open.current = place;
  const drafts = useRef(new Map<string, string>());
  const messages = useRef<HTMLDivElement>(null);
  const online = state === "online" && !problem;
  const connectionLabel = problem ? "Unavailable" : label(state);
  const agent = agents.find((a) => a.id === place?.agentId);
  const group = groups.find((g) => g.id === agent?.groupId);
  const current = threads.find((t) => t.sessionId === place?.sessionId && t.agentId === place.agentId);
  const key = place?.agentId + "/" + place?.sessionId;
  const base = agent ? "/api/agents/" + agent.id : "";
  const path = base + "/sessions/" + place?.sessionId;
  const transcript = buildTranscript(events, place?.sessionId ?? "");
  const working = transcript.busy;
  const receipt = useReceipts(session.id, link, online, report, () => {
    write("");
    drafts.current.delete(key);
  });
  const fail = (e: unknown) =>
    report(
      e instanceof RemoteError && e.status < 500
        ? e.message
        : "The main computer did not confirm this action. Check the thread before you try again.",
    );
  function choose(next: Place) {
    if (receipt.pending || lock.current) return;
    const id = next.agentId + "/" + next.sessionId;
    mark((prev) => {
      const items = new Set(prev);
      items.delete(next.agentId);
      return items;
    });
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
        const {
          groups: spaces,
          agents: all,
          threads: rows,
        } = await connection.call<{ groups: PhoneGroup[]; agents: PhoneAgent[]; threads: Thread[] }>("GET", "/api/dashboard");
        const available = all.filter((a) => !a.jobsOnly && spaces.some((g) => g.id === a.groupId));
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
        if (a.id !== open.current?.agentId && (a.activity === "busy" || a.pendingPermissions.length || a.chatQuestions.length))
          mark((prev) => new Set(prev).add(a.id));
        setAgents((prev) => prev.map((v) => (v.id === a.id ? a : v)));
      }
      if (m.type === "gap") refreshHistory((n) => n + 1);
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
        drafts.current.clear();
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
            before.current = r.before;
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
  }, [key, online, link, gap]);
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
  const { post } = receipt;
  async function send() {
    if (!agent || !draft.trim() || !online || !link || receipt.pending || (working && !agent.canSteer)) return;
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
  const rows = transcript.items.flatMap((item) =>
    item.kind === "assistant" || item.kind === "user" ? [{ key: item.key, role: item.kind, text: item.text }] : [],
  );
  const locked = busy || !online || receipt.pending;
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
              <h2>
                <span className="desk-colour" data-colour={g.colour} />
                {g.name}
              </h2>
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
                      {unread.has(a.id) && a.activity !== "busy" && <small>New activity</small>}
                      {a.activity === "busy" && <i aria-label="Working" />}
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
          <button onClick={() => settings(!devices)} aria-expanded={devices}>
            <Monitor size={16} />
            <span>{computer}</span>{" "}
            <small role="status" data-online={online}>
              {connectionLabel}
            </small>
            <span className="sr-only">Device status</span>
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
                  : state === "waiting"
                    ? "On " + computer + ", open Settings, Accounts, Phones and browsers. Select Allow only if it shows all of this code: " + access.code + "."
                  : !navigator.onLine
                    ? "This device is offline."
                    : "We cannot reach " + computer + ". Check that it is awake and Catervas is open.")}{" "}
            {state === "computer-away" && session.main?.seen ? <span>Last contact {new Date(session.main.seen).toLocaleString()}. </span> : null}
            {state === "removed" ? <a href="/dashboard/login">Sign in</a> : <button onClick={() => link?.wake()}>Try again</button>}
          </div>
        )}
        {receipt.pending && !receipt.unknown && (
          <div role="status" className="desk-note">
            Checking delivery…
          </div>
        )}
        {error && (!receipt.pending || receipt.unknown) && (
          <div className="desk-note" role="alert">
            {error}
            {receipt.unknown && (
              <>
                <button disabled={!online} onClick={receipt.check}>
                  Check delivery
                </button>
                <button
                  onClick={() => {
                    receipt.clear();
                    report("");
                    write("");
                  }}
                >
                  Dismiss and clear draft
                </button>
              </>
            )}
          </div>
        )}
        {devices ? (
          <section className="desk-page">
            <h1>Devices</h1>
            <div className="desk-machine">
              <Monitor size={26} />
              <div>
                <h2>Main computer</h2>
                <strong>
                  {computer} · {label(state)}
                </strong>
                <p>Your agents run on {computer}. Keep it awake and Catervas open.</p>
                {rename === null ? (
                  <button onClick={() => setName(computer)}>Rename</button>
                ) : (
                  <form
                    className="desk-edit"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void run(async () => {
                        await access.rename(rename.trim());
                        setName(null);
                      });
                    }}
                  >
                    <input aria-label="Computer name" value={rename} onChange={(event) => setName(event.target.value)} maxLength={80} autoFocus />
                    <button className="primary" disabled={busy || !rename.trim()}>
                      Save
                    </button>
                    <button type="button" onClick={() => setName(null)}>
                      Cancel
                    </button>
                  </form>
                )}
              </div>
            </div>
            <h2>Browsers</h2>
            {session.devices.map((d) => (
              <div className="desk-row desk-device" key={d.id}>
                <span>
                  <Monitor size={16} /> {d.name} {d.id === session.id ? "· This device" : ""}
                </span>
                <small>Last active {new Date(d.seen).toLocaleString()}</small>
                <button disabled={busy} onClick={() => void run(() => access.remove(d.id))}>
                  {d.id === session.id ? "Sign out" : "Remove access"}
                </button>
              </div>
            ))}
            <h2>Account protection</h2>
            <p>A passkey adds a second check after your email code.</p>
            <a className="desk-passkey" href="/passkey" target="_blank" rel="noopener noreferrer">
              Manage passkey <span aria-hidden>↗</span><span className="sr-only"> (opens in a new tab)</span>
            </a>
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
                        const older = await link!.call<History>("GET", path + "/history?before=" + before.current);
                        setEvents((prev) => merge(prev, older.events));
                        before.current = older.before;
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
                        <p>
                          {group?.name} · {agent.name}
                        </p>
                        <strong>
                          {p.tool} on {computer}
                        </strong>
                        {detail?.type === "permission.request" && <pre>{JSON.stringify(detail.input, null, 2)}</pre>}
                        {p.options.map((o) => (
                          <button
                            disabled={
                              locked ||
                              ((!detail || detail.type !== "permission.request" || String(detail.input).endsWith("The rest is on your computer.")) &&
                                o.kind.startsWith("allow"))
                            }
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
                    <div key={q.id}>
                      <p>
                        {group?.name} · {agent.name} · {computer}
                      </p>
                      <Questions
                        questions={q.questions}
                        disabled={locked}
                        submit={(answers) => void run(() => post(path + "/questions/" + q.id, { answers }))}
                      />
                    </div>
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
                    disabled={busy || receipt.pending}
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
