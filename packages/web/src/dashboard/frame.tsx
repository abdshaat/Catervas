import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Cato } from "../ui";
import { useAway, useDeskOf, useShared, useSpaces } from "./context";
import { useDesk, type Desk } from "./desk";
import { Button, Calm, Dot, Icon, IconButton, Note } from "./parts";
import { goBack, showSide, usePlace } from "./route";

/** What the page could not do, until the person closes it. */
export function Problem() {
  const desk = useDeskOf();
  const problem = useDesk(desk, (state) => state.problem);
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
      {children}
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

/** Whether a name fits in the grey words of the message box. A longer one stands above or below the box already. */
export const fits = (name: string): boolean => name.length <= 20;

/** Whether Enter ends the message. On a screen keyboard it makes a new line, because Send is under the thumb. */
const hasKeyboard = () => matchMedia("(hover: hover) and (pointer: fine)").matches;

/**
 * The message box. While the agent works and the box is empty, Stop takes the place of Send. `below` stands under the
 * box, such as the choice of the agent.
 */
export function MessageBox({ label, placeholder, text, onText, onSend, sending, disabled, onStop, below, tall }: { label: string; placeholder: string; text: string; onText: (text: string) => void; onSend: () => void; sending: boolean; disabled: boolean; onStop?: (() => void) | undefined; below?: ReactNode; /** Two lines high while it is empty, on the first screen. */ tall?: boolean }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const empty = text.trim() === "";
  const off = disabled || sending || empty;
  useLayoutEffect(() => {
    const field = box.current!;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, 180)}px`;
  }, [text]);
  return (
    <div className="d-box">
      <div className="d-box-field" onClick={(event) => event.target === event.currentTarget && box.current?.focus()}>
        <textarea
          ref={box}
          aria-label={label}
          placeholder={placeholder}
          rows={1}
          data-tall={tall || undefined}
          value={text}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || !(hasKeyboard() || event.ctrlKey || event.metaKey)) return;
            event.preventDefault();
            if (!off) onSend();
          }}
        />
        {onStop && empty ? (
          <button type="button" className="d-send" aria-label="Stop the reply" disabled={disabled} onPointerDown={(event) => event.preventDefault()} onClick={onStop}>
            <span className="d-stop" />
          </button>
        ) : (
          <button type="button" className="d-send" aria-label="Send" aria-busy={sending || undefined} disabled={off} onPointerDown={(event) => event.preventDefault()} onClick={onSend}>
            <Icon name="up" size={20} heavy />
          </button>
        )}
      </div>
      {below}
    </div>
  );
}

/** Words that were not sent go back to their box, before those that the person began to write meanwhile. */
export function giveBack(desk: Desk, key: string, words: string): string {
  const newer = desk.drafts.get(key);
  const text = newer ? `${words}\n\n${newer}` : words;
  desk.drafts.set(key, text);
  return text;
}

/** What the person writes in one box. It stays while they look at another place, and never leaves this page's memory. */
export function useDraft(key: string): [string, (text: string) => void] {
  const desk = useDeskOf();
  const [text, setText] = useState(() => desk.drafts.get(key) ?? "");
  return [
    text,
    (next) => {
      if (next === "") desk.drafts.delete(key);
      else desk.drafts.set(key, next);
      setText(next);
    },
  ];
}
