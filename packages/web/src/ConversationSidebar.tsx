import { PanelLeftClose, Search, SquarePen } from "lucide-react";
import { useMemo, useState } from "react";
import type { AgentView, SessionView } from "@catervas/daemon";
import { chooseHistory } from "./conversationSidebarChoice";
import { conversationGroups } from "./conversationMenu";
import { newChatWith } from "./Menu";
import { ConversationSideRow } from "./Sidebar";
import { useCatervas } from "./store";
import { FIELD, Seal } from "./ui";

/**
 * The second sidebar (owner, 19 December 2026): while an agent is open, its conversations stand in a column of their
 * own to the right of the one sidebar, as the history of chats does on claude.ai. Before that they hung under the
 * agent's row in the sidebar, five at a time. The column shows only on a screen 1024 px wide or wider (`lg`); on a
 * narrower one there is no room for two columns and the chat, so the conversations stay under the agent's row there.
 *
 * The list is the same as the menu of conversations in the agent's header: the ones the agent is busy in at the top,
 * then the rest by the day they were last written in, the newest 20 until "Show older", and a search box.
 */
export function ConversationSidebar({ agent, onShown, className = "" }: { agent: AgentView; onShown: () => void; className?: string }) {
  const { sessions, selectedSession, agentTab } = useCatervas();
  const [query, setQuery] = useState("");
  const [showOlder, setShowOlder] = useState(false);
  const all: SessionView[] = sessions[agent.id] ?? [];
  const groups = useMemo(() => conversationGroups(all, query, new Date(), showOlder), [all, query, showOlder]);
  const current = selectedSession[agent.id] ?? null;
  const row = (session: SessionView) => (
    <ConversationSideRow key={session.id} agent={agent} session={session} active={agentTab === "chat" && session.id === current} onShown={onShown} nested={false} />
  );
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
        {all.length > 0 && groups.working.length === 0 && groups.bands.length === 0 && (
          <p className="px-2 py-1 text-[12.5px] text-ink-3">Nothing matches “{query.trim()}”.</p>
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
      </div>
    </nav>
  );
}
