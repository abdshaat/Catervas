import {
  ArrowLeft,
  Check,
  ChevronDown,
  ExternalLink,
  KeyRound,
  LogIn,
  Mic,
  Monitor,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  Plus,
  Search,
  Settings as SettingsIcon,
  SquarePen,
  Sun,
  Trash2,
  Flag,
  BookOpen,
  UserRound,
  Users,
  Activity as ActivityIcon,
  Share2,
  Palette,
  Repeat,
  Archive,
  ChartNoAxesColumn,
  Stethoscope,
  MessagesSquare,
  X,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import type { HostOffers } from "@catervas/core";
import type { AgentView, HarnessView, SessionView } from "@catervas/daemon";
import { AgentContextMenu, AgentMenuButton, anchorBelow, newChatWith, FloatingMenu, MENU_ITEM, MenuItem, MenuSeparator, useContextMenu } from "./Menu";
import { ArtifactsSymbol, HomeSymbol, LibrarySymbol, ScheduleSymbol, SettledSymbol, WaitingSymbol } from "./placeSymbols";
import { COMMAND_KEY, NewAgent, WorkspaceMark } from "./Rail";
import { NewWorkspaceCard } from "./NewWorkspaceCard";
import { PersonMark } from "./PersonMark";
import { FirstStepsRow } from "./FirstUse";
import { showsMembers } from "./people";
import { agentsOn, looseAgents, placeOf, type Place } from "./space";
import { LOOSE_SPACE, store, useCatervas, type State, type WorkspaceTab } from "./store";
import { openPlace } from "./Shell";
import { setThemeChoice, useThemeChoice, type ThemeChoice } from "./theme";
import { Button, LogoMark, Seal, statusOf } from "./ui";
import { artifactsOf, itemsOf } from "./workspaceItems";
import { changedPages } from "./pageVersions";
import { groupJobCount } from "./overview";
import { conversationPulls, shownPullState, threadOf } from "./threadsLogic";
import { PullRequestSymbol } from "./PullRequestSymbol";
import { UNTITLED } from "./conversationMenu";
import { chooseHistory } from "./conversationSidebarChoice";
import { accountPerson, onThisComputer } from "./catervasAccountLogic";
import type { GlobalSection } from "./globalSettingsLogic";

/**
 * The one sidebar of the dashboard (redesign of 16 December 2026, design system "Catervas dashboard"). It took the
 * place of the dark rail of places, the top bar and the side list beside them. From top to bottom: the workspace
 * switcher, Search and New thread, the places of the workspace, its Agents, and Library, Settings and the person at the
 * foot. Settings put their own parts in this same column, with Back at the top. Since 19 December 2026 (owner) the
 * open agent's conversations stand in a second column to the right of this one (`ConversationSidebar.tsx`) on a
 * screen 1024 px wide or wider; on a narrower one they still hang under the agent's row here.
 */
export function Sidebar({
  space,
  waiting,
  onSearch,
  onHide,
  onShown,
  className = "",
}: {
  /** The workspace on screen, or LOOSE_SPACE for the agents in no workspace. */
  space: string | null;
  /** How many questions, approvals and cards wait on the person in the workspace on screen. */
  waiting: number;
  onSearch: () => void;
  /** Hides the sidebar on a wide screen. */
  onHide: () => void;
  /** Brings the page forward on a phone, where the sidebar covers it. */
  onShown: () => void;
  className?: string;
}) {
  const state = useCatervas();
  const settings = inSettings(state);
  return (
    <nav
      aria-label="Sidebar"
      className={`sidebar h-full w-full shrink-0 flex-col border-r border-line bg-sidebar md:w-[248px] ${className}`}
    >
      {settings ? (
        <SettingsNav space={space} onShown={onShown} />
      ) : (
        <MainNav space={space} waiting={waiting} onSearch={onSearch} onHide={onHide} onShown={onShown} />
      )}
    </nav>
  );
}

/**
 * The places the sidebar lists, top to bottom, in the order of the design: Home, Waiting on you, Settled, Artifacts,
 * Schedule. Artifacts took the place of Pages and Design System, and Settled, the workspace's finished threads, the
 * place of the Board, on 19 December 2026. A place this Catervas does not offer is left out, never greyed, and the
 * places of a workspace show only while one is on screen, so the agents in no workspace keep Home and Waiting on you only.
 */
export function sidebarPlaces(offers: HostOffers, inWorkspace: boolean, keepsPages: boolean): Place[] {
  return [
    "home",
    ...(offers.agents ? (["waiting"] as const) : []),
    ...(offers.agents && inWorkspace ? (["settled"] as const) : []),
    ...(inWorkspace && keepsPages ? (["artifacts"] as const) : []),
    ...(inWorkspace && offers.jobs ? (["jobs"] as const) : []),
  ];
}

/** The tabs of a workspace that are parts of Settings in the sidebar, not places of their own. */
export const SETTINGS_TABS: WorkspaceTab[] = ["settings", "goal", "context", "activity", "members", "access"];

/** Whether the screen is a part of Settings, so that the sidebar lists the parts of Settings. */
export function inSettings(state: Pick<State, "page" | "workspaceTab">): boolean {
  return (
    state.page === "settings" ||
    state.page === "voice" ||
    state.page === "discord" ||
    (state.page === "groups" && SETTINGS_TABS.includes(state.workspaceTab as WorkspaceTab))
  );
}

/** One row of the sidebar: a symbol, a name, and at its right end a count or a dot. */
function SideRow({
  icon,
  label,
  active = false,
  onClick,
  end,
  title,
  indent = false,
  className = "",
}: {
  icon?: ReactNode;
  label: ReactNode;
  active?: boolean;
  onClick: () => void;
  end?: ReactNode;
  title?: string;
  indent?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-current={active ? "page" : undefined}
      className={`side-row ${indent ? "side-row-sub" : ""} ${active ? "side-row-on" : ""} ${className}`}
    >
      {icon && <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>}
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      {end}
    </button>
  );
}

/** The pink count of what waits on the person. */
function WaitCount({ count, label }: { count: number; label: string }) {
  return (
    <span className="side-count tabular" title={label}>
      {count}
      <span className="sr-only"> {label}</span>
    </span>
  );
}

function MainNav({
  space,
  waiting,
  onSearch,
  onHide,
  onShown,
}: {
  space: string | null;
  waiting: number;
  onSearch: () => void;
  onHide: () => void;
  onShown: () => void;
}) {
  const state = useCatervas();
  const { offers, groups, agents, harnesses, containers, page, selectedAgentId } = state;
  const group = space !== null && space !== LOOSE_SPACE ? groups.find((each) => each.id === space) : undefined;
  const here = placeOf(state);
  // The pages and the design systems of the workspace. The sidebar lists none of them (owner, 20 December 2026): each
  // opens from the Artifacts place, and the Artifacts row stays lit while one of them, or the Deleted list, is open.
  const items = group ? artifactsOf(group) : [];
  const members = agentsOn(space, agents, groups);
  const go = (place: Place) => {
    openPlace(place, space);
    onShown();
  };
  const onTab = (tab: WorkspaceTab) => page === "groups" && state.workspaceTab === tab && state.selectedGroupId === group?.id;
  // An open page or design system, and the Deleted list, belong to the Artifacts place.
  const inArtifacts =
    onTab("artifacts") ||
    onTab("design-system") ||
    (group !== undefined && ((page === "deleted" && state.selectedGroupId === group.id) || (page === "item" && state.selectedItem?.groupId === group.id && items.some((each) => each.id === state.selectedItem?.itemId))));
  const jobs = group ? groupJobCount(state.jobStatuses, group.id) : 0;
  const changed = changedPages(items);
  const places = sidebarPlaces(offers, group !== undefined, group !== undefined && itemsOf(group) !== null);
  const canChat = (agent: AgentView) => !agent.jobsOnly && agent.retired === undefined;
  const firstAgent = members.find(canChat);
  const chatAgent = (page === "agents" && members.find((agent) => agent.id === selectedAgentId && canChat(agent))) || firstAgent;
  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-1 px-2 pt-1">
        <WorkspaceSwitcher space={space} />
        <button type="button" className="side-icon max-md:hidden" title={`Hide the sidebar (${COMMAND_KEY.replace("K", "\\")})`} aria-label="Hide the sidebar" onClick={onHide}>
          <PanelLeftClose size={16} aria-hidden />
        </button>
        <button type="button" className="side-icon md:hidden" title="Close" aria-label="Show the page" onClick={onShown}>
          <X size={16} aria-hidden />
        </button>
      </div>
      <div className="flex shrink-0 gap-1 px-2 pb-2">
        <button type="button" onClick={onSearch} aria-keyshortcuts="Control+K Meta+K" className="side-search" title={`Search (${COMMAND_KEY})`}>
          <Search size={15} aria-hidden />
          <span className="flex-1 text-left">Search</span>
          <kbd className="side-kbd max-md:hidden">{COMMAND_KEY}</kbd>
        </button>
        {offers.agents && chatAgent && (
          <button
            type="button"
            className="side-new"
            title={`New thread with ${chatAgent.name}`}
            aria-label={`New thread with ${chatAgent.name}`}
            onClick={() => {
              newChatWith(chatAgent);
              onShown();
            }}
          >
            <SquarePen size={15} aria-hidden />
          </button>
        )}
      </div>
      <div className="side-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <ul aria-label="Places" className="space-y-px">
          <li>
            <SideRow icon={<HomeSymbol size={16} />} label="Home" active={here === "home" && page !== "item" && page !== "deleted" && page !== "agents"} onClick={() => go("home")} />
          </li>
          {places.includes("waiting") && (
            <li>
              <SideRow
                icon={<WaitingSymbol size={16} />}
                label="Waiting on you"
                active={here === "waiting"}
                onClick={() => go("waiting")}
                end={waiting > 0 ? <WaitCount count={waiting} label="waiting on you" /> : undefined}
              />
            </li>
          )}
          {group && places.includes("settled") && (
            <li>
              <SideRow icon={<SettledSymbol size={16} />} label="Settled" active={onTab("settled")} onClick={() => go("settled")} />
            </li>
          )}
          {group && places.includes("artifacts") && (
            <li>
              <div className={`side-row group/pages pr-1 ${inArtifacts ? "side-row-on" : ""}`}>
                <button type="button" onClick={() => go("artifacts")} aria-current={inArtifacts ? "page" : undefined} className="flex min-w-0 flex-1 items-center gap-2 self-stretch text-left">
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    <ArtifactsSymbol size={16} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">Artifacts</span>
                </button>
                {changed.length > 0 && (
                  // Pages that someone else changed since the person last looked: pressing the dot opens the Artifacts
                  // place, where each of them has its own blue dot.
                  <button
                    type="button"
                    className="side-mini"
                    title={`${changed.length} ${changed.length === 1 ? "page" : "pages"} changed since you last looked. Show them.`}
                    aria-label={`${changed.length} ${changed.length === 1 ? "page" : "pages"} changed since you last looked. Show them.`}
                    onClick={() => go("artifacts")}
                  >
                    <span aria-hidden className="size-2 rounded-full bg-changed" />
                  </button>
                )}
                <button
                  type="button"
                  className="side-mini opacity-0 group-hover/pages:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                  title="New page"
                  aria-label="New page"
                  onClick={() => {
                    void store.createItem(group.id, "page", "Untitled");
                    onShown();
                  }}
                >
                  <Plus size={14} aria-hidden />
                </button>
              </div>
            </li>
          )}
          {group && places.includes("jobs") && (
            <li>
              <SideRow
                icon={<ScheduleSymbol size={16} />}
                label="Schedule"
                active={onTab("jobs")}
                onClick={() => go("jobs")}
                end={jobs > 0 ? <span className="tabular text-[12px] text-ink-3">{jobs}</span> : undefined}
              />
            </li>
          )}
        </ul>
        {offers.agents && (space !== null || members.length > 0) && (
          <div className="mt-4">
            <div className="flex h-7 items-center justify-between pr-1 pl-2 text-[12px] font-semibold text-ink-3">
              <button type="button" className="rounded-md hover:text-ink" onClick={() => go("agents")}>
                Agents
              </button>
              {group && <NewAgent variant="row" agentOnly group={group} harnesses={harnesses} containers={containers} />}
            </div>
            <ul aria-label="Agents" className="space-y-px">
              {members.map((agent) => (
                <AgentRow key={agent.id} agent={agent} open={page === "agents" && agent.id === selectedAgentId} onShown={onShown} />
              ))}
              {members.length === 0 && <li className="px-2 py-1 text-[12px] text-ink-3">No agents yet</li>}
            </ul>
          </div>
        )}
      </div>
      <Foot space={space} harnesses={harnesses} onShown={onShown} />
    </>
  );
}

/** How many of an agent's conversations show under it before "Show all". */
const CONVERSATIONS_SHOWN = 5;

/**
 * An agent in the sidebar. While it is open, its conversations show in the second sidebar on a wide screen, and under
 * its row on a narrower one (below 1024 px), where there is no room for the second sidebar.
 */
function AgentRow({ agent, open, onShown }: { agent: AgentView; open: boolean; onShown: () => void }) {
  const { sessions, selectedSession, agentTab } = useCatervas();
  const status = statusOf(agent);
  const context = useContextMenu();
  const [all, setAll] = useState(false);
  const asks = agent.pendingPermissions.length + (agent.chatQuestions?.length ?? 0);
  const stopped = agent.state === "stopped" || agent.state === "error";
  const list = open && !agent.jobsOnly ? [...(sessions[agent.id] ?? [])].sort((a, b) => lastActive(b) - lastActive(a)) : [];
  const shown = all ? list : list.slice(0, CONVERSATIONS_SHOWN);
  const current = selectedSession[agent.id] ?? null;
  return (
    <li>
      {/* On a wide screen the open agent's row always takes the Active grey, because its conversations are in the
          second sidebar. On a narrower one the open conversation under it takes the grey instead. */}
      <div
        onContextMenu={context.onContextMenu}
        className={`side-row group/agent pr-1 ${open ? (list.length === 0 || agentTab !== "chat" ? "side-row-on" : "side-row-on-wide") : ""}`}
      >
        <button
          type="button"
          aria-current={open ? "page" : undefined}
          title={`${agent.name} · ${status.label}`}
          onClick={() => {
            void store.selectAgent(agent.id);
            // A press on the agent brings its conversations back after the person hid them.
            chooseHistory(true);
            onShown();
          }}
          className="flex min-w-0 flex-1 items-center gap-2 self-stretch text-left"
        >
          <Seal agent={agent} size={18} />
          <span className={`min-w-0 flex-1 truncate ${stopped ? "text-ink-3" : ""}`}>{agent.name}</span>
          <span className="sr-only">{status.label}</span>
        </button>
        {/* New thread and the menu show while the pointer or the keyboard is on the row, and always on a touch screen. */}
        <span className="hidden gap-0.5 group-focus-within/agent:flex group-hover/agent:flex [@media(hover:none)]:flex">
          {!agent.jobsOnly && (
            <button
              type="button"
              aria-label={`New thread with ${agent.name}`}
              title="New thread"
              onClick={() => {
                newChatWith(agent);
                onShown();
              }}
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-hover hover:text-ink max-sm:size-9 pointer-coarse:size-11"
            >
              <SquarePen size={14} aria-hidden />
            </button>
          )}
          <AgentMenuButton agent={agent} />
        </span>
        {asks > 0 ? (
          <WaitCount count={asks} label={asks === 1 ? "question waits on you" : "questions wait on you"} />
        ) : status.tone === "work" || status.pulse ? (
          <span aria-hidden className="side-beat" title={status.label} />
        ) : null}
      </div>
      {context.at && <AgentContextMenu agent={agent} at={context.at} onClose={context.close} />}
      {shown.length > 0 && (
        <ul aria-label={`Conversations with ${agent.name}`} className="side-tree unfold lg:hidden">
          {shown.map((session) => (
            <ConversationSideRow
              key={session.id}
              agent={agent}
              session={session}
              active={agentTab === "chat" && session.id === current}
              onShown={onShown}
            />
          ))}
          {list.length > CONVERSATIONS_SHOWN && (
            <li>
              <SideRow indent className="text-ink-3" label={all ? "Show fewer" : "All conversations"} onClick={() => setAll(!all)} />
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

function ConversationPulls({ agent, session }: { agent: AgentView; session: SessionView }) {
  const { threads } = useCatervas();
  const thread = threadOf(agent.group ? threads[agent.group.id] : undefined, agent.id, session.id);
  const pulls = conversationPulls(thread, session.pullRequest);
  const opener = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const first = pulls[0];
  if (!first) return null;
  const label = (pull: typeof first) => `${pull.url.split("/").slice(3, 5).join("/")} #${pull.number} · ${pull.state}`;
  const style = "inline-flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-[12px] text-ink-2 hover:bg-active hover:text-ink";
  if (pulls.length === 1) {
    return (
      <a className={style} href={first.url} target="_blank" rel="noopener noreferrer" title={label(first)} aria-label={`Pull request ${label(first)}`}>
        <PullRequestSymbol state={first.state} size={14} />#{first.number}
      </a>
    );
  }
  const name = `${pulls.length} pull requests for ${session.title ?? UNTITLED}`;
  return (
    <>
      <button ref={opener} type="button" className={style} aria-label={name} title={name} aria-haspopup="menu" aria-expanded={!!at}
        onClick={() => setAt(at ? null : anchorBelow(opener.current, 260))}>
        <PullRequestSymbol state={shownPullState(pulls)} size={14} />{pulls.length}
      </button>
      {at && (
        <FloatingMenu at={at} label={name} width={260} opener={opener} onClose={(focus) => { setAt(null); if (focus) opener.current?.focus(); }}>
          {pulls.map(pull => (
            <a key={pull.url} role="menuitem" tabIndex={-1} className={MENU_ITEM} href={pull.url} target="_blank" rel="noopener noreferrer"
              title={label(pull)} onClick={() => setAt(null)}>
              <PullRequestSymbol state={pull.state} size={14} />
              <span className="truncate">{label(pull)}</span>
            </a>
          ))}
        </FloatingMenu>
      )}
    </>
  );
}

/**
 * A conversation under its agent in the sidebar, or in the second sidebar (`nested` false), where its row is as tall
 * as the sidebar's own rows. The "⋯" button shows when the pointer or the keyboard is on the row
 * (always on a touch screen) and opens a menu with Delete. Delete asks first, inside the menu, because the menu is drawn
 * apart from the row and stays when the pointer leaves the row.
 */
export function ConversationSideRow({
  agent,
  session,
  active,
  onShown,
  nested = true,
  label,
}: {
  agent: AgentView;
  session: SessionView;
  active: boolean;
  onShown: () => void;
  nested?: boolean;
  /** Shown in place of the title, such as "Round 3" under the loop's newest round. The title stays as its tooltip. */
  label?: string;
}) {
  const title = session.title ?? UNTITLED;
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = (refocus: boolean) => {
    setAt(null);
    setAsking(false);
    if (refocus) opener.current?.focus();
  };
  return (
    <li>
      <div className={`side-row ${nested ? "side-row-sub" : ""} group/conv pr-1 ${active ? "side-row-on" : ""} ${at ? "bg-hover" : ""}`}>
        <button
          type="button"
          title={title}
          aria-current={active ? "page" : undefined}
          onClick={() => {
            store.selectSession(agent.id, session.id);
            store.showAgentTab("chat");
            onShown();
          }}
          className="flex min-w-0 flex-1 items-center self-stretch text-left"
        >
          <span className="min-w-0 flex-1 truncate">{label ?? title}</span>
        </button>
        <ConversationPulls agent={agent} session={session} />
        <span className={`${at ? "flex" : "hidden"} group-focus-within/conv:flex group-hover/conv:flex [@media(hover:none)]:flex`}>
          <button
            ref={opener}
            type="button"
            aria-label={`More for “${title}”`}
            title="More"
            aria-haspopup="menu"
            aria-expanded={at !== null}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-active hover:text-ink"
            onClick={(event) => {
              event.stopPropagation();
              if (at) return close(false);
              setAt(anchorBelow(opener.current, 240));
            }}
          >
            <MoreHorizontal size={15} aria-hidden />
          </button>
        </span>
        {session.status === "working" ? (
          <span aria-hidden className="side-beat" />
        ) : session.status === "waiting" ? (
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-wait" />
        ) : null}
      </div>
      {at && (
        <FloatingMenu at={at} label={`More for “${title}”`} width={240} onClose={close} opener={opener}>
          {asking ? (
            <div
              role="group"
              aria-label={`Delete “${title}”`}
              className="space-y-1.5 px-2 py-1.5"
              onKeyDown={(event) => {
                // Escape takes back the question first; the menu stays open.
                if (event.key !== "Escape") return;
                event.stopPropagation();
                setAsking(false);
              }}
            >
              <p className="text-[12px] text-ink-2">
                Delete “<span className="break-words">{title}</span>” and everything said in it?
              </p>
              <div className="flex justify-end gap-1.5">
                <Button variant="quiet" dense onClick={() => setAsking(false)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  dense
                  autoFocus
                  onClick={() => {
                    // The row goes away with the conversation, so nothing takes the keyboard back.
                    close(false);
                    void store.deleteSession(agent.id, session.id);
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
          ) : (
            <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => setAsking(true)}>
              Delete…
            </MenuItem>
          )}
        </FloatingMenu>
      )}
    </li>
  );
}

function lastActive(session: SessionView): number {
  return session.lastActiveAt ?? session.createdAt;
}

/** Catervas Skills & Connectors, Settings and the person, at the foot of the sidebar. */
function Foot({ space, onShown }: { space: string | null; harnesses: HarnessView[]; onShown: () => void }) {
  const { offers, page, groups } = useCatervas();
  const group = space !== null && space !== LOOSE_SPACE ? groups.find((each) => each.id === space) : undefined;
  return (
    <div className="shrink-0 space-y-px border-t border-line px-2 pt-2 pb-2">
      <FirstStepsRow className="side-row" onShown={onShown} />
      {(offers.shelf || offers.agents) && (
        <SideRow
          icon={<LibrarySymbol size={16} />}
          label="Catervas Skills & Connectors"
          active={page === "library"}
          onClick={() => {
            store.showPage("library");
            onShown();
          }}
        />
      )}
      {(offers.settings || group) && (
        <SideRow
          icon={<SettingsIcon size={15} aria-hidden className="text-ink-3" />}
          label="Settings"
          onClick={() => {
            if (group) store.showGroup(group.id, "settings");
            else store.showGlobalSettings();
            onShown();
          }}
        />
      )}
      <PersonRow />
    </div>
  );
}

const THEMES: { id: ThemeChoice; label: string; icon: ReactNode }[] = [
  { id: "light", label: "Light", icon: <Sun size={14} aria-hidden /> },
  { id: "dark", label: "Dark", icon: <Moon size={14} aria-hidden /> },
  { id: "system", label: "Match my computer", icon: <Monitor size={14} aria-hidden /> },
];

/** The person at the foot of the sidebar: their Catervas account or the offer of one, with a menu of the account, the theme and voice typing. */
function PersonRow() {
  const { me, offers, account } = useCatervas();
  const theme = useThemeChoice();
  const opener = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const close = (refocus: boolean) => {
    setAt(null);
    if (refocus) opener.current?.focus();
  };
  const person = accountPerson(me, account, onThisComputer());
  const opensTheMenuUp = { person: 206, account: 284, "sign-in": 286 }[person.state];
  return (
    <>
      <button
        ref={opener}
        type="button"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        className="side-me"
        onClick={() => {
          if (at) return close(false);
          const box = opener.current?.getBoundingClientRect();
          // The menu rises above the row, because the row sits at the foot of the screen.
          setAt(box ? { left: box.left, top: Math.max(8, box.top - opensTheMenuUp) } : anchorBelow(opener.current, 240));
        }}
      >
        {person.state === "sign-in" ? (
          <span aria-hidden className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-dashed border-line-strong text-ink-3">
            <UserRound size={13} />
          </span>
        ) : (
          <PersonMark personId={person.state === "account" ? (account?.email ?? person.name) : (me?.personId ?? "you")} name={person.name} size={24} />
        )}
        <span className="min-w-0 flex-1 text-left">
          <span className="block truncate text-[13px] leading-tight font-medium">{person.name}</span>
          {person.detail && <span className="block truncate text-[11.5px] leading-tight text-ink-3">{person.detail}</span>}
        </span>
        <MoreHorizontal size={15} aria-hidden className="shrink-0 text-ink-3" />
      </button>
      {at && (
        <FloatingMenu at={at} label="You" width={240} onClose={close} opener={opener}>
          {person.state === "sign-in" && (
            <>
              <button
                role="menuitem"
                tabIndex={-1}
                className={MENU_ITEM}
                onClick={() => {
                  close(true);
                  void store.signInAccount();
                }}
              >
                <LogIn size={14} aria-hidden className="text-ink-3" />
                <span className="flex-1">Sign in or create an account</span>
              </button>
              <p className="px-2.5 pb-1.5 text-[12px] leading-snug text-ink-3">Optional. Your agents work without one.</p>
              <MenuSeparator />
            </>
          )}
          {person.state === "account" && (
            <>
              {account?.page && (
                <a role="menuitem" tabIndex={-1} className={MENU_ITEM} href={account.page} target="_blank" rel="noreferrer" onClick={() => close(true)}>
                  <UserRound size={14} aria-hidden className="text-ink-3" />
                  <span className="flex-1">Your account</span>
                  <ExternalLink size={12} aria-hidden className="text-ink-3" />
                </a>
              )}
              <button
                role="menuitem"
                tabIndex={-1}
                className={MENU_ITEM}
                onClick={() => {
                  close(false);
                  store.showGlobalSettings("accounts");
                }}
              >
                <SettingsIcon size={14} aria-hidden className="text-ink-3" />
                Account settings
              </button>
              <MenuSeparator />
            </>
          )}
          <p className="px-2.5 pt-1.5 pb-1 text-[12px] font-medium text-ink-3">Theme</p>
          {THEMES.map((each) => (
            <button
              key={each.id}
              role="menuitemradio"
              aria-checked={theme === each.id}
              tabIndex={-1}
              className={MENU_ITEM}
              onClick={() => {
                setThemeChoice(each.id);
                close(true);
              }}
            >
              <span className="text-ink-3">{each.icon}</span>
              <span className="flex-1">{each.label}</span>
              {theme === each.id && <Check size={14} aria-hidden />}
            </button>
          ))}
          {offers.voice && <MenuSeparator />}
          {offers.voice && (
            <button
              role="menuitem"
              tabIndex={-1}
              className={MENU_ITEM}
              onClick={() => {
                close(false);
                store.showPage("voice");
              }}
            >
              <Mic size={14} aria-hidden className="text-ink-3" />
              Voice typing
            </button>
          )}
        </FloatingMenu>
      )}
    </>
  );
}

/** How many questions wait for the person among these agents. */
function asking(agents: AgentView[]): number {
  return agents.reduce((total, agent) => total + agent.pendingPermissions.length + (agent.chatQuestions?.length ?? 0), 0);
}

/** The top of the sidebar: which workspace is on screen, and its menu of the others. */
export function WorkspaceSwitcher({ space }: { space: string | null }) {
  const { groups, agents, offers } = useCatervas();
  const opener = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [find, setFind] = useState("");
  // Whether the New workspace card is open. It lies over the page, outside the menu, which closes when it opens.
  const [making, setMaking] = useState(false);
  const loose = looseAgents(agents, groups);
  const group = groups.find((each) => each.id === space);
  const name = group ? group.name : space === LOOSE_SPACE ? "Agents in no workspace" : "Catervas";
  // A question waiting in another workspace shows on the switcher, so nothing is missed while looking elsewhere.
  const elsewhere =
    groups.filter((each) => each.id !== space).reduce((total, each) => total + asking(agents.filter((agent) => each.members.includes(agent.id))), 0) +
    (space === LOOSE_SPACE ? 0 : asking(loose));
  const close = (refocus: boolean) => {
    setAt(null);
    setFind("");
    if (refocus) opener.current?.focus();
  };
  const matches = (text: string) => text.toLowerCase().includes(find.trim().toLowerCase());
  const shownGroups = groups.filter((each) => matches(each.name));
  const shownLoose = loose.filter((agent) => matches(agent.name));
  return (
    <>
      <button
        ref={opener}
        type="button"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-label={`${name}. Switch workspace`}
        onClick={() => (at ? close(false) : setAt(anchorBelow(opener.current, 300)))}
        className={`relative flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-[14px] font-semibold tracking-[-0.01em] transition-colors ${at ? "bg-active" : "hover:bg-hover"}`}
      >
        {group ? (
          <WorkspaceMark name={group.name} logo={group.logo} colour={group.colour} size={20} />
        ) : space === LOOSE_SPACE ? (
          <span aria-hidden className="inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] border border-line-mid bg-active text-[11px] text-ink-3">
            –
          </span>
        ) : (
          <LogoMark size={18} />
        )}
        <span className="min-w-0 truncate text-left">{name}</span>
        <ChevronDown size={14} aria-hidden className={`shrink-0 text-ink-3 transition-transform ${at ? "rotate-180" : ""}`} />
        {elsewhere > 0 && (
          <span className="badge-in ml-auto size-2 shrink-0 rounded-full bg-wait" title={`${elsewhere} waiting in other workspaces`}>
            <span className="sr-only">{elsewhere} waiting in other workspaces</span>
          </span>
        )}
      </button>
      {at && (
        <FloatingMenu at={at} label="Workspaces" width={300} onClose={close} opener={opener}>
          {groups.length + loose.length > 6 && (
            <div className="p-1.5">
              <input value={find} onChange={(event) => setFind(event.target.value)} placeholder="Find a workspace" aria-label="Find a workspace" className="field h-8 w-full" />
            </div>
          )}
          {shownGroups.length > 0 && <p className="px-2.5 pt-1.5 pb-1 text-[12px] font-medium text-ink-3">Workspaces</p>}
          {shownGroups.map((each) => {
            const waitingHere = asking(agents.filter((agent) => each.members.includes(agent.id)));
            return (
              <button
                key={each.id}
                role="menuitem"
                tabIndex={-1}
                className={`${MENU_ITEM} ${each.id === space ? "bg-active" : ""}`}
                onClick={() => {
                  close(false);
                  store.openSpace(each.id);
                }}
              >
                <WorkspaceMark name={each.name} logo={each.logo} colour={each.colour} size={20} />
                <span className="min-w-0 flex-1 truncate">{each.name}</span>
                {waitingHere > 0 && <span className="side-count tabular">{waitingHere}</span>}
                {each.id === space && <Check size={14} aria-hidden className="shrink-0" />}
              </button>
            );
          })}
          {loose.length > 0 && shownLoose.length > 0 && (
            <button
              role="menuitem"
              tabIndex={-1}
              className={`${MENU_ITEM} ${space === LOOSE_SPACE ? "bg-active" : ""}`}
              onClick={() => {
                close(false);
                store.openSpace(LOOSE_SPACE);
              }}
            >
              <span aria-hidden className="inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] border border-line-mid bg-active text-[11px] text-ink-3">
                –
              </span>
              <span className="min-w-0 flex-1 truncate">Agents in no workspace</span>
              {space === LOOSE_SPACE && <Check size={14} aria-hidden className="shrink-0" />}
            </button>
          )}
          {shownGroups.length === 0 && shownLoose.length === 0 && <p className="px-2.5 py-2 text-[13px] text-ink-3">Nothing has that name.</p>}
          <MenuSeparator />
          <button
            role="menuitem"
            tabIndex={-1}
            className={MENU_ITEM}
            onClick={() => {
              close(false);
              setMaking(true);
            }}
          >
            <Plus size={15} aria-hidden className="text-ink-3" />
            New workspace
          </button>
          {group && (
            <button
              role="menuitem"
              tabIndex={-1}
              className={MENU_ITEM}
              onClick={() => {
                close(false);
                store.showGroup(group.id, "settings");
              }}
            >
              <SettingsIcon size={15} aria-hidden className="text-ink-3" />
              Workspace settings
            </button>
          )}
        </FloatingMenu>
      )}
      {making && (
        <NewWorkspaceCard
          onClose={() => {
            setMaking(false);
            opener.current?.focus();
          }}
        />
      )}
    </>
  );
}

const GLOBAL_PARTS: { id: GlobalSection; label: string; icon: ReactNode }[] = [
  { id: "appearance", label: "Appearance", icon: <Palette size={15} aria-hidden /> },
  { id: "accounts", label: "Accounts", icon: <KeyRound size={15} aria-hidden /> },
  { id: "usage", label: "Usage", icon: <ChartNoAxesColumn size={15} aria-hidden /> },
  { id: "loops", label: "Loops", icon: <Repeat size={15} aria-hidden /> },
  { id: "backups", label: "Backups", icon: <Archive size={15} aria-hidden /> },
  { id: "check", label: "Setup check", icon: <Stethoscope size={15} aria-hidden /> },
];

/**
 * The parts of Settings, in the sidebar's place while Settings are open, as in Linear: the workspace's own parts,
 * which were tabs of its page until the redesign, then the parts of this Catervas.
 */
function SettingsNav({ space, onShown }: { space: string | null; onShown: () => void }) {
  const state = useCatervas();
  const { offers, groups, page, workspaceTab, globalSection, people, me } = state;
  const group = space !== null && space !== LOOSE_SPACE ? groups.find((each) => each.id === space) : undefined;
  const onTab = (tab: WorkspaceTab) => page === "groups" && workspaceTab === tab;
  const tab = (id: WorkspaceTab) => () => {
    if (group) store.showGroup(group.id, id);
    onShown();
  };
  const parts: { id: WorkspaceTab; label: string; icon: ReactNode }[] = group
    ? [
        { id: "settings", label: "General", icon: <SettingsIcon size={15} aria-hidden /> },
        ...(offers.agents ? [{ id: "goal" as const, label: "Goal", icon: <Flag size={15} aria-hidden /> }] : []),
        { id: "context", label: "Context", icon: <BookOpen size={15} aria-hidden /> },
        ...(showsMembers(people[group.id], me) ? [{ id: "members" as const, label: "Members", icon: <Users size={15} aria-hidden /> }] : []),
        ...(offers.shelf ? [{ id: "access" as const, label: "Shared access", icon: <Share2 size={15} aria-hidden /> }] : []),
        ...(offers.activity && offers.agents ? [{ id: "activity" as const, label: "Activity", icon: <ActivityIcon size={15} aria-hidden /> }] : []),
      ]
    : [];
  return (
    <>
      <div className="flex h-12 shrink-0 items-center px-2 pt-1">
        <SideRow
          icon={<ArrowLeft size={15} aria-hidden className="text-ink-3" />}
          label={group ? `Back to ${group.name}` : "Back"}
          className="text-ink-3"
          onClick={() => {
            openPlace("home", space);
            onShown();
          }}
        />
      </div>
      <div className="side-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {group && (
          <>
            <p className="side-heading">{group.name}</p>
            <ul className="space-y-px">
              {parts.map((each) => (
                <li key={each.id}>
                  <SideRow icon={<span className="text-ink-3">{each.icon}</span>} label={each.label} active={onTab(each.id)} onClick={tab(each.id)} />
                </li>
              ))}
            </ul>
          </>
        )}
        {(offers.settings || offers.voice || offers.discord) && (
          <>
            <p className="side-heading">Catervas</p>
            <ul className="space-y-px">
              {offers.settings &&
                GLOBAL_PARTS.filter((each) => each.id !== "loops" || offers.loops).map((each) => (
                  <li key={each.id}>
                    <SideRow
                      icon={<span className="text-ink-3">{each.icon}</span>}
                      label={each.label}
                      active={page === "settings" && globalSection === each.id}
                      onClick={() => {
                        store.showGlobalSettings(each.id);
                        onShown();
                      }}
                    />
                  </li>
                ))}
              {offers.voice && (
                <li>
                  <SideRow
                    icon={<Mic size={15} aria-hidden className="text-ink-3" />}
                    label="Voice typing"
                    active={page === "voice"}
                    onClick={() => {
                      store.showPage("voice");
                      onShown();
                    }}
                  />
                </li>
              )}
              {offers.discord && (
                <li>
                  <SideRow
                    icon={<MessagesSquare size={15} aria-hidden className="text-ink-3" />}
                    label="Discord"
                    active={page === "discord"}
                    onClick={() => {
                      store.showPage("discord");
                      onShown();
                    }}
                  />
                </li>
              )}
            </ul>
          </>
        )}
      </div>
      <div className="shrink-0 border-t border-line px-2 pt-2 pb-2">
        <PersonRow />
      </div>
    </>
  );
}

/** The button that brings a hidden sidebar back, at the top left of the page. */
export function ShowSidebarButton({ onShow }: { onShow: () => void }) {
  return (
    <button
      type="button"
      onClick={onShow}
      className="side-icon fixed top-2.5 left-2.5 z-30 bg-canvas max-md:hidden"
      title={`Show the sidebar (${COMMAND_KEY.replace("K", "\\")})`}
      aria-label="Show the sidebar"
    >
      <PanelLeftClose size={16} aria-hidden className="rotate-180" />
    </button>
  );
}
