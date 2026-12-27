import type { MessageHit } from "@catervas/core";
import { useEffect, useId, useState } from "react";
import { PAGE_TEXT_MIN_LETTERS } from "./commandActions";
import { store } from "./store";

/** How long the search waits after a key before it asks Catervas. */
const ASK_AFTER_MS = 200;
/** Tells this page apart from another one that searches at the same time. */
const PAGE = Math.random().toString(36).slice(2);

/**
 * The threads of a workspace, or of one agent, whose messages hold what was typed, and whether the answer is still on
 * its way. A search that the person typed past is given up: the next one of the same box ends it.
 */
export function useMessageHits(where: { groupId: string } | { agentId: string } | null, query: string): { words: string; hits: MessageHit[]; searching: boolean } {
  const words = query.trim();
  const place = where === null ? null : "groupId" in where ? where.groupId : where.agentId;
  const wanted = place !== null && words.length >= PAGE_TEXT_MIN_LETTERS ? words : "";
  const box = `${PAGE}${useId()}`;
  const [answer, setAnswer] = useState<{ place: string | null; words: string; hits: MessageHit[] }>({ place: null, words: "", hits: [] });
  useEffect(() => {
    if (wanted === "" || where === null) return;
    let late = false;
    const timer = setTimeout(() => {
      void store.searchMessages(where, wanted, box).then((hits) => {
        if (!late) setAnswer({ place, words: wanted, hits });
      });
    }, ASK_AFTER_MS);
    return () => {
      late = true;
      clearTimeout(timer);
    };
  }, [place, wanted]);
  const answered = answer.place === place && answer.words === wanted;
  return { words: wanted, hits: wanted !== "" && answered ? answer.hits : [], searching: wanted !== "" && !answered };
}

/**
 * The hits to list beside the threads whose title holds the words. A title is often the first words of the first
 * message, so a thread listed by its title that holds the words only one time is not listed again.
 */
export function hitsToList(hits: MessageHit[], titleOf: (hit: MessageHit) => string | null, words: string): MessageHit[] {
  const wanted = words.trim().toLowerCase();
  return hits.filter((hit) => hit.count > 1 || !(titleOf(hit) ?? "").toLowerCase().includes(wanted));
}

/** "You: …", with the name of the person where Catervas knows it, or of the agent. */
export function hitLine(hit: MessageHit, agentName: string): string {
  return `${hit.who === "agent" ? agentName : (hit.name ?? "You")}: ${hit.line}`;
}

/** What the search of an agent's conversations found inside their messages, under the conversations found by title. */
export function MessageHitList({ hits, words, agentName, titleOf, onOpen }: { hits: MessageHit[]; words: string; agentName: string; titleOf: (hit: MessageHit) => string | null; onOpen: () => void }) {
  const shown = hitsToList(hits, titleOf, words);
  if (shown.length === 0) return null;
  return (
    <section aria-label="In messages">
      <h3 className="side-heading">In messages</h3>
      <ul className="space-y-px">
        {shown.map((hit) => (
          <li key={hit.sessionId}>
            <button
              type="button"
              data-row
              className="w-full cursor-pointer rounded-md px-2 py-1.5 text-left hover:bg-hover focus-visible:bg-hover pointer-coarse:py-2.5"
              onClick={() => {
                store.openMessage(hit, words);
                onOpen();
              }}
            >
              <span className="block truncate text-[13px] text-ink">{titleOf(hit) ?? "New conversation"}</span>
              <span className="line-clamp-2 text-[12px] text-ink-3 [overflow-wrap:anywhere]">{hitLine(hit, agentName)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
