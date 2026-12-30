import { useEffect, type ReactNode } from "react";
import { Cato } from "../ui";
import { useAway, useDeskOf, useShared, useSpaces } from "./context";
import { useDesk } from "./desk";
import { Button, Calm, Dot, IconButton, Note } from "./parts";
import { goBack, showSide, usePlace } from "./route";

/** What the page could not do, for a while, until the person closes it or goes to another place. */
export function Problem() {
  const desk = useDeskOf();
  const problem = useDesk(desk, (state) => state.problem);
  // It goes by itself after the time to read it, and that time runs only while the person looks.
  useEffect(() => {
    if (!problem) return;
    let left = 6 + problem.length / 12;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && --left <= 0) desk.closeProblem();
    }, 1_000);
    return () => clearInterval(timer);
  }, [desk, problem]);
  if (!problem) return null;
  return (
    <Note bad action={<Button kind="quiet" onClick={() => desk.closeProblem()}>Close</Button>}>
      {problem}
    </Note>
  );
}

/** Opens the sidebar. Its pink dot says that something waits on the person, in any workspace. */
function MenuButton() {
  const { waiting } = useSpaces();
  const count = Object.values(waiting).reduce((sum, each) => sum + each, 0);
  return (
    <span className="d-menu-button">
      <IconButton icon="menu" size={24} label={count > 0 ? `Open the sidebar, ${count} ${count === 1 ? "thing waits" : "things wait"} on you` : "Open the sidebar"} onClick={showSide}>
        {count > 0 && <span aria-hidden className="d-pink" />}
      </IconButton>
    </span>
  );
}

/** The bar at the top of every screen: the sidebar or Back at its left, and what the screen can do at its right. */
export function Bar({ title, below, bare, children }: { title?: string; below?: ReactNode; bare?: boolean; children?: ReactNode }) {
  const { back } = usePlace();
  return (
    <header className="d-bar" data-bare={bare || undefined}>
      {back ? <IconButton icon="back" label="Back" onClick={goBack} /> : <MenuButton />}
      <div className="d-bar-words">
        {title !== undefined && <h1>{title}</h1>}
        {below && <div className="d-bar-below">{below}</div>}
      </div>
      {children && <div className="d-bar-tools">{children}</div>}
    </header>
  );
}

/** While the browser is not connected, one quiet line says so. */
export function Connection() {
  const { desk, computer } = useShared();
  const link = useDesk(desk, (state) => state.link);
  if (link === "online") return null;
  return (
    <span role="status" className="d-connection">
      <Dot tone={link === "connecting" ? "working" : "quiet"} />
      <span>{link === "connecting" ? `Connecting to ${computer}` : "Not connected"}</span>
    </span>
  );
}

function AwayAction({ retry }: { retry: boolean }) {
  const { desk, problem } = useShared();
  if (!retry) return <a className="d-button" data-kind="primary" href="/dashboard/login">Sign in</a>;
  return (
    <Button
      onClick={() => {
        desk.wake();
        // The page asks the account service again when it comes to the front (index.tsx).
        if (problem) dispatchEvent(new Event("focus"));
      }}
    >
      Try again
    </Button>
  );
}

/** A place while the main computer cannot be used. */
export function Away() {
  const away = useAway();
  if (!away) return null;
  return (
    <Calm drawing={<span className="d-asleep"><Cato program="other" size={52} /></span>} title={away.title} words={away.detail}>
      <AwayAction retry={away.retry} />
    </Calm>
  );
}
/** The same in one block above a thread, which stays to be read. */
export function AwayNote() {
  const away = useAway();
  if (!away) return null;
  return (
    <Note title={away.title} action={<AwayAction retry={away.retry} />}>
      {away.detail}
    </Note>
  );
}

/** A place that the Catervas on the main computer does not know yet. */
export function Older() {
  const { computer } = useShared();
  return <Calm title="Update Catervas first" words={`This place needs a newer Catervas on ${computer}. Update it there, then come back.`} />;
}

/** A place of the sidebar: its bar, and what it holds in one column. */
export function PlaceOf({ title, below, children }: { title: string; below?: string | undefined; children: ReactNode }) {
  const desk = useDeskOf();
  const online = useDesk(desk, (state) => state.link === "online");
  return (
    <>
      <Bar title={title} below={online ? below : <Connection />} />
      <div className="d-scroll">
        <div className="d-column">
          <Problem />
          {children}
        </div>
      </div>
    </>
  );
}
