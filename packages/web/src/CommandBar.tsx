import { FileText, MessageSquare, MessagesSquare, Moon, Play, Search, Settings as SettingsIcon, Settings2, Square, Sun, Layers, Mic, RotateCw } from "lucide-react";
import type { PageTextHit } from "@catervas/daemon";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { itemHits, matchesQuery, type ItemSection } from "./itemSearch";
import { PageMark } from "./PageMark";
import { WorkspaceMark } from "./Rail";
import { hitLine, hitsToList, useMessageHits } from "./messageSearch";
import { store, useCatervas } from "./store";
import { setThemeChoice, useThemeChoice } from "./theme";
import { Seal, StatusDot, statusOf } from "./ui";
import { artifactsOf } from "./workspaceItems";
import { openDirectory } from "./Directory";
import { ArtifactsSymbol, DesignSystemSymbol, HomeSymbol, LibrarySymbol, WaitingSymbol } from "./placeSymbols";
import { commandRank, commandScope, newThingTitle, PAGE_TEXT_MIN_LETTERS, pagesFoundInside } from "./commandActions";
import { openPlace } from "./Shell";
import { agentsOn, LOOSE_SPACE } from "./space";

interface Entry {
  id: string;
  label: string;
  /** Words that find it besides its label, such as its workspace's name. */
  also?: string;
  /** Where it is, shown quietly after the label. */
  where?: string;
  icon: ReactNode;
  section: "Go to" | "Agents" | "Workspaces" | ItemSection | "Threads" | "Actions";
  /** Shown only once something has been typed, so the empty list stays short. */
  onlyWhenSearching?: boolean;
  /** True for an action that makes something new from the words typed, which comes after everything found. */
  makesNew?: boolean;
  run: () => void;
}

const SECTIONS: Entry["section"][] = ["Agents", "Go to", "Workspaces", "Artifacts", "Threads", "Actions"];

/** How long a closed bar keeps its list: a little longer than its way out in styles.css. */
const LEAVE_MS = 200;

/** The command bar: type to go to any screen, agent, workspace or page, or to start and stop agents. */
export function CommandBar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  /** The entry chosen with the arrows or the pointer, or null while the first one stands ready. */
  const [active, setActive] = useState<number | null>(null);
  const state = useCatervas();
  const theme = useThemeChoice();
  // What the bar searches: only the workspace on screen, or only the agents in no workspace (owner, 20 December 2026).
  // `here` is the workspace it acts in, for its threads, the text of its pages and New page.
  const scope = commandScope(state);
  const here = scope.kind === "workspace" ? scope.groupId : null;
  const space = scope.kind === "workspace" ? scope.groupId : scope.kind === "loose" ? LOOSE_SPACE : null;
  const hereName = here === null ? undefined : state.groups.find((group) => group.id === here)?.name;
  // The workspace's pages whose text holds the words, read from Catervas a moment after the typing stops.
  const [pageHits, setPageHits] = useState<{ words: string; pages: PageTextHit[] }>({ words: "", pages: [] });
  useEffect(() => {
    const words = query.trim();
    if (!open || here === null || words.length < 2) {
      setPageHits({ words: "", pages: [] });
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      // The text of every page is read for this search, so it waits for a third letter, which most pages do not
      // all hold.
      if (words.length >= PAGE_TEXT_MIN_LETTERS) {
        void store.searchPageText(here, words).then((pages) => {
          if (current) setPageHits({ words, pages });
        });
      } else setPageHits({ words: "", pages: [] });
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [open, query, here]);

  // And the threads whose messages hold them.
  const inside = useMessageHits(open && here !== null ? { groupId: here } : null, query);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      setQuery("");
      setActive(null);
      element.showModal();
    } else if (!open && element.open) element.close();
  }, [open]);

  // A closed bar lists nothing. A workspace can hold thousands of entries, and each change in Catervas worked them all
  // out again for a bar nobody saw. The list stays until the bar has faded out, so that it does not shrink on its way.
  const [gone, setGone] = useState(!open);
  useEffect(() => {
    if (open) return setGone(false);
    const timer = setTimeout(() => setGone(true), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [open]);
  const empty = gone && !open;

  const entries = useMemo<Entry[]>(() => {
    const list: Entry[] = [];
    if (empty) return list;
    // Inside a workspace only its own agents and its own artifacts are searched; another workspace's never show.
    const shownAgents = space === null ? state.agents : agentsOn(space, state.agents, state.groups);
    const shownGroups = scope.kind === "all" ? state.groups : state.groups.filter((group) => group.id === here);
    const waitingFirst = [...shownAgents].sort(
      (a, b) => b.pendingPermissions.length - a.pendingPermissions.length,
    );
    for (const agent of waitingFirst) {
      list.push({
        id: `agent-${agent.id}`,
        label: agent.name,
        // Every agent listed is in the workspace on screen, so its workspace is named only when all are listed.
        also: scope.kind === "all" ? agent.group?.name : undefined,
        where: scope.kind === "all" ? agent.group?.name : undefined,
        icon: <Seal agent={agent} size={18} />,
        section: "Agents",
        run: () => void store.selectAgent(agent.id),
      });
      const running = agent.state === "running";
      // An agent that is starting or stopping is offered neither, until it has finished.
      const changing = ["starting", "stopping", "provisioning"].includes(agent.state);
      if (!changing && agent.retired === undefined) {
        list.push({
          id: `toggle-${agent.id}`,
          label: `${running ? "Stop" : "Start"} ${agent.name}`,
          icon: running ? <Square size={12} fill="currentColor" /> : <Play size={13} fill="currentColor" />,
          section: "Actions",
          onlyWhenSearching: true,
          run: () => void store.lifecycle(agent.id, running ? "stop" : "start"),
        });
      }
      if (running) {
        list.push({
          id: `restart-${agent.id}`,
          label: `Restart ${agent.name}`,
          icon: <RotateCw size={14} />,
          section: "Actions",
          onlyWhenSearching: true,
          run: () => void store.lifecycle(agent.id, "restart"),
        });
      }
      list.push({
        id: `settings-${agent.id}`,
        label: `Settings of ${agent.name}`,
        icon: <Settings2 size={14} />,
        section: "Actions",
        onlyWhenSearching: true,
        run: () => store.openSettings(agent.id, "general"),
      });
    }
    list.push(
      // Home and Waiting on you of the workspace on screen, as the sidebar opens them.
      { id: "home", label: "Home", icon: <HomeSymbol size={15} />, section: "Go to", run: () => openPlace("home", space) },
      { id: "waiting", label: "Waiting on you", icon: <WaitingSymbol size={15} />, section: "Go to", run: () => openPlace("waiting", space) },
      // The list of every workspace belongs to a search of everything only; the switcher changes the workspace.
      ...(scope.kind === "all"
        ? [{ id: "workspaces", label: "Workspaces", icon: <Layers size={15} />, section: "Go to" as const, run: () => store.showGroup(null) }]
        : []),
      { id: "voice", label: "Voice typing", icon: <Mic size={15} />, section: "Go to", run: () => store.showPage("voice") },
      {
        id: "library",
        label: "Catervas Skills",
        also: "library skills",
        icon: <LibrarySymbol size={15} />,
        section: "Go to",
        run: openDirectory,
      },
      {
        id: "discord",
        label: "Discord",
        icon: <MessagesSquare size={15} />,
        section: "Go to",
        run: () => store.showPage("discord"),
      },
      {
        id: "settings",
        label: "Settings",
        // The sections have entries of their own, so a search for one of them leads straight there.
        also: "preferences options appearance",
        where: "For all of Catervas",
        icon: <SettingsIcon size={15} />,
        section: "Go to",
        run: () => store.showGlobalSettings(),
      },
      {
        id: "settings-accounts",
        label: "Saved accounts",
        also: "model keys github sign-ins forget",
        where: "Settings",
        icon: <SettingsIcon size={15} />,
        section: "Go to",
        onlyWhenSearching: true,
        run: () => store.showGlobalSettings("accounts"),
      },
      {
        id: "settings-usage",
        label: "Usage",
        also: "tokens cost thread sub-agents reasoning prompt cache spending",
        where: "Settings",
        icon: <SettingsIcon size={15} />,
        section: "Go to",
        onlyWhenSearching: true,
        run: () => store.showGlobalSettings("usage"),
      },
      {
        id: "settings-backups",
        label: "Backups",
        also: "backup restore copy space disk storage size delete old data",
        where: "Settings",
        icon: <SettingsIcon size={15} />,
        section: "Go to",
        onlyWhenSearching: true,
        run: () => store.showGlobalSettings("backups"),
      },
      {
        id: "settings-check",
        label: "Setup check",
        also: "doctor health problems",
        where: "Settings",
        icon: <SettingsIcon size={15} />,
        section: "Go to",
        onlyWhenSearching: true,
        run: () => store.showGlobalSettings("check"),
      },
    );
    // Places this Catervas does not offer are not listed.
    const notOffered = new Set<string>([
      ...(state.offers.settings ? [] : ["settings", "settings-accounts", "settings-backups", "settings-check"]),
      ...(state.offers.discord ? [] : ["discord"]),
      ...(state.offers.voice ? [] : ["voice"]),
      ...(state.offers.shelf || state.offers.agents ? [] : ["library"]),
    ]);
    for (let index = list.length - 1; index >= 0; index -= 1) if (notOffered.has(list[index]!.id)) list.splice(index, 1);
    for (const group of shownGroups) {
      // Other workspaces are listed only in a search of everything; inside a workspace the bar stays in it.
      if (scope.kind === "all") {
        list.push({
          id: `group-${group.id}`,
          label: group.name,
          icon: <WorkspaceMark name={group.name} logo={group.logo} colour={group.colour} size={18} />,
          section: "Workspaces",
          run: () => store.showGroup(group.id),
        });
      }
      // The workspace's artifacts, pages and design systems in one section. Where each is, so that two of the same name
      // can be told apart: the artifacts it sits inside, which find it too. A design system says that it is one.
      const items = artifactsOf(group);
      for (const hit of itemHits(group.name, items)) {
        const item = items.find((each) => each.id === hit.itemId)!;
        const system = item.kind === "design_system";
        list.push({
          id: `item-${item.id}`,
          label: hit.label,
          also: hit.also,
          where: hit.where,
          icon: system ? <DesignSystemSymbol size={15} /> : <PageMark page={item} />,
          section: hit.section,
          run: () => store.showItem(group.id, item.id),
        });
      }
    }
    // Pages of the workspace on screen whose text holds the words, found by Catervas, each with the line that holds
    // them. A page the list already offers because its name matches is not offered twice.
    const hereGroup = state.groups.find((group) => group.id === here);
    // The Artifacts place of the workspace on screen, which lists its pages and design systems.
    if (hereGroup && hereGroup.items !== undefined) {
      list.push({
        id: "artifacts",
        label: "Artifacts",
        also: "pages sheets design systems all",
        where: hereGroup.name,
        icon: <ArtifactsSymbol size={15} />,
        section: "Go to",
        run: () => store.showArtifacts(hereGroup.id),
      });
    }
    const listedByName = (pageId: string) => {
      const entry = list.find((each) => each.id === `item-${pageId}`);
      return entry !== undefined && matchesQuery(entry, pageHits.words);
    };
    for (const page of pagesFoundInside(pageHits.pages, listedByName)) {
      const item = (hereGroup ? artifactsOf(hereGroup) : []).find((each) => each.id === page.id);
      // A design system found by the words of its sections says so, and opens its own screen.
      const system = pageHits.pages.find((each) => each.id === page.id)?.kind === "design_system";
      list.push({
        id: `pagetext-${page.id}`,
        label: page.name,
        also: pageHits.words,
        where: system ? `Design system · “${page.line}”` : item?.kind === "sheet" ? `Sheet · “${page.line}”` : `“${page.line}”`,
        icon: system ? <DesignSystemSymbol size={15} /> : item ? <PageMark page={item} /> : <FileText size={15} />,
        section: "Artifacts",
        onlyWhenSearching: true,
        run: () => (system ? store.showDesignSystem(here!, page.id) : store.showItem(here!, page.id)),
      });
    }
    // Threads of the workspace on screen whose title or requests hold what was typed (threads, 19 December 2026).
    const words = query.trim().toLowerCase();
    if (here !== null && words.length >= 2) {
      const found = (state.threads[here] ?? []).filter((thread) => [thread.title ?? "", ...thread.requests.map((request) => request.words)].some((text) => text.toLowerCase().includes(words))).slice(0, 8);
      for (const thread of found) {
        list.push({
          id: `thread-${thread.agentId}-${thread.sessionId}`,
          label: thread.title ?? "New thread",
          also: query,
          where: [hereGroup?.name, thread.agentName, thread.state.settled ? "Settled" : "Not settled"].filter(Boolean).join(" · "),
          icon: <MessageSquare size={14} />,
          section: "Threads",
          onlyWhenSearching: true,
          run: () => {
            store.selectSession(thread.agentId, thread.sessionId);
            void store.selectAgent(thread.agentId);
          },
        });
      }
    }
    // And those that hold the words inside a message, each with the newest such message, which it opens.
    const threadOf = (hit: { agentId: string; sessionId: string }) => (state.threads[here ?? ""] ?? []).find((each) => each.agentId === hit.agentId && each.sessionId === hit.sessionId);
    for (const hit of hitsToList(inside.hits, (each) => threadOf(each)?.title ?? null, inside.words).slice(0, 8)) {
      const thread = threadOf(hit);
      const agentName = thread?.agentName ?? state.agents.find((each) => each.id === hit.agentId)?.name ?? "The agent";
      list.push({
        id: `message-${hit.agentId}-${hit.sessionId}`,
        label: thread?.title ?? "New thread",
        also: inside.words,
        where: hitLine(hit, agentName),
        icon: <MessageSquare size={14} />,
        section: "Threads",
        onlyWhenSearching: true,
        run: () => store.openMessage(hit, inside.words),
      });
    }
    // Common actions in the workspace on screen: a new page with the words typed as its name, and the Artifacts place.
    const title = newThingTitle(query);
    if (hereGroup && title !== null) {
      list.push(
        {
          id: "new-page",
          label: `New page: ${title}`,
          also: "make add page note artifact",
          where: hereGroup.name,
          icon: <FileText size={14} />,
          section: "Actions",
          onlyWhenSearching: true,
          makesNew: true,
          run: () => void store.createItem(hereGroup.id, "page", title),
        },
        {
          id: "new-sheet",
          label: `New sheet: ${title}`,
          also: "make add sheet artifact",
          where: hereGroup.name,
          icon: <PageMark page={{ kind: "sheet" }} size={14} />,
          section: "Actions",
          onlyWhenSearching: true,
          makesNew: true,
          run: () => void store.createItem(hereGroup.id, "sheet", title),
        },
      );
    }
    const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    list.push({
      id: "theme",
      label: dark ? "Use the light theme" : "Use the dark theme",
      also: "theme appearance",
      icon: dark ? <Sun size={14} /> : <Moon size={14} />,
      section: "Actions",
      onlyWhenSearching: true,
      run: () => setThemeChoice(dark ? "light" : "dark"),
    });
    return list;
  }, [empty, state.agents, state.groups, state.threads, theme, scope.kind, here, space, pageHits, inside.hits, inside.words, query]);

  const searching = query.trim() !== "";
  const shown = entries.filter((entry) => (searching ? matchesQuery(entry, query) : !entry.onlyWhenSearching));
  // While searching, the best matches come first within each section, and the section holding the best match
  // comes first. So typing a page's whole name opens that page, not a screen that only mentions the words.
  const groupsOf = SECTIONS.map((section) => {
    const inSection = shown.filter((entry) => entry.section === section);
    return searching ? [...inSection].sort((a, b) => commandRank(a, query) - commandRank(b, query)) : inSection;
  });
  const best = (entries: Entry[]) => (entries.length === 0 ? 99 : commandRank(entries[0]!, query));
  const ordered = (searching ? [...groupsOf].sort((a, b) => best(a) - best(b)) : groupsOf).flat();
  // With nothing found, only "New page" and "New sheet" are left. None of them stands ready then, so that Enter makes
  // nothing by mistake (friction report, 26 December 2026).
  const nothingFound = searching && ordered.every((entry) => entry.makesNew);
  const looking = inside.searching || (here !== null && query.trim().length >= PAGE_TEXT_MIN_LETTERS && pageHits.words !== query.trim());
  const pick = nothingFound && active === null ? -1 : Math.min(active ?? 0, Math.max(0, ordered.length - 1));
  // The highlighted entry is kept in view, so Enter never runs one the person cannot see.
  useEffect(() => {
    const id = ordered[pick]?.id;
    if (id) document.getElementById(`command-${id}`)?.scrollIntoView({ block: "nearest" });
  }, [pick, ordered]);

  const run = (entry: Entry | undefined) => {
    if (!entry) return;
    // While this dialog is open, the browser lets nothing behind it take the cursor, so it is closed before a new
    // page draws and takes it (27 December 2026: the first words typed into a new page were sometimes lost).
    if (entry.makesNew) dialog.current?.close();
    onClose();
    entry.run();
  };

  return (
    <dialog
      ref={dialog}
      aria-label="Go to or do something"
      onClose={onClose}
      onClick={(event) => {
        // A click on the dimmed backdrop, outside the box, closes the bar.
        if (event.target === dialog.current) onClose();
      }}
      className="command m-0 mx-auto mt-[12vh] w-[min(560px,calc(100vw-2rem))] max-w-none bg-transparent p-0 text-ink backdrop:bg-black/50"
    >
      <div className="pop overflow-hidden !rounded-xl">
        <div className="flex items-center gap-2.5 border-b border-line px-3.5">
          <Search size={16} aria-hidden className="shrink-0 text-ink-3" />
          <input
            autoFocus
            value={query}
            role="combobox"
            aria-expanded
            aria-controls="command-results"
            aria-activedescendant={ordered[pick] ? `command-${ordered[pick].id}` : undefined}
            aria-label={hereName ? `Search ${hereName}: its pages, threads and agents, or make one` : "Search pages and threads, go to an agent or workspace, or make one"}
            placeholder={hereName ? `Search ${hereName}…` : "Search, go to or make…"}
            spellCheck={false}
            autoComplete="off"
            className="bare h-12 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-ink-3"
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                setActive(pick === -1 && step === -1 ? Math.max(0, ordered.length - 1) : (pick + step + ordered.length) % Math.max(1, ordered.length));
              } else if (event.key === "Enter") {
                event.preventDefault();
                run(ordered[pick]);
              }
            }}
          />
          <kbd className="shrink-0 rounded-[5px] border border-line px-1.5 py-0.5 font-sans text-[11px] text-ink-3">Esc</kbd>
        </div>
        <ul id="command-results" role="listbox" aria-label="Results" className="max-h-[min(420px,60vh)] overflow-y-auto p-1.5">
          {(nothingFound || ordered.length === 0) && (
            <li role="status" className={`px-2.5 text-[13px] text-ink-3 ${ordered.length === 0 ? "py-6 text-center" : "pt-2 pb-1"}`}>
              {looking ? "Searching…" : `Nothing${hereName ? ` in ${hereName}` : ""} matches “${query.trim()}”.`}
            </li>
          )}
          {ordered.map((entry, index) => {
            const first = index === 0 || ordered[index - 1]!.section !== entry.section;
            const agent = entry.id.startsWith("agent-")
              ? state.agents.find((each) => `agent-${each.id}` === entry.id)
              : undefined;
            return (
              <li key={entry.id} role="presentation">
                {first && <p className="px-2.5 pt-2 pb-1 text-[12px] font-medium text-ink-3">{entry.section}</p>}
                <div
                  id={`command-${entry.id}`}
                  role="option"
                  aria-selected={index === pick}
                  className={`flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-[13px] ${
                    index === pick ? "bg-active text-ink" : "text-ink-2"
                  }`}
                  onMouseMove={() => index !== pick && setActive(index)}
                  onClick={() => run(entry)}
                >
                  <span aria-hidden className="flex w-[18px] shrink-0 items-center justify-center text-ink-3">
                    {entry.icon}
                  </span>
                  {/* The name comes first: a long path gives way before it does. */}
                  <span className="min-w-0 max-w-[65%] shrink-0 truncate">{entry.label}</span>
                  {entry.where && <span className="min-w-0 flex-1 truncate text-[12px] text-ink-3">{entry.where}</span>}
                  {agent && (
                    <span className="ml-auto flex items-center gap-1.5 text-[12px] text-ink-3">
                      <StatusDot status={statusOf(agent)} />
                      {statusOf(agent).label}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </dialog>
  );
}
