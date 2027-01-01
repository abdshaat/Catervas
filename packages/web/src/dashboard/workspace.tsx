import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import type { BrowserAccess, Session } from "./browser";
import { SharedContext, useSpaces, type Shared } from "./context";
import { Desk, forgetChoices, useDesk } from "./desk";
import { Find, NewThread } from "./home";
import { Artifact, Artifacts } from "./artifacts";
import { AgentPage, Devices, Schedule, Settled, WaitingOnYou } from "./places";
import { addressOf, keepTop, topOf, usePlace, type Route } from "./route";
import { Shell } from "./shell";
import { Sidebar } from "./side";
import { Thread } from "./thread";

// Whether the person uses a finger now, for the focus line.
const touched = (event: PointerEvent<HTMLElement>) => void (event.pointerType !== "mouse" && (event.currentTarget.dataset.touched = ""));
const typed = (event: KeyboardEvent<HTMLElement>) => void delete event.currentTarget.dataset.touched;

/**
 * The dashboard of the main computer in a browser somewhere else, such as on a phone. It has the layout of the phone
 * app in mobile/, so that a person finds the same things in the same places.
 */
export function Workspace({ session, access, problem }: { session: Session; access: BrowserAccess; problem: string }) {
  const computer = session.main?.name || "Main computer";
  const [name] = useState(() => ({ now: computer }));
  name.now = computer;
  const [desk] = useState(() => new Desk({ session: session.id, computer: session.main?.id ?? "", name: () => name.now, connect: access.open, choices: localStorage, receipts: sessionStorage }));
  useEffect(() => {
    // Another person's choices do not stay in a browser that somebody else signed in to.
    forgetChoices(localStorage, session.id);
    desk.start();
    const wake = () => document.visibilityState === "visible" && desk.wake();
    addEventListener("online", wake);
    addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      removeEventListener("online", wake);
      removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
      desk.close();
    };
  }, [desk, session.id]);
  const shared = useMemo<Shared>(() => ({ desk, session, access, problem, computer }), [desk, session, access, problem, computer]);
  return (
    <SharedContext.Provider value={shared}>
      <div className="desk" onPointerDownCapture={touched} onKeyDownCapture={typed}>
        <Shell sidebar={<Sidebar />}>
          <Screen desk={desk} />
        </Shell>
      </div>
    </SharedContext.Provider>
  );
}

/** The name of the tab. The browser keeps it in its history, so it never names a thread, an agent or a document. */
const TITLES: Record<Route["at"], string> = { home: "New thread", search: "Search", waiting: "Waiting on you", settled: "Settled", artifacts: "Artifacts", artifact: "Artifact", schedule: "Schedule", devices: "Devices and account", agent: "Agent", thread: "Thread" };

function Screen({ desk }: { desk: Desk }) {
  const { route, came } = usePlace();
  // A thread that is opened by its address can be of another workspace than the one of last time.
  const agent = "agent" in route ? route.agent : null;
  const group = useDesk(desk, (state) => state.agents.find((each) => each.id === agent)?.groupId ?? null);
  useEffect(() => {
    if (group) desk.chooseSpace(group);
  }, [desk, group]);
  useEffect(() => {
    document.title = `${TITLES[route.at]} · Catervas`;
  }, [route.at]);
  const { space } = useSpaces();
  const colour = useDesk(desk, (state) => state.groups.find((each) => each.id === (group ?? space?.id))?.colour);
  const address = addressOf(route);
  // What went wrong belongs to the place where it did. What goes wrong with the press that leads here is newer, and stays.
  const problem = useDesk(desk, (state) => state.problem);
  const old = useRef(problem);
  useEffect(() => {
    if (old.current !== null && old.current === desk.get().problem) desk.closeProblem();
  }, [desk, address]);
  useEffect(() => void (old.current = problem), [problem]);
  const screen = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // A thread finds its place by itself (thread.tsx).
    const top = address.startsWith("#/thread/") ? undefined : topOf(address);
    if (top) screen.current?.querySelector(".d-scroll")?.scrollTo(0, top);
  }, [address]);
  return (
    <div
      key={address}
      ref={screen}
      className="d-screen"
      data-came={came}
      style={{ "--d-space": `var(--color-ws-${colour ?? "slate"}, var(--color-ws-slate))` } as CSSProperties}
      onScrollCapture={({ target }) => {
        if (target instanceof Element && target.matches(".d-scroll")) keepTop(address, target.scrollTop);
      }}
    >
      {screenOf(route)}
    </div>
  );
}

function screenOf(route: Route) {
  switch (route.at) {
    case "home":
      return <NewThread />;
    case "search":
      return <Find />;
    case "waiting":
      return <WaitingOnYou />;
    case "settled":
      return <Settled />;
    case "artifacts":
      return <Artifacts />;
    case "artifact":
      return <Artifact id={route.id} from={route.group} />;
    case "schedule":
      return <Schedule />;
    case "devices":
      return <Devices />;
    case "agent":
      return <AgentPage agent={route.agent} />;
    case "thread":
      return <Thread agent={route.agent} session={route.session} />;
  }
}
