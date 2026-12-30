import { Hand } from "lucide-react";
import type { AgentView } from "@catervas/daemon";
import { asksFirst, asksFirstWords } from "./asksFirst";
import { store, useCatervas } from "./store";
import { Button } from "./ui";

/**
 * The line above Start and Run now, for agents that ask before some steps, with the way to where that is chosen.
 * `onComment`: a comment on a pull request starts the job, and such a job always asks.
 */
export function AsksFirstLine({ agents, what, onComment = false }: { agents: readonly AgentView[]; what: "loop" | "job"; onComment?: boolean }) {
  const { questions } = useCatervas();
  const runs = onComment ? "always" : questions.runs;
  const words = asksFirstWords(agents, what, runs);
  if (words === null) return null;
  const asking = agents.filter((agent) => asksFirst(agent) !== null);
  return (
    <div role="note" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-line bg-sunken px-3.5 py-2.5 text-[13px]">
      <Hand size={15} aria-hidden className={`shrink-0 ${runs === "never" ? "text-ink-3" : "text-wait-ink"}`} />
      <p className="min-w-60 flex-1 text-pretty text-ink-2">{words}</p>
      {(!onComment || asking.length === 1) && (
        <Button dense onClick={() => (onComment ? store.openSettings(asking[0]!.id, "safety") : store.showGlobalSettings("questions"))}>
          Change when it asks
        </Button>
      )}
    </div>
  );
}
