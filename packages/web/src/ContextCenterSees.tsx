import { Chooser } from "./Chooser";
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button, EmptyNote, StatusPill } from "./ui";

/*
 * "What Cato sees", a part of the Context center (epic kcard_00f632befa, task kcard_ec7984829a): for a conversation
 * that runs now, the parts of Cato's context and their size in tokens, from Goose's own report (daemon
 * context/sees.ts, the same routes on both hosts). The screen keeps no numbers: each look asks Goose again, and a
 * conversation that stopped, or a failed look, clears them, so the person never reads old numbers.
 *
 * The Context center page (ContextCenter.tsx) shows it with <ContextCenterSees groupId={workspace id} />.
 */

/** The same shapes as `CatoSeesConversation` and `CatoSeesReport` in daemon context/sees.ts. */
export interface SeesConversation {
  agentId: string;
  agentName: string;
  sessionId: string;
  title: string | null;
  busy: boolean;
}

export interface SeesPart {
  key: "project" | "memory" | "codemap" | "instructions" | "base" | "skills" | "extensions" | "tools" | "conversation" | "other";
  label: string;
  tokens: number;
  estimate?: true;
  empty?: true;
}

export type SeesReport =
  | { state: "ended" }
  | { state: "cannot"; reason: string }
  | {
      state: "report";
      model: string | null;
      contextLimit: number | null;
      totalTokens: number;
      parts: SeesPart[];
      shortensNext: boolean;
    };

/** How often the numbers are asked again while the screen is open. */
export const SEES_EVERY_MS = 10_000;

export const SEES_WORDS = {
  title: "What agents see",
  about:
    "What each agent of this workspace receives from the Context center. For a conversation of Cato that runs now, Catervas also counts each part in tokens (the pieces of words that the model reads).",
  none: "No conversation of Cato runs now, so there is nothing to count. Start a conversation with Cato, and its numbers show here.",
  ended: "This conversation does not run now, so there is nothing to count.",
  failed: "Catervas could not ask Cato for its numbers.",
  files: "Project context",
  rest: "The rest of what Cato sends the model",
  estimate:
    "Cato counts its instruction files together. Catervas shares that count among them by their length, so the numbers of the three files are close, not exact.",
  shortens: "Cato will shorten the conversation before its next step, because it is near the model's limit.",
  empty: "empty",
  choose: "Conversation",
  refresh: "Count again",
  receives: "What each agent receives",
  catoGets: "The project description, the memory and the code map before each conversation, and the workflows as skills.",
  otherGets:
    "The project description, the memory, the code map and the list of workflows, in the note on the first message of each conversation. The code map notes and the workflows are files in its folder ~/.catervas/context.",
  noCato:
    "No agent of this workspace runs Cato. Catervas can count tokens only in a conversation of Cato, so this part shows what each agent receives instead.",
  noAgents: "This workspace has no agent yet.",
  projectFile: "Project description",
  memoryFile: "Memory",
  characters: (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "character" : "characters"}`,
};

/** An agent of the workspace, and whether its program is Cato. */
export interface SeesAgent {
  name: string;
  cato: boolean;
}

/** The sizes of the two files that every agent receives, in characters. */
export interface SeesFiles {
  project: number;
  memory: number;
}

/** What each agent of the workspace receives from the Context center, by its program, with no conversation needed. */
export function AgentsReceive({ agents, files }: { agents: SeesAgent[]; files: SeesFiles }) {
  const size = (count: number) => (count === 0 ? SEES_WORDS.empty : SEES_WORDS.characters(count));
  return (
    <div className="panel mt-3 px-4 py-3">
      <h3 className="text-[13px] font-semibold text-ink">{SEES_WORDS.receives}</h3>
      <ul className="mt-1 text-[13px]">
        <li className="flex justify-between gap-3 py-1">
          <span className="text-ink">{SEES_WORDS.projectFile}</span>
          <span className="text-ink-2 tabular-nums">{size(files.project)}</span>
        </li>
        <li className="flex justify-between gap-3 py-1">
          <span className="text-ink">{SEES_WORDS.memoryFile}</span>
          <span className="text-ink-2 tabular-nums">{size(files.memory)}</span>
        </li>
      </ul>
      {agents.length === 0 && <p className="mt-2 text-[13px] text-ink-2">{SEES_WORDS.noAgents}</p>}
      <ul className="mt-2 space-y-2 border-t border-line pt-2">
        {agents.map((agent, at) => (
          <li key={`${agent.name}-${at}`} className="text-[13px]">
            <span className="font-medium text-ink">{agent.name}</span>
            <span className="text-ink-3">{agent.cato ? " · Cato" : ""}</span>
            <p className="text-[12.5px] text-ink-2">{agent.cato ? SEES_WORDS.catoGets : SEES_WORDS.otherGets}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

const CONTEXT_KEYS = new Set<SeesPart["key"]>(["project", "memory", "codemap"]);

export const tokens = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "token" : "tokens"}`;

export function conversationName(conversation: SeesConversation): string {
  return `${conversation.agentName} · ${conversation.title ?? "New conversation"}`;
}

/** The conversation to show first: the chosen one while it still runs, else one that works now, else the first. */
export function pickConversation(list: SeesConversation[], chosen: string | null): SeesConversation | null {
  return list.find((each) => `${each.agentId}/${each.sessionId}` === chosen) ?? list.find((each) => each.busy) ?? list[0] ?? null;
}

function PartRow({ part, largest }: { part: SeesPart; largest: number }) {
  const share = largest > 0 ? Math.max(part.tokens > 0 ? 2 : 0, Math.round((part.tokens / largest) * 100)) : 0;
  return (
    <li className="grid grid-cols-[minmax(0,11rem)_1fr_8.5rem] items-center gap-3 py-1.5 text-[13px]">
      <span className="truncate text-ink">{part.label}</span>
      <span className="h-1.5 rounded-full bg-active" aria-hidden="true">
        <span className="block h-1.5 rounded-full bg-ink-3" style={{ width: `${share}%` }} />
      </span>
      <span className="text-right text-ink-2 tabular-nums">
        {part.empty ? SEES_WORDS.empty : `${part.estimate ? "about " : ""}${tokens(part.tokens)}`}
      </span>
    </li>
  );
}

/** The screen from what the routes gave, with no fetching of its own, so that a test can draw it. */
export function CatoSeesPanel({
  conversations,
  chosen,
  report,
  failed = false,
  onChoose,
  onRefresh,
  agents,
  files: sizes = { project: 0, memory: 0 },
}: {
  /** The agents of the workspace; given, the screen also lists what each receives. */
  agents?: SeesAgent[];
  files?: SeesFiles;
  conversations: SeesConversation[] | null;
  chosen: SeesConversation | null;
  report: SeesReport | null;
  failed?: boolean;
  onChoose: (key: string) => void;
  onRefresh: () => void;
}) {
  const header = (
    <div className="mb-3 flex items-start justify-between gap-3">
      <div>
        <h2 className="text-[15px] font-semibold text-ink">{SEES_WORDS.title}</h2>
        <p className="mt-0.5 text-[13px] text-ink-2">{SEES_WORDS.about}</p>
      </div>
      <Button variant="quiet" dense icon={<RefreshCw size={14} aria-hidden="true" />} onClick={onRefresh}>
        {SEES_WORDS.refresh}
      </Button>
    </div>
  );
  if (failed) {
    return (
      <section aria-label={SEES_WORDS.title}>
        {header}
        <EmptyNote>{SEES_WORDS.failed}</EmptyNote>
      </section>
    );
  }
  const receives = agents ? <AgentsReceive agents={agents} files={sizes} /> : null;
  if (conversations === null)
    return (
      <section aria-label={SEES_WORDS.title}>
        {header}
        {receives}
      </section>
    );
  if (conversations.length === 0 || chosen === null) {
    return (
      <section aria-label={SEES_WORDS.title}>
        {header}
        <EmptyNote>{agents && agents.length > 0 && !agents.some((agent) => agent.cato) ? SEES_WORDS.noCato : SEES_WORDS.none}</EmptyNote>
        {receives}
      </section>
    );
  }
  const files = report?.state === "report" ? report.parts.filter((part) => CONTEXT_KEYS.has(part.key)) : [];
  const rest = report?.state === "report" ? report.parts.filter((part) => !CONTEXT_KEYS.has(part.key) && part.tokens > 0) : [];
  const largest = Math.max(0, ...files.map((part) => part.tokens), ...rest.map((part) => part.tokens));
  return (
    <section aria-label={SEES_WORDS.title}>
      {header}
      <div className="panel px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-[12.5px] text-ink-3" htmlFor="cato-sees-conversation">
            {SEES_WORDS.choose}
          </label>
          <Chooser
            look="field"
            label={SEES_WORDS.choose}
            size={20}
            summary={conversationName(chosen)}
            id="cato-sees-conversation"
            className="h-8 min-w-0 flex-1 text-[13px]"
            value={`${chosen.agentId}/${chosen.sessionId}`}
            onChange={onChoose}
            choices={conversations.map((each) => ({
              value: `${each.agentId}/${each.sessionId}`,
              name: each.agentName,
              description: each.title ?? "New conversation",
              agent: { id: each.agentId, name: each.agentName },
            }))}
          />
          <StatusPill status={chosen.busy ? { label: "Working", tone: "work", pulse: false } : { label: "Ready", tone: "run", pulse: false }} />
        </div>
        {report?.state === "ended" && <p className="mt-3 text-[13px] text-ink-2">{SEES_WORDS.ended}</p>}
        {report?.state === "cannot" && <p className="mt-3 text-[13px] text-ink-2">{report.reason}</p>}
        {report?.state === "report" && (
          <>
            <p className="mt-3 text-[13px] text-ink">
              <span className="font-semibold tabular-nums">{tokens(report.totalTokens)}</span>
              {report.contextLimit !== null && <span className="text-ink-2"> of {tokens(report.contextLimit)} that the model takes</span>}
              {report.model !== null && <span className="text-ink-3"> · {report.model}</span>}
            </p>
            {report.shortensNext && <p className="mt-1 text-[12.5px] text-ink-2">{SEES_WORDS.shortens}</p>}
            <h3 className="mt-4 text-[12.5px] font-medium text-ink-3">{SEES_WORDS.files}</h3>
            <ul>
              {files.map((part) => (
                <PartRow key={part.key} part={part} largest={largest} />
              ))}
            </ul>
            <h3 className="mt-3 text-[12.5px] font-medium text-ink-3">{SEES_WORDS.rest}</h3>
            <ul>
              {rest.map((part) => (
                <PartRow key={part.key} part={part} largest={largest} />
              ))}
            </ul>
            <p className="mt-3 border-t border-line pt-2 text-[11.5px] text-ink-3">{SEES_WORDS.estimate}</p>
          </>
        )}
      </div>
      {receives}
    </section>
  );
}

async function read<T>(route: string): Promise<T> {
  const response = await fetch(route);
  const data = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(data?.error ?? "Something went wrong.");
  return data as T;
}

/** "What Cato sees" for one workspace: it asks the routes when it opens, every ten seconds and on Count again. */
export function ContextCenterSees({ groupId, agents, files }: { groupId: string; agents?: SeesAgent[]; files?: SeesFiles }) {
  const base = `/api/workspaces/${encodeURIComponent(groupId)}/context/sees`;
  const [conversations, setConversations] = useState<SeesConversation[] | null>(null);
  const [chosenKey, setChosenKey] = useState<string | null>(null);
  // The report with the conversation it is of, so that it shows only beside that conversation.
  const [shown, setShown] = useState<{
    key: string;
    report: SeesReport;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const asked = useRef(0);
  const chosen = conversations ? pickConversation(conversations, chosenKey) : null;
  const report = chosen && shown?.key === `${chosen.agentId}/${chosen.sessionId}` ? shown.report : null;

  const look = useCallback(
    async (key: string | null) => {
      const number = ++asked.current;
      try {
        const list = (await read<{ conversations: SeesConversation[] }>(base)).conversations;
        if (number !== asked.current) return;
        const pick = pickConversation(list, key);
        setConversations(list);
        setFailed(false);
        // Old numbers never stay: a conversation that left the list takes its numbers with it.
        if (!pick) {
          setShown(null);
          return;
        }
        const answer = await read<SeesReport>(`${base}/${encodeURIComponent(pick.agentId)}/${encodeURIComponent(pick.sessionId)}`);
        if (number === asked.current) setShown({ key: `${pick.agentId}/${pick.sessionId}`, report: answer });
      } catch {
        if (number !== asked.current) return;
        setConversations(null);
        setShown(null);
        setFailed(true);
      }
    },
    [base],
  );

  useEffect(() => {
    void look(chosenKey);
    // A tab in the background asks nothing; it looks again as soon as it is seen.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void look(chosenKey);
    }, SEES_EVERY_MS);
    return () => clearInterval(timer);
  }, [look, chosenKey]);

  return (
    <CatoSeesPanel
      conversations={conversations}
      chosen={chosen}
      report={report}
      failed={failed}
      onChoose={(key) => setChosenKey(key)}
      onRefresh={() => void look(chosenKey)}
      agents={agents}
      files={files}
    />
  );
}
