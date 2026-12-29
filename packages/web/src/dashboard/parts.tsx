import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { WorkspaceColour } from "@catervas/core";
import { programOf } from "../cato";
import { SYMBOLS, type SymbolName } from "../phoneSymbols";
import type { Tone } from "../phoneWords";
import { Cato } from "../ui";
import { useDesk } from "./desk";
import { useDeskOf } from "./context";

/** The few parts that every screen is made of. They look as those of the phone app (mobile/src/ui.tsx). */

export function Icon({ name, size = 22, heavy }: { name: SymbolName; size?: number; heavy?: boolean }) {
  return (
    <svg aria-hidden className="d-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === "dots" ? 3 : heavy ? 2.2 : 1.75} strokeLinecap="round" strokeLinejoin="round">
      {SYMBOLS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** A press that leaves the keyboard of the phone where it is, because the message box keeps the focus. */
export const keepsKeyboard = { onPointerDown: (event: { preventDefault: () => void }) => event.preventDefault() };

export function Button({ children, kind = "plain", icon, busy, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "plain" | "quiet" | "danger"; icon?: SymbolName; busy?: boolean }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} aria-busy={busy || undefined} className={`d-button ${className}`} data-kind={kind}>
      {busy && <Spinner small />}
      <span className="d-button-words" data-hidden={busy || undefined}>
        {icon && <Icon name={icon} size={18} />}
        {children}
      </span>
    </button>
  );
}

/** A button that is only a symbol, with its words for a screen reader. */
export function IconButton({ icon, label, size = 22, children, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & { icon: SymbolName; label: string; size?: number }) {
  return (
    <button type="button" {...rest} aria-label={label} className="d-icon-button">
      <Icon name={icon} size={size} />
      {children}
    </button>
  );
}

/** Copies a text, and says so in its own place for a moment. */
export function Copy({ text, label, size = 18 }: { text: string; label: string; size?: number }) {
  const desk = useDeskOf();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1_600);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <span className="d-copy">
      <IconButton
        icon={done ? "tick" : "copy"}
        size={size}
        label={label}
        onClick={() =>
          void navigator.clipboard.writeText(text).then(
            () => setDone(true),
            () => desk.tell("The browser did not let Catervas copy."),
          )
        }
      />
      <span role="status" className="sr-only">
        {done ? "Copied" : ""}
      </span>
    </span>
  );
}

export function Spinner({ small }: { small?: boolean }) {
  return <span className="d-spinner" data-small={small || undefined} role="status" aria-label={small ? undefined : "Loading"} />;
}

/** How many things wait on the person. */
export const Count = ({ children }: { children: number }) => <span className="d-count">{children > 99 ? "99+" : children}</span>;

/** A small round mark of a state. It always stands beside its word. */
export const Dot = ({ tone }: { tone: Tone }) => <span aria-hidden className="d-dot" data-tone={tone} />;

/** Says that a thread holds something that the person did not see yet. */
export const News = () => <span className="d-dot" data-tone="news" role="img" aria-label="Something new" />;

export function StateMark({ words, tone, dot = true }: { words: string; tone: Tone; dot?: boolean }) {
  return (
    <span className="d-state" data-tone={tone}>
      {dot && <Dot tone={tone} />}
      <span>{words}</span>
    </span>
  );
}

export function Tile({ name, colour, size = 26 }: { name: string; colour: string | undefined; size?: number }) {
  return (
    <span aria-hidden className="d-tile" style={{ width: size, height: size, borderRadius: size * 0.27, fontSize: size * 0.55, background: `var(--color-ws-${colour ?? "slate"}, var(--color-ws-slate))` }}>
      {[...name.trim()][0]?.toUpperCase()}
    </span>
  );
}

/** An agent's own Cato: the body shows its program and the tuft its workspace. */
export function AgentCato({ id, size = 28, alive = false }: { id: string; size?: number; /** It breathes and blinks while its agent works. */ alive?: boolean }) {
  const desk = useDeskOf();
  const agent = useDesk(desk, (state) => state.agents.find((each) => each.id === id));
  const colour = useDesk(desk, (state) => state.groups.find((each) => each.id === agent?.groupId)?.colour);
  return <Cato program={programOf(agent?.program ?? "")} {...(colour && { workspaceColour: colour as WorkspaceColour })} size={size} alive={alive} />;
}

/** The heading of a part of a list, with the mark of a state before it. */
export function Heading({ children, mark }: { children: ReactNode; mark?: ReactNode }) {
  return (
    <h2 className="d-heading">
      {mark}
      {children}
    </h2>
  );
}

/** A row that opens something. A long title takes a second line. */
export function Row({ title, before, detail, after, label, onPress }: { title: string; before?: ReactNode; detail?: ReactNode; after?: ReactNode; label?: string; onPress: () => void }) {
  return (
    <button type="button" className="d-row" aria-label={label} onClick={onPress}>
      {before}
      <span className="d-row-words">
        <span className="d-row-title">{title}</span>
        {detail && <span className="d-row-detail">{detail}</span>}
      </span>
      {after && <span className="d-row-after">{after}</span>}
    </button>
  );
}

/** What the person answered, in the place where the question was. */
export function Done({ children, no, fresh }: { children: ReactNode; no?: boolean; /** The person gave the answer just now, so the page goes to it. An old answer in a thread must not move the page. */ fresh?: boolean }) {
  const line = useRef<HTMLDivElement>(null);
  // A fresh one is much lower than the card that it stands for. It stays in sight, so that the next card shows from its beginning.
  useLayoutEffect(() => {
    if (fresh) line.current!.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div ref={line} role="status" className="d-done" data-no={no || undefined}>
      <Icon name={no ? "no" : "ok"} />
      <span>{children}</span>
    </div>
  );
}

/** A quiet panel for a screen with nothing to do. */
export function Calm({ drawing, title, words, children }: { drawing?: ReactNode; title: string; words: ReactNode; children?: ReactNode }) {
  return (
    <section className="d-calm">
      {drawing ?? <Cato program="brand" size={52} />}
      <h2>{title}</h2>
      <p>{words}</p>
      {children}
    </section>
  );
}

/** Something the person must know, in its place on the page. */
export function Note({ title, bad, children, action }: { title?: string; bad?: boolean; children: ReactNode; action?: ReactNode }) {
  return (
    <div role={bad ? "alert" : "status"} className="d-note" data-bad={bad || undefined}>
      <Icon name={bad ? "alert" : "laptop"} />
      <div>
        {title && <strong>{title}</strong>}
        <p>{children}</p>
      </div>
      {action}
    </div>
  );
}

/** A switch follows the finger at once, and the computer's answer decides. */
export function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled: boolean; onChange: (on: boolean) => Promise<void> }) {
  const [wanted, setWanted] = useState<boolean | null>(null);
  return (
    <button
      type="button"
      role="switch"
      className="d-switch"
      aria-label={label}
      aria-checked={wanted ?? on}
      disabled={disabled || wanted !== null}
      onClick={() => {
        setWanted(!on);
        void onChange(!on).finally(() => setWanted(null));
      }}
    >
      <span />
    </button>
  );
}
