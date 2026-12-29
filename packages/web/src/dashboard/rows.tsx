import type { ReactNode } from "react";
import { ago, threadState, type PhoneThread, type Tone } from "../phoneWords";
import { useDeskOf } from "./context";
import { isNews, useDesk } from "./desk";
import { Dot, Icon, News, Row } from "./parts";
import { push } from "./route";

/** The states that have a mark of their own in a list. */
export const LOUD: Tone[] = ["waiting", "working", "merge"];

/** A thread in a list. It opens the thread, whose Back leads to the list again. */
export function ThreadRow({ thread, agent, detail, quiet, at = thread.lastActiveAt }: { thread: PhoneThread; /** Whether the row names the agent, where the list holds more than one. */ agent?: boolean; detail?: ReactNode; /** Leaves out the state, where the heading says it. */ quiet?: boolean; /** The time to show, where it is not the one of the last change. */ at?: number }) {
  const state = threadState(thread.state);
  const news = useDesk(useDeskOf(), (now) => isNews(thread, now.seen));
  const loud = LOUD.includes(state.tone);
  return (
    <Row
      title={thread.title?.trim() || "New thread"}
      detail={detail ?? [!quiet && loud ? state.words : "", agent ? thread.agentName : "", ago(at, Date.now())].filter(Boolean).join(" · ")}
      after={loud ? <Dot tone={state.tone} /> : news ? <News /> : detail != null && ago(at, Date.now())}
      onPress={() => push({ at: "thread", agent: thread.agentId, session: thread.sessionId })}
    />
  );
}

export function Search({ label, words, onWords, focus }: { label: string; words: string; onWords: (words: string) => void; focus?: boolean }) {
  return (
    <label className="d-search">
      <Icon name="search" size={19} />
      <input type="search" aria-label={label} placeholder="Search" autoComplete="off" autoCorrect="off" enterKeyHint="search" autoFocus={focus} value={words} onChange={(event) => onWords(event.target.value)} />
      {words !== "" && (
        <button type="button" aria-label="Clear the search" onClick={() => onWords("")}>
          <Icon name="close" size={18} />
        </button>
      )}
    </label>
  );
}
