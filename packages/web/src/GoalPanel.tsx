import { Pencil, Target } from "lucide-react";
import { useEffect, useState } from "react";
import { GOAL_LIMIT } from "@catervas/core";
import type { GoalView, GroupView } from "@catervas/daemon";
import { Panel } from "./Dashboard";
import { ago } from "./overview";
import { goalStanding, type GoalStanding } from "./goal";
import { store, useCatervas } from "./store";
import { Button, FIELD, StatusPill, type Status } from "./ui";

/** The goal of a workspace, read when it is not here yet: a workspace that was made a moment ago may have none. */
function useGoal(groupId: string): GoalView | undefined {
  const goal = useCatervas().goals[groupId];
  const missing = goal === undefined;
  useEffect(() => {
    if (missing) void store.loadGoal(groupId);
  }, [missing, groupId]);
  return goal;
}

/** How the goal stands, with what happens in its thread. */
function useStanding(goal: GoalView | undefined): GoalStanding | null {
  const { sessions } = useCatervas();
  return goal ? goalStanding(goal, goal.agent ? sessions[goal.agent.id] : undefined) : null;
}

/** The goal in one line on the workspace's Home, once one is set. It opens the goal's own place. */
export function GoalLine({ groupId, onOpen }: { groupId: string; onOpen: () => void }) {
  const goal = useGoal(groupId);
  const standing = useStanding(goal);
  if (!goal || !standing || goal.text === "") return null;
  return (
    <button type="button" className="panel flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-[13px] hover:bg-hover" onClick={onOpen}>
      <Target size={14} aria-hidden className="shrink-0 text-ink-3" />
      <span className="shrink-0 font-medium">Goal</span>
      <span className="min-w-0 flex-1 truncate text-ink-2">{goal.text.split("\n")[0]}</span>
      <StatusPill status={pill(standing)} />
    </button>
  );
}

const pill = (words: { words: string; tone: Status["tone"] }): Status => ({ label: words.words, tone: words.tone, pulse: false });

/**
 * A workspace's goal, on the workspace's own page: what the person wants the
 * workspace's agent to achieve, how it stands, and what the agent last
 * reported. The person writes or changes it here and hands it to the agent,
 * which then works on it and reports back.
 */
export function GoalPanel({ group }: { group: GroupView }) {
  const goal = useGoal(group.id);
  return (
    <Panel title="Goal" icon={<Target size={14} aria-hidden />}>
      {goal ? (
        <Goal group={group} goal={goal} />
      ) : (
        <p className="fade-in-late px-4 py-5 text-[13px] text-ink-3">Reading the goal…</p>
      )}
    </Panel>
  );
}

/** The goal: what it says, how it stands, what the agent last reported, and the ways to set it and hand it over. */
function Goal({ group, goal }: { group: GroupView; goal: GoalView }) {
  const agent = goal.agent;
  const standing = useStanding(goal)!;
  const set = goal.text !== "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(goal.text);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const begin = () => {
    setDraft(goal.text);
    setEditing(true);
  };
  const save = async (thenStart: boolean) => {
    setBusy(true);
    const saved = await store.setGoal(group.id, draft.trim());
    if (saved && thenStart && draft.trim() !== "") await store.startGoal(group.id);
    setBusy(false);
    if (saved) setEditing(false);
  };
  const handOver = async () => {
    setBusy(true);
    await store.startGoal(group.id);
    setBusy(false);
  };
  const noAgent = (
    <p className="text-[12px] text-ink-3">
      A goal goes to the workspace&rsquo;s agent, and it has none yet. Make one with New agent.
    </p>
  );

  if (editing) {
    const changed = draft.trim() !== goal.text;
    return (
      <form
        className="space-y-2 px-4 py-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          void save(agent !== null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") setEditing(false);
        }}
      >
        <label htmlFor={`goal-${group.id}`} className="block text-[13px] font-medium">
          {agent ? `What should ${agent.name} achieve?` : "What should this workspace's agent achieve?"}
        </label>
        <textarea
          id={`goal-${group.id}`}
          autoFocus
          rows={4}
          maxLength={GOAL_LIMIT}
          value={draft}
          placeholder="What exists when the work is done, and where it is kept…"
          className={`${FIELD} !h-auto min-h-24 w-full resize-y py-2`}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="flex flex-wrap items-center gap-2">
          {agent && (
            <Button type="submit" variant="primary" disabled={busy || draft.trim() === ""}>
              Save and hand to {agent.name}
            </Button>
          )}
          <Button type="button" variant={agent ? "plain" : "primary"} disabled={busy || (!changed && set)} onClick={() => void save(false)}>
            {draft.trim() === "" && set ? "Remove the goal" : agent ? "Save only" : "Save"}
          </Button>
          <Button type="button" variant="quiet" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
        {!agent && noAgent}
      </form>
    );
  }

  if (!set) {
    return (
      <div className="space-y-2 px-4 py-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-[13px] text-pretty text-ink-2">
            No goal yet. {agent ? agent.name : "The workspace's agent"} works on the goal and reports back here.
          </p>
          <Button onClick={begin}>Set a goal</Button>
        </div>
        {!agent && noAgent}
      </div>
    );
  }

  const long = goal.text.length > 280 || goal.text.split("\n").length > 4;
  return (
    <div className="space-y-2.5 px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill status={pill(standing)} />
        {goal.startedAt !== null && goal.state !== "not-started" && <span className="text-[12px] text-ink-3">Handed over {ago(goal.startedAt)}</span>}
        <span className="ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-1">
          {agent && goal.sessionId !== null && (
            <Button dense onClick={() => store.openConversation(agent.id, goal.sessionId!)}>
              Open the thread
            </Button>
          )}
          {agent && (goal.state !== "working" || standing.ended) && (
            <Button variant={goal.state === "not-started" ? "primary" : "plain"} dense disabled={busy} className="max-w-full min-w-0" onClick={() => void handOver()}>
              <span className="truncate">{goal.state === "not-started" ? `Hand it to ${agent.name}` : `Hand it to ${agent.name} again`}</span>
            </Button>
          )}
          <Button variant="quiet" iconOnly aria-label="Edit" title="Edit the goal" onClick={begin}>
            <Pencil size={14} aria-hidden />
          </Button>
        </span>
      </div>
      <p className={`text-[14px] leading-6 text-pretty whitespace-pre-wrap [overflow-wrap:anywhere] ${long && !open ? "line-clamp-4" : ""}`}>{goal.text}</p>
      {long && (
        <button className="text-[12px] text-ink-3 underline underline-offset-2 hover:text-ink" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show all of it"}
        </button>
      )}
      {goal.summary !== "" && (
        <div className="rounded-lg border border-line bg-raised px-3 py-2">
          <p className="text-[12px] text-ink-3">
            {agent ? `${agent.name} reported` : "The agent reported"}
            {goal.reportedAt ? ` · ${ago(goal.reportedAt)}` : ""}
          </p>
          <p className="mt-0.5 text-[13px] text-pretty whitespace-pre-wrap [overflow-wrap:anywhere]">{goal.summary}</p>
        </div>
      )}
      {agent && standing.ended && (
        <p className="text-[12px] text-ink-3">
          {agent.name} ended its work and did not report that the goal is reached. Read its answer in the thread, or hand the goal to it again.
        </p>
      )}
      {agent && goal.state === "working" && !standing.ended && goal.summary === "" && (
        <p className="text-[12px] text-ink-3">
          {standing.tone === "wait" ? `${agent.name} asks you something in the thread.` : `${agent.name} works on it. Its report will show here.`}
        </p>
      )}
      {!agent && noAgent}
    </div>
  );
}
