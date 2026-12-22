import { Layers } from "lucide-react";
import { useEffect, useState } from "react";
import type { AgentView, EcosystemOffer } from "@catervas/daemon";
import { ecosystemLabels, toolsLine } from "./agentsOverviewLogic";
import { store } from "./store";
import { Button, EmptyNote, PageHeader, Seal, StatusPill, statusOf, useHarnessName } from "./ui";

/**
 * The Agents place: every agent of the workspace on screen, each with the ready-made ecosystems it was given and
 * how many connectors and skills it can use, so the person sees at a glance which agent is set up for what.
 */
export function AgentsOverview({ agents, onOpen, onBack }: { agents: AgentView[]; onOpen: (agentId: string) => void; onBack: () => void }) {
  const harnessName = useHarnessName();
  const [offers, setOffers] = useState<EcosystemOffer[]>([]);
  useEffect(() => {
    let current = true;
    void store.ecosystems().then((listed) => {
      if (current && listed) setOffers(listed);
    });
    return () => {
      current = false;
    };
  }, []);
  const toLibrary = () => store.showPage("library");
  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageHeader
        title="Agents"
        subtitle={agents.length === 0 ? "No agents here yet." : `${agents.length} ${agents.length === 1 ? "agent" : "agents"}`}
        onBack={onBack}
      />
      <div className="px-4 pb-6 md:px-6">
        {agents.length === 0 ? (
          <EmptyNote>Make an agent with New agent, then give it a ready-made set from Catervas Skills & Connectors.</EmptyNote>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-[8px] border border-line bg-surface">
            {agents.map((agent) => {
              const labels = ecosystemLabels(agent.ecosystems, offers);
              return (
                <li key={agent.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <button
                    type="button"
                    onClick={() => onOpen(agent.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:outline-2"
                    aria-label={`Open ${agent.name}`}
                  >
                    <Seal agent={agent} size={32} />
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[14px] font-medium">{agent.name}</span>
                        <StatusPill status={statusOf(agent)} />
                      </span>
                      <span className="block text-[12px] text-ink-3">
                        {harnessName(agent.harness.id)} · {toolsLine(agent)}
                      </span>
                    </span>
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {labels.length > 0 ? (
                      labels.map((label) => (
                        <span key={label} className="inline-flex items-center gap-1 rounded-full border border-line-mid px-2 py-0.5 text-[12px] text-ink-2">
                          <Layers size={12} aria-hidden />
                          {label}
                        </span>
                      ))
                    ) : (
                      <Button
                        variant="quiet"
                        dense
                        icon={<Layers size={12} aria-hidden />}
                        title={`${agent.name} has no ready-made set yet. Add one from Catervas Skills & Connectors.`}
                        onClick={toLibrary}
                      >
                        Add a set
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </main>
  );
}
