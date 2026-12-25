import { ChevronRight, Info } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentView, GroupView, UsageDays, UsageThread, UsageThreadView, UsageTotals, UsageView } from "@catervas/daemon";
import { Chooser } from "./Chooser";
import { store } from "./store";
import { Button } from "./ui";
import { LONG_CONTEXT, PERIODS, costWords, dayWords, kindRows, modelName, percentWords, periodWords, stateWords, threadName, tokenWords, type KindRow } from "./usageLogic";

/** How often the page asks how far the reading is, and how often it reads again while it stays open. */
const ASK_MS = 700;
const AGAIN_MS = 30_000;

/**
 * How many tokens each thread draws, and on what (owner, 24 December 2026; design "Usage in Settings"). Catervas reads
 * the records in the background, so the page shows the numbers that are ready and says how far the reading is.
 */
export function Usage({ agents, groups, space }: { agents: AgentView[]; groups: GroupView[]; space: string | null }) {
  const [days, setDays] = useState<UsageDays>(7);
  const [group, setGroup] = useState(space ?? "");
  const [agent, setAgent] = useState("");
  const [view, setView] = useState<UsageView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  // An answer for an earlier choice can come after the one for this choice.
  const asked = useRef(0);

  const ask = useCallback(async () => {
    const mine = ++asked.current;
    const next = await store.tokenUsage({ days, group, agent });
    if (mine !== asked.current) return;
    setFailed("error" in next ? next.error : null);
    if (!("error" in next)) setView(next);
  }, [days, group, agent]);
  useEffect(() => void ask(), [ask]);
  useEffect(() => {
    const again = () => void store.measureUsage().then(() => ask());
    again();
    const timer = setInterval(again, AGAIN_MS);
    return () => clearInterval(timer);
  }, [ask]);
  const reading = view?.reading ?? null;
  useEffect(() => {
    if (!reading) return;
    const timer = setTimeout(() => void ask(), ASK_MS);
    return () => clearTimeout(timer);
  }, [view, ask]);

  const here = agents.filter((each) => !group || each.group?.id === group);
  const groupName = groups.find((each) => each.id === group)?.name;
  const agentName = here.find((each) => each.id === agent)?.name;
  const period = periodWords(days);
  const largest = view?.threads[0];
  const nothing = view !== null && view.threads.length === 0 && view.totals.tokens === 0;

  return (
    <div className="text-[13px]">
      <h2 className="text-[22px] font-semibold tracking-tight">Usage</h2>
      <p className="mt-1 max-w-prose text-ink-3">The tokens that each thread draws, and on what. Input, cache and output tokens count together.</p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span role="radiogroup" aria-label="Period" className="flex gap-0.5 rounded-lg bg-active p-0.5">
          {PERIODS.map((each) => (
            <button
              key={each.days}
              type="button"
              role="radio"
              aria-checked={days === each.days}
              onClick={() => setDays(each.days)}
              className={`h-7 rounded-md px-2.5 font-medium pointer-coarse:h-10 ${days === each.days ? "bg-canvas text-ink shadow-sm" : "text-ink-3 hover:text-ink"}`}
            >
              {each.label}
            </button>
          ))}
        </span>
        {groups.length > 0 && (
          <Chooser
            label="Workspace"
            look="field"
            className="!w-44"
            value={group}
            choices={[{ value: "", name: "All workspaces" }, ...groups.map((each) => ({ value: each.id, name: each.name }))]}
            onChange={(value) => {
              setGroup(value);
              setAgent("");
            }}
          />
        )}
        {here.length > 1 && (
          <Chooser
            label="Agent"
            look="field"
            className="!w-44"
            value={agent}
            choices={[{ value: "", name: "All agents" }, ...here.map((each) => ({ value: each.id, name: each.name, agent: { id: each.id, name: each.name } }))]}
            onChange={setAgent}
          />
        )}
      </div>

      <p role="status" className="mt-3 mb-2 min-h-[18px] text-[12px] text-ink-3">
        {reading && reading.total > 0 ? `Reads the records: ${reading.done} of ${reading.total}. The numbers grow until then.` : ""}
      </p>
      {(failed || (view !== null && view.failed > 0)) && (
        <p role="alert" className="mb-3 text-fail-ink">
          {failed ? `Catervas could not count the tokens. ${failed}` : `Catervas could not read ${view!.failed === 1 ? "1 record" : `${view!.failed} records`}, so the totals are too low.`}
        </p>
      )}

      {nothing && !reading && (
        <div className="rounded-xl border border-dashed border-line-mid px-6 py-9 text-center">
          <p className="text-[15px] font-semibold">{days === 1 ? "No use today yet" : days === 0 ? "No use yet" : `No use in the ${period}`}</p>
          <p className="mx-auto mt-1 max-w-[420px] text-ink-3">
            A thread shows here after its agent finishes one request.{days === 0 ? "" : " Choose a longer period to see earlier threads."}
          </p>
        </div>
      )}

      {view && !nothing && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Tile label={`Tokens, ${period}`} value={tokenWords(view.totals.tokens)}>
              {`${view.measured === 1 ? "1 thread" : `${view.measured} threads`}${view.unmeasured > 0 ? ` · ${view.unmeasured} not measured` : ""}`}
            </Tile>
            {largest && largest.tokens !== null && (
              <Tile label="Largest thread" value={percentWords(largest.tokens, view.totals.tokens)} unit="of all use">
                {threadName(largest)}
              </Tile>
            )}
            {view.cost && (
              <Tile label="Cost at API prices" value={costWords(view.cost.usd)}>
                {view.from === null || view.cost.since > view.from ? `Since ${dayWords(view.cost.since)}. ` : ""}On a subscription, it is not a bill.
              </Tile>
            )}
          </div>

          {view.totals.tokens > 0 && (
            <>
              <Heading title="Tokens by kind of work">
                {agentName ? `All threads of ${agentName}` : groupName ? `All threads of ${groupName}` : "All threads"}, {period}. Each request counts under what it did.
              </Heading>
              <Kinds rows={kindRows(view.kinds)} total={view.totals.tokens} about />
              <div className="mt-4 border-t border-line pt-4">
                <p>
                  <b className="font-semibold">{percentWords(view.totals.cacheRead, view.totals.tokens, 1)} of the tokens are prompt cache reads.</b> Each request sends the whole context again. The cached part costs a
                  fraction of the input price.
                </p>
                <CacheMeter totals={view.totals} />
              </div>
            </>
          )}

          <Heading title="Threads">The thread that draws most comes first. Settled threads and job runs are in the list too. Press a thread to see its parts.</Heading>
          <ul className="overflow-hidden rounded-xl border border-line">
            {view.threads.map((thread) => {
              const key = `${thread.agentId} ${thread.sessionId}`;
              return (
                <ThreadRow
                  key={key}
                  thread={thread}
                  days={days}
                  total={view.totals.tokens}
                  top={largest?.tokens ?? 0}
                  open={opened === key}
                  onToggle={() => setOpened(opened === key ? null : key)}
                />
              );
            })}
          </ul>
          {view.more > 0 && <p className="mt-2 text-[12px] text-ink-3">{view.more === 1 ? "1 more thread is" : `${view.more} more threads are`} in the totals and not in this list.</p>}
        </>
      )}

      {view && (
        <div className="mt-8 space-y-1 border-t border-line pt-4 text-[12.5px] text-ink-3">
          <h3 className="font-semibold text-ink-2">How Catervas counts</h3>
          <p>Source: the session records of Claude Code on this computer. Catervas counts each API request one time.</p>
          <p>Tokens of a request = input + cache write + cache read + output.</p>
          <p>The thinking tokens of a request give its Reasoning share. The rest goes to the tool calls of the request, or to Replies.</p>
          <p>The totals are the numbers that the API reports. The split by kind of work is an estimate.</p>
          <p>
            {view.since ? `Counted since ${dayWords(view.since)}, the oldest record that Catervas read. ` : ""}Catervas measures only Claude Code yet.
          </p>
        </div>
      )}
    </div>
  );
}

function Tile({ label, value, unit, children }: { label: string; value: string; unit?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-line px-3.5 py-3">
      <p className="text-[12px] font-medium text-ink-3">{label}</p>
      <p className="tabular mt-0.5 truncate text-[22px] leading-tight font-semibold tracking-tight">
        {value}
        {unit && <span className="ml-1 text-[13px] font-medium tracking-normal text-ink-3">{unit}</span>}
      </p>
      <p className="mt-0.5 line-clamp-2 text-[12px] text-ink-3">{children}</p>
    </div>
  );
}

function Heading({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-8 mb-3">
      <h3 className="text-[15px] font-semibold">{title}</h3>
      <p className="text-ink-3">{children}</p>
    </div>
  );
}

function Bar({ part, whole }: { part: number; whole: number }) {
  return (
    <span aria-hidden className="block min-w-0">
      <span className="block h-2 min-w-[3px] rounded-r bg-ink-2" style={{ width: `${whole > 0 ? (part / whole) * 100 : 0}%` }} />
    </span>
  );
}

const PART_LINE = "flex items-baseline justify-between gap-3 pl-3.5 text-[12.5px] text-ink-3";

function Kinds({ rows, total, about = false, inside }: { rows: KindRow[]; total: number; about?: boolean; inside?: (row: KindRow) => React.ReactNode }) {
  const top = rows[0]?.tokens ?? 0;
  return (
    <ul className="space-y-2.5">
      {rows.map((row) => (
        <li key={row.id}>
          <div className="grid grid-cols-[minmax(0,1fr)_72px_44px] items-center gap-x-3 sm:grid-cols-[minmax(0,240px)_minmax(0,1fr)_72px_44px]">
            <span className="min-w-0">
              <span className="block truncate">{row.name}</span>
              {about && <span className="block truncate text-[12px] text-ink-3">{row.about}</span>}
            </span>
            <span className="max-sm:hidden">
              <Bar part={row.tokens} whole={top} />
            </span>
            <span className="tabular text-right whitespace-nowrap">{tokenWords(row.tokens)}</span>
            <span className="tabular text-right text-[12.5px] text-ink-3">{percentWords(row.tokens, total)}</span>
          </div>
          {row.parts.length > 0 && (
            <ul className="mt-1.5 space-y-1">
              {row.parts.map((part) => (
                <li key={part.name} className={PART_LINE}>
                  <span className="min-w-0 truncate">{about ? `${part.name} · ${part.about}` : part.name}</span>
                  <span className="tabular whitespace-nowrap">{tokenWords(part.tokens)}</span>
                </li>
              ))}
            </ul>
          )}
          {inside?.(row)}
        </li>
      ))}
    </ul>
  );
}

function CacheMeter({ totals }: { totals: UsageTotals }) {
  const parts = [
    { name: "Cache read", tokens: totals.cacheRead, colour: "bg-line-mid" },
    { name: "Cache write and uncached input", tokens: totals.cacheWrite + totals.input, colour: "bg-ink-3" },
    { name: "Output", tokens: totals.output, colour: "bg-ink" },
  ];
  return (
    <>
      <div aria-hidden className="my-2 flex h-2 gap-0.5 overflow-hidden rounded">
        {parts.map((part) => (
          <span key={part.name} className={`h-2 min-w-1 ${part.colour}`} style={{ flexGrow: part.tokens, flexBasis: 0 }} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
        {parts.map((part) => (
          <li key={part.name} className="flex items-center gap-1.5">
            <span aria-hidden className={`size-2 rounded-sm ${part.colour}`} />
            {part.name}
            <span className="tabular text-ink-3">
              {tokenWords(part.tokens)} · {percentWords(part.tokens, totals.tokens, 1)}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function ThreadRow({ thread, days, total, top, open, onToggle }: { thread: UsageThread; days: UsageDays; total: number; top: number; open: boolean; onToggle: () => void }) {
  const state = stateWords(thread);
  const model = modelName(thread.model);
  const facts = [thread.agentName, thread.tokens === null ? thread.program : model].filter((each) => each !== null);
  return (
    <li className={`border-t border-line first:border-t-0 ${open ? "bg-sidebar" : ""}`}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="grid w-full grid-cols-[16px_minmax(0,1fr)_72px_40px] items-center gap-x-3 py-2.5 pr-3.5 pl-2.5 text-left transition-colors hover:bg-hover sm:grid-cols-[16px_minmax(0,1fr)_128px_72px_40px]"
      >
        <ChevronRight size={15} aria-hidden className={`text-ink-3 transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-medium">{threadName(thread)}</span>
          <span className="flex items-center gap-1.5 truncate text-[12px] text-ink-3">
            {state && (
              <>
                {thread.working && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-work" />}
                <span className={thread.working ? "text-work-ink" : ""}>{state}</span>
                <span aria-hidden>·</span>
              </>
            )}
            <span className="truncate">{facts.join(" · ")}</span>
          </span>
        </span>
        <span className="min-w-0 max-sm:hidden">
          {thread.tokens === null ? (
            <span className="rounded-full bg-active px-2 py-0.5 text-[11.5px] font-medium text-ink-2">Not measured yet</span>
          ) : (
            <>
              <span className="mb-1 block text-[12px] text-ink-3">{thread.requests === 1 ? "1 request" : `${thread.requests.toLocaleString("en-US")} requests`}</span>
              <Bar part={thread.tokens} whole={top} />
            </>
          )}
        </span>
        <span className="tabular text-right font-medium whitespace-nowrap">{thread.tokens === null ? <span className="text-ink-3">–</span> : tokenWords(thread.tokens)}</span>
        <span className="tabular text-right text-[12.5px] text-ink-3">{thread.tokens === null ? "" : percentWords(thread.tokens, total)}</span>
      </button>
      {open && (
        <div className="px-3.5 pt-1 pb-4 sm:pl-[38px]">
          {thread.sessionId === null ? (
            <p className="text-ink-2">These records belong to no thread in Catervas. You deleted the thread, or Claude Code ran in the terminal.</p>
          ) : thread.tokens === null ? (
            <p className="text-ink-2">Catervas does not measure {thread.program} threads yet. This thread is not in the totals above.</p>
          ) : (
            <ThreadParts key={days} thread={thread} sessionId={thread.sessionId} days={days} />
          )}
          {thread.sessionId !== null && (
            <div className="mt-3.5">
              <Button dense onClick={() => store.openConversation(thread.agentId, thread.sessionId!)}>
                Open thread
              </Button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** What one thread drew: its kinds of work, its sub-agents by name, its cache use and its context now. */
function ThreadParts({ thread, sessionId, days }: { thread: UsageThread; sessionId: string; days: UsageDays }) {
  const [view, setView] = useState<UsageThreadView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void store.threadUsage(thread.agentId, sessionId, days).then((next) => {
      if (!current) return;
      setFailed("error" in next ? next.error : null);
      if (!("error" in next)) setView(next);
    });
    return () => {
      current = false;
    };
    // The thread's total changes when Catervas read more of it.
  }, [thread.agentId, sessionId, days, thread.tokens]);
  if (failed) return <p role="alert" className="text-fail-ink">{failed}</p>;
  if (!view) return <p className="text-ink-3">Loading…</p>;
  const count = view.subAgents.length;
  const helpers = view.subAgents.reduce((sum, each) => sum + each.tokens, 0);
  return (
    <>
      <p className="mb-3.5 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-ink-3">
        <span>
          Started <b className="font-medium text-ink">{new Date(view.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "long" })}</b>
        </span>
        {view.context !== null && (
          <span>
            Context now <b className="font-medium text-ink">{view.context.toLocaleString("en-US")} tokens</b>
          </span>
        )}
        {count > 0 && (
          <span>
            <b className="font-medium text-ink">{count}</b> {count === 1 ? "sub-agent" : "sub-agents"}
          </span>
        )}
      </p>
      <Kinds
        rows={kindRows(view.kinds)}
        total={view.totals.tokens}
        inside={(row) =>
          row.id === "subagents" &&
          count > 0 && (
            <ul className="mt-1.5 space-y-1">
              {view.subAgents.map((each) => (
                <li key={each.id} className={PART_LINE}>
                  <span className="min-w-0 truncate">{[each.name ?? "Sub-agent", modelName(each.model)].filter(Boolean).join(" · ")}</span>
                  <span className="tabular whitespace-nowrap">{tokenWords(each.tokens)}</span>
                </li>
              ))}
              {row.tokens > helpers && (
                <li className={PART_LINE}>
                  <span className="min-w-0 truncate">Requests of the thread that start them</span>
                  <span className="tabular whitespace-nowrap">{tokenWords(row.tokens - helpers)}</span>
                </li>
              )}
            </ul>
          )
        }
      />
      <div className="mt-4 border-t border-line pt-4">
        <CacheMeter totals={view.totals} />
      </div>
      {view.context !== null && view.context >= LONG_CONTEXT && (
        <p className="mt-4 flex gap-2.5 rounded-lg border border-line bg-canvas px-3 py-2.5 text-ink-2">
          <Info size={15} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
          <span>
            The context is {view.context.toLocaleString("en-US")} tokens, and each request reads it again. After the cache expires, the next request writes all of it again. Use /compact or a new thread for the next
            subject.
          </span>
        </p>
      )}
    </>
  );
}
