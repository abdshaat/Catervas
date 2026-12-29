import { memo, type ReactNode } from "react";
import type { PhoneAgent } from "@catervas/remote";
import { RECENT, recentThreads, threadsOfAgent, type Space } from "../phonePlaces";
import type { SymbolName } from "../phoneSymbols";
import { agentState, threadState, type PhoneThread } from "../phoneWords";
import { useAgentsOf, useDeskOf, useShared, useSpaces } from "./context";
import { isNews, useDesk } from "./desk";
import { useMenu } from "./menu";
import { AgentCato, Count, Dot, Icon, IconButton, News, Spinner, Tile } from "./parts";
import { LOUD } from "./rows";
import { hideSide, open, usePlace, type Route } from "./route";
import { LogoMark } from "../ui";

const NONE: PhoneThread[] = [];

/** Everything of one workspace: its places, then its agents with their newest threads (mobile/src/Sidebar.tsx). */
export const Sidebar = memo(function Sidebar() {
  const desk = useDeskOf();
  const { route } = usePlace();
  const { space, spaces, waiting } = useSpaces();
  const { members } = useAgentsOf(space);
  const loaded = useDesk(desk, (state) => state.loaded);
  const link = useDesk(desk, (state) => state.link);
  const threads = useDesk(desk, (state) => state.threads[space?.id ?? ""]) ?? NONE;
  const count = waiting[space?.id ?? ""] ?? 0;
  const line = (icon: SymbolName, words: string, at: "search" | "waiting" | "settled" | "artifacts" | "schedule", end?: ReactNode) => (
    <button type="button" className="d-line" aria-current={route.at === at ? "page" : undefined} onClick={() => open({ at })}>
      <Icon name={icon} />
      <span className="d-line-words">{words}</span>
      {end}
    </button>
  );
  return (
    <>
      <header className="d-side-top">
        <SpaceMenu space={space} spaces={spaces} waiting={waiting} />
        <IconButton icon="edit" label="New thread" onClick={() => open({ at: "home" })} />
      </header>
      <nav className="d-side-list" aria-label={space?.name ?? "Workspace"}>
        {space && (
          <>
            {line("search", "Search", "search")}
            {line("clock", "Waiting on you", "waiting", count > 0 && <Count>{count}</Count>)}
            {line("ok", "Settled", "settled")}
            {line("copies", "Artifacts", "artifacts")}
            {line("timer", "Schedule", "schedule")}
          </>
        )}
        {(space || !loaded) && <h2>Agents</h2>}
        {!loaded && link !== "removed" && <Spinner />}
        {members.map((agent) => (
          <Agent key={agent.id} agent={agent} threads={threads} route={route} />
        ))}
        {loaded && members.length === 0 && <p>No agents yet</p>}
      </nav>
      <Foot on={route.at === "devices"} />
    </>
  );
});

function SpaceMenu({ space, spaces, waiting }: { space: Space | null; spaces: Space[]; waiting: Record<string, number> }) {
  const desk = useDeskOf();
  const { menu, opened, openMenu } = useMenu();
  const elsewhere = Object.entries(waiting).some(([id, count]) => id !== space?.id && count > 0);
  if (!space)
    return (
      <span className="d-space">
        <LogoMark size={24} />
        <strong>Catervas</strong>
      </span>
    );
  const choose = (id: string) => {
    if (id === space.id) return hideSide();
    desk.chooseSpace(id);
    // The page of the workspace before would show another workspace than the one just chosen.
    open({ at: "home" });
  };
  return (
    <>
      <button
        type="button"
        className="d-space"
        aria-label={`Workspace: ${space.name}. Change it${elsewhere ? ". Something waits on you in another one" : ""}`}
        aria-haspopup="menu"
        aria-expanded={opened}
        onClick={(event) =>
          openMenu(
            event.currentTarget,
            "Workspaces",
            spaces.map((each) => ({ key: each.id, title: each.name, mark: <Tile name={each.name} colour={each.colour} />, chosen: each.id === space.id, end: waiting[each.id] ? <Count>{waiting[each.id]!}</Count> : undefined, onPress: () => choose(each.id) })),
            { width: 292 },
          )
        }
      >
        <Tile name={space.name} colour={space.colour} size={28} />
        <strong>{space.name}</strong>
        <Icon name="down" size={18} />
        {elsewhere && <Dot tone="waiting" />}
      </button>
      {menu}
    </>
  );
}

/** An agent and its newest threads. Its name and View more lead to all of them. */
function Agent({ agent, threads, route }: { agent: PhoneAgent; threads: PhoneThread[]; route: Route }) {
  const desk = useDeskOf();
  const online = useDesk(desk, (state) => state.link === "online");
  const seen = useDesk(desk, (each) => each.seen);
  const state = agentState(agent);
  const all = () => open({ at: "agent", agent: agent.id });
  return (
    <section className="d-agent" aria-label={agent.name}>
      <button type="button" className="d-line" aria-label={`${agent.name}, all threads`} aria-current={route.at === "agent" && route.agent === agent.id ? "page" : undefined} onClick={all}>
        <AgentCato id={agent.id} size={27} />
        <span className="d-line-words">{agent.name}</span>
        {online && state.tone === "problem" && <small data-tone="problem">{state.words}</small>}
      </button>
      {recentThreads(threads, agent.id).map((thread) => {
        const { words, tone } = threadState(thread.state);
        const title = thread.title?.trim() || "New thread";
        const loud = LOUD.includes(tone);
        return (
          <button key={thread.sessionId} type="button" className="d-line d-thread-line" aria-label={loud ? `${title}, ${words}` : title} aria-current={route.at === "thread" && route.session === thread.sessionId ? "page" : undefined} onClick={() => open({ at: "thread", agent: thread.agentId, session: thread.sessionId })}>
            <span className="d-line-words">{title}</span>
            {loud ? <Dot tone={tone} /> : isNews(thread, seen) && <News />}
          </button>
        );
      })}
      {threadsOfAgent(threads, agent.id).length > RECENT && (
        <button type="button" className="d-line d-more" aria-label={`View more threads of ${agent.name}`} onClick={all}>
          View more
        </button>
      )}
    </section>
  );
}

/** The main computer, which leads to the devices and the account. */
function Foot({ on }: { on: boolean }) {
  const { desk, computer } = useShared();
  const link = useDesk(desk, (state) => state.link);
  const words = link === "online" ? "Connected" : link === "connecting" ? "Connecting" : "Not connected";
  return (
    <footer className="d-side-foot">
      <button type="button" className="d-line" aria-label={`${computer}, ${words}. Devices and account`} aria-current={on ? "page" : undefined} onClick={() => open({ at: "devices" })}>
        <Icon name="laptop" />
        <span className="d-line-words d-foot-words">
          <span>{computer}</span>
          <small>
            <Dot tone={link === "online" ? "ready" : link === "connecting" ? "working" : "quiet"} />
            {words}
          </small>
        </span>
      </button>
    </footer>
  );
}
