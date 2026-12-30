/*
 * "What agents see", a part of the Context center (ContextCenter.tsx): what each agent of the workspace receives from
 * it, and the sizes of the two files that load in every conversation.
 */

export const SEES_WORDS = {
  title: "What agents see",
  about: "What each agent of this workspace receives from the Context center.",
  empty: "empty",
  receives:
    "Each agent receives the project description, the memory, the text of the required guides, the one or two guides that fit your request, and the code files that fit it, in the note on the first message of each conversation. The code map notes and the workflows are files in its folder ~/.catervas/context.",
  agents: "Agents that receive it",
  noAgents: "This workspace has no agent yet.",
  projectFile: "Project description",
  memoryFile: "Memory",
  characters: (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "character" : "characters"}`,
};

/** The sizes of the two files that every agent receives, in characters. */
export interface SeesFiles {
  project: number;
  memory: number;
}

export function ContextCenterSees({ agents, files }: { agents: { name: string }[]; files: SeesFiles }) {
  const size = (count: number) => (count === 0 ? SEES_WORDS.empty : SEES_WORDS.characters(count));
  return (
    <section aria-label={SEES_WORDS.title}>
      <h2 className="text-[15px] font-semibold text-ink">{SEES_WORDS.title}</h2>
      <p className="mt-0.5 text-[13px] text-ink-2">{SEES_WORDS.about}</p>
      <div className="panel mt-3 px-4 py-3 text-[13px]">
        <p className="text-pretty text-ink-2">{SEES_WORDS.receives}</p>
        <ul className="mt-2 border-t border-line pt-2">
          <li className="flex justify-between gap-3 py-1">
            <span className="text-ink">{SEES_WORDS.projectFile}</span>
            <span className="text-ink-2 tabular-nums">{size(files.project)}</span>
          </li>
          <li className="flex justify-between gap-3 py-1">
            <span className="text-ink">{SEES_WORDS.memoryFile}</span>
            <span className="text-ink-2 tabular-nums">{size(files.memory)}</span>
          </li>
        </ul>
        <h3 className="mt-2 border-t border-line pt-3 font-semibold text-ink">{SEES_WORDS.agents}</h3>
        {agents.length === 0 ? (
          <p className="mt-1 text-ink-2">{SEES_WORDS.noAgents}</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {agents.map((agent, at) => (
              <li key={`${agent.name}-${at}`} className="text-ink">
                {agent.name}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
