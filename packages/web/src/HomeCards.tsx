import { openQuestion } from "./needsYou";
import { Check, ExternalLink, Pin as PinIcon, PinOff, Plus, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AgentView, GroupView } from "@catervas/daemon";
import { PageMark } from "./PageMark";
import { WaitingSymbol } from "./placeSymbols";
import { forgetPin, newestPin, pinLink, pinnableUrl, shownPins, usePins } from "./pins";
import { artifactsOf, guidesOf } from "./workspaceItems";
import { Panel, PanelEmpty } from "./Dashboard";
import { isJobQuestion } from "./jobAnswers";
import { FloatingMenu, MENU_ITEM, MenuSeparator, anchorBelow } from "./Menu";
import { store, useCatervas } from "./store";
import { DetailPill, GoOnButton, openThread } from "./Threads";
import { useLooked } from "./notices";
import { approvalsNewestFirst, needsPerson, threadTitle } from "./threadsLogic";
import { Button, buttonClass, onSinglePress, orderedAnswers, Seal } from "./ui";

/**
 * The cards a workspace's Home can show, in the order they are laid out. Since the owner's design of 2026-11-25
 * ("Catervas Home redesign: message box first") the first three are on Home and the rest wait under Customise.
 */
export const HOME_CARDS = [
  { id: "waiting", label: "Waiting on you" },
  { id: "recent", label: "Recent" },
  // The id stays "pages", so that a choice saved before 19 December 2026 still holds; the card shows the artifacts changed
  // most recently, new ones included (owner, 20 December 2026).
  { id: "pages", label: "Artifacts" },
  { id: "jobs", label: "Coming up on the schedule" },
  { id: "agents", label: "Agents" },
  { id: "access", label: "Shared access" },
  { id: "pinned", label: "Pinned" },
] as const;

export type HomeCard = (typeof HOME_CARDS)[number]["id"];

/**
 * The cards this Catervas can show on a workspace's Home: a card about agents, jobs or shared access only where
 * those are offered, and Artifacts and Pinned only where the workspace's items can be read.
 */
export function homeCardsFor(offers: { agents: boolean; jobs: boolean; shelf: boolean }, hasItems: boolean): HomeCard[] {
  return HOME_CARDS.map((card) => card.id).filter(
    (card) =>
      (card !== "waiting" || offers.agents) &&
      (card !== "recent" || offers.agents || hasItems) &&
      (card !== "jobs" || offers.jobs) &&
      (card !== "access" || offers.shelf) &&
      ((card !== "pages" && card !== "pinned") || hasItems),
  );
}

/** The cards that are off Home until the person adds them with Customise (the owner's design of 2026-11-25). */
export const OFF_HOME_AT_FIRST: HomeCard[] = ["pages", "jobs", "agents", "access", "pinned"];

// A new name, so that Home opens as the redesign of 16 December 2026 drew it (Waiting on you, then Recent) also in a
// browser that saved its choice of cards before; v2 was the cut to three cards of 25 November 2026.
const HIDDEN_KEY = "catervas.home.hidden.v3";

/** The cards kept off Home, from what this browser saved, or the first choice when nothing usable was saved. */
export function hiddenCardsFrom(saved: string | null): HomeCard[] {
  if (saved === null) return [...OFF_HOME_AT_FIRST];
  try {
    const list = JSON.parse(saved) as unknown;
    return Array.isArray(list) ? (list.filter((id) => HOME_CARDS.some((card) => card.id === id)) as HomeCard[]) : [...OFF_HOME_AT_FIRST];
  } catch {
    return [...OFF_HOME_AT_FIRST];
  }
}

const hiddenListeners = new Set<(hidden: HomeCard[]) => void>();

function readHidden(): HomeCard[] {
  try {
    return hiddenCardsFrom(localStorage.getItem(HIDDEN_KEY));
  } catch {
    return [...OFF_HOME_AT_FIRST];
  }
}

function saveHidden(next: HomeCard[]): void {
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
  } catch {
    // The choice still holds for this visit.
  }
  for (const listener of hiddenListeners) listener(next);
}

/** Puts a card back on Home, as when an artifact is pinned while the Pinned card is off it. */
export function showCardOnHome(card: HomeCard): void {
  const hidden = readHidden();
  if (hidden.includes(card)) saveHidden(hidden.filter((id) => id !== card));
}

/**
 * Whether a workspace has a pin this browser did not show yet, given the newest pin it noted before. Then the Pinned
 * card goes back on Home, whoever made the pin. A person who takes the card off after that keeps it off until the next pin.
 */
export function hasNewPin(newest: number | null, noted: string | null): boolean {
  return newest !== null && newest > (Number(noted) || 0);
}

/** Moves the pins this browser kept before to the workspace, and puts the Pinned card on Home when there is a new pin. */
export function useWorkspacePins(group: GroupView): void {
  const newest = newestPin(group);
  useEffect(() => {
    void store.moveOldPins(group.id);
  }, [group.id]);
  useEffect(() => {
    const key = `catervas.pins.newest.${group.id}`;
    try {
      if (!hasNewPin(newest, localStorage.getItem(key))) return;
      localStorage.setItem(key, String(newest));
    } catch {
      // Without storage the card is shown for this visit.
    }
    showCardOnHome("pinned");
  }, [group.id, newest]);
}

/** Which cards the person took off Home, remembered in this browser for every workspace. */
export function useHiddenCards(): [HomeCard[], (hidden: HomeCard[]) => void] {
  const [hidden, setHidden] = useState<HomeCard[]>(readHidden);
  useEffect(() => {
    hiddenListeners.add(setHidden);
    return () => {
      hiddenListeners.delete(setHidden);
    };
  }, []);
  return [hidden, saveHidden];
}

/**
 * The Customise button above Home's cards: a menu that takes a card off Home or puts it back. The cards that are
 * off are offered again under "Add a card".
 */
export function CustomiseCards({ offered, hidden, onChange }: { offered: HomeCard[]; hidden: HomeCard[]; onChange: (hidden: HomeCard[]) => void }) {
  const opener = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const cards = HOME_CARDS.filter((card) => offered.includes(card.id));
  const shown = cards.filter((card) => !hidden.includes(card.id));
  const off = cards.filter((card) => hidden.includes(card.id));
  const close = (refocus: boolean) => {
    setAt(null);
    if (refocus) opener.current?.focus();
  };
  return (
    <>
      <button
        ref={opener}
        type="button"
        className={buttonClass({ variant: "quiet", dense: true, iconOnly: true })}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-label="Customise"
        title="Customise the cards on Home"
        onClick={() => (at ? close(false) : setAt(anchorBelow(opener.current, 240)))}
      >
        <SlidersHorizontal size={14} aria-hidden />
      </button>
      {at && (
        <FloatingMenu at={at} label="Cards on Home" width={240} onClose={close} opener={opener}>
          <p className="px-2.5 pt-1.5 pb-1 text-[12px] font-medium text-ink-3">On Home</p>
          {shown.map((card) => (
            <button
              key={card.id}
              role="menuitemcheckbox"
              aria-checked
              tabIndex={-1}
              className={MENU_ITEM}
              onClick={() => onChange([...hidden, card.id])}
              title={`Take ${card.label} off Home`}
            >
              <Check size={15} aria-hidden className="text-ink-3" />
              <span className="min-w-0 flex-1 truncate">{card.label}</span>
            </button>
          ))}
          {off.length > 0 && (
            <>
              <MenuSeparator />
              <p className="px-2.5 pt-1.5 pb-1 text-[12px] font-medium text-ink-3">Add a card</p>
              {off.map((card) => (
                <button
                  key={card.id}
                  role="menuitem"
                  tabIndex={-1}
                  className={MENU_ITEM}
                  onClick={() => onChange(hidden.filter((id) => id !== card.id))}
                >
                  <Plus size={15} aria-hidden className="text-ink-3" />
                  <span className="min-w-0 flex-1 truncate">{card.label}</span>
                </button>
              ))}
            </>
          )}
        </FloatingMenu>
      )}
    </>
  );
}

/**
 * The first card on a workspace's Home: the questions its agents are waiting on, each with its answers, so a
 * person can say yes without opening the agent, then the other threads that need them and the notices from Catervas.
 * Its number is `needsPerson`'s, as everywhere. The full list is under Waiting on you on the rail.
 */
export function WaitingCard({ members, groupId, limit = 3 }: { members: AgentView[]; groupId: string; limit?: number }) {
  const { threads, notices: noticeLists } = useCatervas();
  const looked = useLooked();
  const notices = noticeLists[groupId] ?? [];
  const needs = needsPerson(members, threads[groupId], notices.length, looked);
  const all = approvalsNewestFirst(members.flatMap((agent) => agent.pendingPermissions.map((permission) => ({ agent, permission }))));
  // Questions an agent asked inside one of its chats, which Waiting on you lists too.
  const inChats = members
    .flatMap((agent) => (agent.chatQuestions ?? []).map((question) => ({ agent, question })))
    .sort((a, b) => b.question.askedAt - a.question.askedAt);
  const shown = all.slice(0, limit);
  const chatsShown = inChats.slice(0, Math.max(0, limit - shown.length));
  const threadsShown = needs.threads.slice(0, Math.max(0, limit - shown.length - chatsShown.length));
  const noticesShown = notices.slice(0, Math.max(0, limit - shown.length - chatsShown.length - threadsShown.length));
  const total = needs.count;
  return (
    <Panel
      title="Waiting on you"
      icon={<WaitingSymbol size={16} />}
      count={total}
      action={
        total > 0 ? (
          <Button variant="quiet" dense onClick={() => store.showPage("waiting")}>
            See all
          </Button>
        ) : undefined
      }
    >
      {total === 0 ? (
        <PanelEmpty>Nothing is waiting on you.</PanelEmpty>
      ) : (
        <ul className="divide-y divide-line">
          {shown.map(({ agent, permission }) => (
            <li key={`${agent.id}-${permission.id}`} className="flex items-start gap-3 px-4 py-3">
              <Seal agent={agent} size={24} />
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-[13px] [overflow-wrap:anywhere]">
                  <button className="font-medium underline-offset-2 hover:underline" onClick={() => void store.selectAgent(agent.id)}>
                    {agent.name}
                  </button>{" "}
                  {isJobQuestion(permission.id) ? (
                    "has a job step that asks you"
                  ) : (
                    <>
                      wants to <span className={permission.review ? "" : "font-mono text-[12px]"}>{permission.tool}</span>
                    </>
                  )}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {isJobQuestion(permission.id) ? (
                    <Button dense onClick={() => store.showPage("waiting")}>
                      Answer
                    </Button>
                  ) : permission.review ? (
                    <Button dense onClick={() => openQuestion(agent.id, permission.sessionId, (id, session) => store.selectSession(id, session), (id) => void store.selectAgent(id))}>
                      Review in the chat
                    </Button>
                  ) : (
                    orderedAnswers(permission.options).map(({ option, variant }) => (
                      <Button
                        key={option.id}
                        dense
                        variant={variant}
                        className="max-w-full min-w-0"
                        title={option.label}
                        onClick={onSinglePress(() => void store.answer(agent.id, permission.id, option.id))}
                      >
                        <span className="truncate">{option.label}</span>
                      </Button>
                    ))
                  )}
                </div>
              </div>
            </li>
          ))}
          {chatsShown.map(({ agent, question }) => (
            <li key={`${agent.id}-${question.id}`} className="flex items-start gap-3 px-4 py-3">
              <Seal agent={agent} size={24} />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-ink-3">Asked in a chat · {agent.name}</p>
                <p className="mt-0.5 line-clamp-2 text-[13px] font-medium [overflow-wrap:anywhere]">{question.questions[0]!.question}</p>
                <Button dense className="mt-2" onClick={() => store.showPage("waiting")}>
                  Answer
                </Button>
              </div>
            </li>
          ))}
          {threadsShown.map((thread) => (
            <li key={`${thread.agentId}-${thread.sessionId}`} className="flex items-start gap-3 px-4 py-3">
              {members.filter((agent) => agent.id === thread.agentId).map((agent) => (
                <Seal key={agent.id} agent={agent} size={24} />
              ))}
              <div className="min-w-0 flex-1">
                <button className="line-clamp-2 text-left text-[13px] font-medium underline-offset-2 [overflow-wrap:anywhere] hover:underline" onClick={() => openThread(thread, (id) => void store.selectAgent(id))}>
                  {threadTitle(thread)}
                </button>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {!thread.state.settled && thread.state.detail && <DetailPill detail={thread.state.detail} needsYou />}
                  {!thread.state.settled && thread.state.goOn && <GoOnButton thread={thread} />}
                </div>
              </div>
            </li>
          ))}
          {total > shown.length + chatsShown.length + threadsShown.length + noticesShown.length && (
            <li className="px-4 py-2.5">
              <button className="text-[13px] font-medium text-focus underline-offset-2 hover:underline" onClick={() => store.showPage("waiting")}>
                See all {total} under Waiting on you
              </button>
            </li>
          )}
          {noticesShown.map((notice) => (
            <li key={notice.id} className="px-4 py-3">
              <p className="text-[12px] text-ink-3">From Catervas</p>
              <p className="mt-0.5 line-clamp-2 text-[13px] font-medium [overflow-wrap:anywhere]">{notice.title}</p>
              <Button dense className="mt-2" onClick={() => store.showPage("waiting")}>
                Open
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/**
 * The Pinned card on a workspace's Home: the artifacts that a person or an agent pinned, which the workspace keeps,
 * and links to anywhere, added here and kept in this browser. A pinned one that was deleted drops out of the list.
 */
export function PinnedCard({ group }: { group: GroupView }) {
  const pins = usePins(group);
  // A pinned page that moved to the Context center stays pinned.
  const items = [...artifactsOf(group), ...guidesOf(group)];
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const shown = shownPins(pins, items);
  const good = pinnableUrl(url);
  return (
    <Panel
      title="Pinned"
      icon={<PinIcon size={14} aria-hidden />}
      count={shown.length}
      action={
        !adding ? (
          <Button variant="quiet" dense icon={<Plus size={14} aria-hidden />} onClick={() => setAdding(true)}>
            Pin a link
          </Button>
        ) : undefined
      }
    >
      {shown.length === 0 && !adding && (
        <PanelEmpty>Nothing pinned yet. Choose Pin to Home in the &ldquo;⋯&rdquo; menu of an artifact, or ask an agent to pin it.</PanelEmpty>
      )}
      {shown.length > 0 && (
        <ul>
          {shown.map((pin) => {
            if (pin.kind === "item") {
              const item = items.find((each) => each.id === pin.id)!;
              return (
                <li key={`item-${pin.id}`} className="group/pin flex items-center border-t border-line first:border-t-0">
                  <button onClick={() => store.showItem(group.id, item.id)} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5 text-left hover:bg-hover">
                    <span className={`inline-flex size-6 shrink-0 items-center justify-center`}>
                      <PageMark page={item} size={14} />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px]">{item.name}</span>
                  </button>
                  <UnpinButton name={item.name} onUnpin={() => void store.setPinned(group.id, item.id, false)} />
                </li>
              );
            }
            return (
              <li key={`link-${pin.url}`} className="group/pin flex items-center border-t border-line first:border-t-0">
                <a href={pin.url} target="_blank" rel="noreferrer noopener" className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5 hover:bg-hover">
                  <span className="inline-flex size-6 shrink-0 items-center justify-center text-ink-3">
                    <ExternalLink size={14} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px]">{pin.label}</span>
                    <span className="block truncate text-[12px] text-ink-3">{new URL(pin.url).hostname}</span>
                  </span>
                </a>
                <UnpinButton name={pin.label} onUnpin={() => forgetPin(group.id, pin)} />
              </li>
            );
          })}
        </ul>
      )}
      {adding && (
        <form
          className={`grid gap-2 px-4 py-3 ${shown.length > 0 ? "border-t border-line" : ""}`}
          onSubmit={(event) => {
            event.preventDefault();
            if (!good) return;
            pinLink(group.id, good, label);
            setUrl("");
            setLabel("");
            setAdding(false);
          }}
        >
          <input autoFocus value={url} onChange={(event) => setUrl(event.target.value)} placeholder="Web address, such as catervas.com" aria-label="Web address" className="field h-9" />
          <input value={label} maxLength={60} onChange={(event) => setLabel(event.target.value)} placeholder="Name (optional)" aria-label="Name of the link" className="field h-9" />
          <div className="flex gap-2">
            <Button type="submit" variant="primary" dense disabled={!good}>
              Pin it
            </Button>
            <Button dense variant="quiet" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}

function UnpinButton({ name, onUnpin }: { name: string; onUnpin: () => void }) {
  return (
    <button
      title={`Unpin ${name}`}
      aria-label={`Unpin ${name}`}
      onClick={onUnpin}
      className="mr-2 flex size-8 shrink-0 items-center justify-center rounded-md text-ink-3 opacity-0 transition-opacity group-hover/pin:opacity-100 group-focus-within/pin:opacity-100 hover:bg-hover hover:text-ink [@media(hover:none)]:opacity-100"
    >
      <PinOff size={14} aria-hidden />
    </button>
  );
}
