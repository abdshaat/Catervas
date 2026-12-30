import { ChevronRight, PanelLeftClose, Search, SquarePen } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import type { AgentView, SessionView } from "@catervas/daemon";
import { chooseHistory } from "./conversationSidebarChoice";
import { conversationGroups, foldRounds, listedSessions, roundOf } from "./conversationMenu";
import { newChatWith } from "./Menu";
import { ConversationSideRow } from "./Sidebar";
import { MessageHitList, useMessageHits } from "./messageSearch";
import { useCatervas } from "./store";
import { FIELD, Seal } from "./ui";

/**
 * The second sidebar (owner, 19 December 2026): while an agent is open, its conversations stand in a column of their
 * own to the right of the one sidebar, as the history of chats does on claude.ai. Before that they hung under the
 * agent's row in the sidebar, five at a time. The column shows only on a screen 1024 px wide or wider (`lg`); on a
 * narrower one there is no room for two columns and the chat, so the conversations stay under the agent's row there.
 *
 * The list is the same as the menu of conversations in the agent's header: the ones the agent is busy in at the top,
 * then the rest by the day they were last written in, the newest 20 until "Show older", and a search box, which also
 * looks inside the messages. The rounds
 * of one run of a loop take one row here, with the earlier rounds folded under it; a search looks through all of them.
 */
export function ConversationSidebar({ agent, onShown, className = "" }: { agent: AgentView; onShown: () => void; className?: string }) {
  const { sessions, selectedSession, agentTab, waiting } = useCatervas();
  const [query, setQuery] = useState("");
  const [showOlder, setShowOlder] = useState(false);
  const current = selectedSession[agent.id] ?? null;
  const every = sessions[agent.id];
  const all = useMemo(() => listedSessions(agent.id, every ?? [], current, waiting), [agent.id, every, current, waiting]);
  const folded = useMemo(() => (query.trim() === "" ? foldRounds(all) : { shown: all, earlier: new Map<string, SessionView[]>() }), [all, query]);
  const groups = useMemo(() => conversationGroups(folded.shown, query, new Date(), showOlder), [folded, query, showOlder]);
  /** The runs whose earlier rounds the person opened or closed, by the run's id. */
  const [unfolded, setUnfolded] = useState<Record<string, boolean>>({});
  const inside = useMessageHits({ agentId: agent.id }, query);
  const line = (session: SessionView, label?: string) => (
    <ConversationSideRow
      key={session.id}
      agent={agent}
      session={session}
      active={agentTab === "chat" && session.id === current}
      onShown={onShown}
      nested={label !== undefined}
      {...(label !== undefined && { label })}
    />
  );
  const row = (session: SessionView) => {
    const earlier = folded.earlier.get(session.id);
    if (!earlier) return line(session);
    // A round that is on screen is never hidden in a closed fold, unless the person closed it.
    const run = session.job!.runId;
    const open = unfolded[run] ?? (agentTab === "chat" && earlier.some((each) => each.id === current));
    return (
      <Fragment key={session.id}>
        {line(session)}
        <li>
          <button type="button" className="side-row side-row-sub" aria-expanded={open} onClick={() => setUnfolded({ ...unfolded, [run]: !open })}>
            <ChevronRight size={13} aria-hidden className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
            {earlier.length === 1 ? "1 earlier round" : `${earlier.length} earlier rounds`}
          </button>
        </li>
        {open && earlier.map((each) => line(each, `Round ${roundOf(each.title)}`))}
      </Fragment>
    );
  };
  return (
    <nav aria-label={`Conversations with ${agent.name}`} className={`h-full w-[240px] shrink-0 flex-col border-r border-line bg-sidebar ${className}`}>
      <div className="flex h-12 shrink-0 items-center gap-1 pt-1 pr-2 pl-3">
        <Seal agent={agent} size={18} />
        <h2 className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-ink" title={agent.name}>
          {agent.name}
        </h2>
        <button
          type="button"
          className="side-icon"
          title="New thread"
          aria-label={`New thread with ${agent.name}`}
          onClick={() => {
            newChatWith(agent);
            onShown();
          }}
        >
          <SquarePen size={15} aria-hidden />
        </button>
        <button type="button" className="side-icon" title="Hide the conversations" aria-label="Hide the conversations" onClick={() => chooseHistory(false)}>
          <PanelLeftClose size={16} aria-hidden />
        </button>
      </div>
      {all.length > 0 && (
        <div className="relative shrink-0 px-2 pb-2">
          <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-4.5 -translate-y-[calc(50%+4px)] text-ink-3" />
          <label htmlFor={`side-search-conversations-${agent.id}`} className="sr-only">
            Search the conversations
          </label>
          <input
            id={`side-search-conversations-${agent.id}`}
            type="search"
            value={query}
            autoComplete="off"
            spellCheck={false}
            placeholder="Search conversations…"
            className={`${FIELD} !h-[30px] border-line !bg-raised !pl-8 hover:border-line-mid`}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      )}
      <div className="side-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {all.length === 0 && <p className="px-2 py-1 text-[12.5px] text-ink-3">No conversations yet.</p>}
        {all.length > 0 && groups.working.length === 0 && groups.bands.length === 0 && inside.hits.length === 0 && (
          <p role="status" className="px-2 py-1 text-[12.5px] text-ink-3">
            {inside.searching ? "Searching the messages…" : `Nothing matches “${query.trim()}”.`}
          </p>
        )}
        {groups.working.length > 0 && (
          <section aria-label="Working now">
            <h3 className="side-heading !pt-1 text-work-ink">
              Working now <span className="font-medium text-ink-3">{groups.working.length}</span>
            </h3>
            <ul className="space-y-px">{groups.working.map(row)}</ul>
          </section>
        )}
        {groups.bands.map(({ band, items }, at) => (
          <section key={band} aria-label={band}>
            <h3 className={`side-heading ${at === 0 && groups.working.length === 0 ? "!pt-1" : ""}`}>{band}</h3>
            <ul className="space-y-px">{items.map(row)}</ul>
          </section>
        ))}
        {groups.older > 0 && (
          <button type="button" className="side-row mt-1 text-ink-3" onClick={() => setShowOlder(true)}>
            Show older ({groups.older})
          </button>
        )}
        <MessageHitList hits={inside.hits} words={inside.words} agentName={agent.name} titleOf={(hit) => all.find((each) => each.id === hit.sessionId)?.title ?? null} onOpen={onShown} />
      </div>
    </nav>
  );
}
