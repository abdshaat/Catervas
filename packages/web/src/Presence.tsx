import { ChevronDown, PenLine } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { FloatingMenu, anchorBelow } from "./Menu";
import { PersonMark } from "./PersonMark";
import { hereWords, lastHereWords, othersHere, writingWords, type ItemViewers } from "./people";
import { store, useCatervas } from "./store";
import { Seal } from "./ui";

/** How long typing counts as writing after the last key, so the mark does not flicker between words. */
const WRITING_FOR_MS = 4_000;
/** How often the agents that read an open page are asked for again: the live stream does not send them. */
const AGENTS_EVERY_MS = 60_000;
const WIDTH = 264;

/**
 * Tell Catervas that this page is open here, and whether its person is typing in it, while it is
 * open in a workspace of several people. In a workspace of one person nothing is sent and nothing is shown.
 */
export function useShowingItem(itemId: string, shared: boolean, typing: boolean): void {
  const [writing, setWriting] = useState(false);
  useEffect(() => {
    if (typing) {
      setWriting(true);
      return;
    }
    const timer = setTimeout(() => setWriting(false), WRITING_FOR_MS);
    return () => clearTimeout(timer);
  }, [typing]);
  useEffect(() => {
    if (!shared) return;
    store.showingItem(itemId, writing);
  }, [itemId, shared, writing]);
  useEffect(() => {
    if (!shared) return;
    void store.loadViewers(itemId);
    const timer = setInterval(() => void store.loadViewers(itemId), AGENTS_EVERY_MS);
    return () => {
      clearInterval(timer);
      store.showingItem(null);
    };
  }, [itemId, shared]);
}

/** The others who have this item open, or null when there are none. */
export function useOthersHere(itemId: string): ItemViewers | null {
  const { viewers, me } = useCatervas();
  return othersHere(viewers[itemId], me?.personId ?? null);
}

/**
 * The small bar at the top of a page that shows who else has it open: people as round marks, agents as their
 * Cato. Clicking it lists what each one is doing. Screen 5 of "Stage 2 design: several people in one workspace".
 */
export function PresenceBar({ others, now = Date.now() }: { others: ItemViewers; now?: number }) {
  const agents = useCatervas().agents;
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const close = (refocus: boolean) => {
    setAt(null);
    if (refocus) opener.current?.focus();
  };
  const agentOf = (name: string) => agents.find((agent) => agent.name === name);
  const marks = [
    ...others.people.map((person) => <PersonMark key={`p-${person.personId}`} personId={person.personId} name={person.name} size={20} className="ring-2 ring-canvas" />),
    ...others.agents.map((reader) => {
      const agent = agentOf(reader.name);
      return (
        <span key={`a-${reader.name}`} className="inline-flex rounded-[5px] bg-canvas ring-2 ring-canvas">
          <Seal agent={{ id: agent?.id ?? "", name: reader.name }} size={20} />
        </span>
      );
    }),
  ];
  const words = hereWords(others);
  return (
    <>
      <button
        ref={opener}
        type="button"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-label={`${words}. Show what each one is doing`}
        onClick={() => (at ? close(false) : setAt(anchorBelow(opener.current, WIDTH)))}
        className="flex min-w-0 shrink items-center gap-1.5 rounded-md px-1.5 py-0.5 hover:bg-hover hover:text-ink"
      >
        <span className="flex shrink-0 -space-x-1.5" aria-hidden>
          {marks.slice(0, 3)}
        </span>
        <span className="truncate max-md:sr-only">{words}</span>
        <ChevronDown size={12} aria-hidden className="shrink-0" />
      </button>
      {at && (
        <FloatingMenu at={at} width={WIDTH} label="Who else has this open" onClose={close} opener={opener}>
          <p className="px-2 pt-1 pb-1.5 text-[12px] font-medium text-ink-3">Also here</p>
          {others.people.map((person) => (
            <div key={person.personId} role="menuitem" tabIndex={-1} className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px]">
              <PersonMark personId={person.personId} name={person.name} size={24} />
              <span className="min-w-0 flex-1 truncate">{person.name}</span>
              {person.writing ? (
                <span className="flex shrink-0 items-center gap-1 rounded-full bg-work-soft px-2 py-0.5 text-[11.5px] font-medium text-work-ink">
                  <PenLine size={11} aria-hidden />
                  Writing
                </span>
              ) : (
                <span className="shrink-0 text-[12px] text-ink-3">Reading</span>
              )}
            </div>
          ))}
          {others.agents.map((reader) => {
            const agent = agentOf(reader.name);
            return (
              <div key={reader.name} role="menuitem" tabIndex={-1} className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px]">
                <Seal agent={{ id: agent?.id ?? "", name: reader.name }} size={24} />
                <span className="min-w-0 flex-1 truncate">{reader.name}</span>
                <span className="shrink-0 text-[12px] text-ink-3">Read it {lastHereWords(reader.at, now).toLowerCase()}</span>
              </div>
            );
          })}
        </FloatingMenu>
      )}
    </>
  );
}

/** The blue band shown while another person is typing in the same page. */
export function WritingBand({ others, what }: { others: ItemViewers | null; what: string }) {
  const words = writingWords(others, what);
  if (!words) return null;
  return (
    <div role="status" className="flex items-center gap-2 border-b border-line bg-work-soft px-4 py-2 text-[13px] text-work-ink md:px-6">
      <PenLine size={14} aria-hidden className="shrink-0" />
      <span className="min-w-0 flex-1">{words}</span>
    </div>
  );
}
