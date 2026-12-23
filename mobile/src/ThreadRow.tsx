import type { ReactNode } from "react";
import { AgentCato } from "./AgentCato";
import { useNav } from "./nav";
import type { PhoneThread } from "./phone";
import { Row, StateMark, Words } from "./ui";
import { ago, threadState } from "./words";

/** A thread in a list. It opens the thread, whose Back leads to the list again. */
export function ThreadRow({ thread, first, agent, detail, quiet }: { thread: PhoneThread; first: boolean; /** Whether the row names the agent, where the list holds more than one. */ agent?: boolean; detail?: ReactNode; /** Leaves out the state, where the heading says it. */ quiet?: boolean }) {
  const { push } = useNav();
  const state = threadState(thread.state);
  return (
    <Row
      first={first}
      title={thread.title?.trim() || "New thread"}
      before={agent ? <AgentCato id={thread.agentId} /> : undefined}
      lines={2}
      detail={detail ?? (quiet || (state.tone === "quiet" && !thread.state.settled) ? undefined : <StateMark {...state} dot={!thread.state.settled} />)}
      after={
        <Words size={14} tone="ink3">
          {ago(thread.lastActiveAt, Date.now())}
        </Words>
      }
      onPress={() => push(`/thread/${thread.agentId}/${thread.sessionId}`)}
    />
  );
}
