import { useRef, useState } from "react";
import type { AgentView, SessionView } from "@catervas/daemon";
import { UNTITLED } from "./conversationMenu";
import { anchorBelow, FloatingMenu, MENU_ITEM } from "./Menu";
import { PullRequestSymbol } from "./PullRequestSymbol";
import { useCatervas } from "./store";
import { conversationPulls, PULL_WORDS, pullState, shownPullState, threadOf } from "./threadsLogic";

/**
 * The pull requests that a conversation opened, beside its name: one as its number, which opens GitHub, and several as
 * their count, which opens a list of them.
 */
export function ConversationPulls({ agent, session }: { agent: AgentView; session: SessionView }) {
  const { threads } = useCatervas();
  const thread = threadOf(agent.group ? threads[agent.group.id] : undefined, agent.id, session.id);
  const pulls = conversationPulls(thread, session);
  const opener = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const first = pulls[0];
  if (!first) return null;
  const label = (pull: typeof first) => `${pull.url.split("/").slice(3, 5).join("/")} #${pull.number} · ${PULL_WORDS[pullState(pull)]}`;
  const style = "inline-flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-[12px] text-ink-2 hover:bg-active hover:text-ink";
  if (pulls.length === 1) {
    return (
      <a className={style} href={first.url} target="_blank" rel="noopener noreferrer" title={label(first)} aria-label={`Pull request ${label(first)}`}>
        <PullRequestSymbol state={pullState(first)} size={14} />#{first.number}
      </a>
    );
  }
  const name = `${pulls.length} pull requests for ${session.title ?? UNTITLED}`;
  return (
    <>
      <button ref={opener} type="button" className={style} aria-label={name} title={name} aria-haspopup="menu" aria-expanded={!!at}
        onClick={() => setAt(at ? null : anchorBelow(opener.current, 300))}>
        <PullRequestSymbol state={shownPullState(pulls)} size={14} />{pulls.length}
      </button>
      {at && (
        <FloatingMenu at={at} label={name} width={300} opener={opener} onClose={(focus) => { setAt(null); if (focus) opener.current?.focus(); }}>
          {pulls.map(pull => (
            <a key={pull.url} role="menuitem" tabIndex={-1} className={MENU_ITEM} href={pull.url} target="_blank" rel="noopener noreferrer"
              title={label(pull)} onClick={() => setAt(null)}>
              <PullRequestSymbol state={pullState(pull)} size={14} />
              {/* A long repository name gives way, never the number. */}
              <span className="min-w-0 truncate">{pull.url.split("/").slice(3, 5).join("/")}</span>
              <span className="shrink-0">
                #{pull.number} · {PULL_WORDS[pullState(pull)]}
              </span>
            </a>
          ))}
        </FloatingMenu>
      )}
    </>
  );
}
