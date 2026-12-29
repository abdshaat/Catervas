import { useState } from "react";
import type { AgentView } from "@catervas/daemon";
import { store } from "./store";
import { Button } from "./ui";

/**
 * One line above the message box while the agent has no files yet and the workspace has a GitHub repository: which one
 * comes, how the copy goes, or which one the person can choose. The daemon does the work (project-repository.ts).
 */
export function ProjectRepositoryLine({ agent }: { agent: AgentView }) {
  const [asking, setAsking] = useState(false);
  const now = agent.projectRepository;
  if (!now) return null;
  const copy = (fullName: string) => {
    setAsking(true);
    void store.putRepository(agent.id, fullName).finally(() => setAsking(false));
  };
  const choices = now.state === "choose" || now.state === "failed" ? (now.fullNames ?? []) : [];
  return (
    <div role="status" className="panel flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 text-[13px] text-ink-2">
      <span className="min-w-0 flex-1 basis-56 text-pretty [overflow-wrap:anywhere]">
        {now.state === "next" ? `${agent.name} gets a copy of ${now.fullName} with your next message.`
          : now.state === "copying" ? `Copying ${now.fullName} for ${agent.name}. A message that you send now arrives after it.`
          : now.state === "failed" ? `Catervas could not copy ${now.fullName} for ${agent.name}. ${now.reason}`
          : `Which repository does ${agent.name} work on?`}
      </span>
      {now.state === "copying" && <span aria-hidden className="pulse inline-block size-2 shrink-0 rounded-full bg-work" />}
      {now.state === "failed" && choices.length === 0 && (
        <Button dense disabled={asking} onClick={() => copy(now.fullName)}>
          Try again
        </Button>
      )}
      {choices.length > 0 && (
        <span className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
          {choices.map((fullName) => (
            <Button key={fullName} dense disabled={asking} onClick={() => copy(fullName)}>
              {fullName}
            </Button>
          ))}
        </span>
      )}
    </div>
  );
}
