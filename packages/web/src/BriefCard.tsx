import { ListChecks, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { WorkspaceItemSummary, WorkspaceThread } from "@catervas/daemon";
import { todayBrief } from "./brief";
import { Chooser } from "./Chooser";
import { Panel, PanelEmpty } from "./Dashboard";
import { call, store } from "./store";
import { openThread } from "./Threads";
import { Button } from "./ui";

const sources = [
  { value: "all", name: "All" },
  { value: "threads", name: "Threads" },
  { value: "artifacts", name: "Artifacts" },
];

function savedSource(key: string): string {
  try {
    const value = localStorage.getItem(key);
    if (value === "threads" || value === "artifacts") return value;
  } catch {
    // Storage is optional.
  }
  return "all";
}

/** A local day can be shorter or longer than 24 hours. Also check when a sleeping tab returns. */
function useToday() {
  const [day, setDay] = useState(() => new Date().toDateString());
  useEffect(() => {
    const check = () => setDay(new Date().toDateString());
    const next = new Date().setHours(24, 0, 0, 0);
    const timer = window.setTimeout(check, Math.max(0, next - Date.now()));
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [day]);
  return day;
}

export function BriefCard({ groupId, hasThreads, hasArtifacts }: { groupId: string; hasThreads: boolean; hasArtifacts: boolean }) {
  const key = `catervas.home.brief.${groupId}`;
  const [choice, setChoice] = useState(() => savedSource(key));
  const source = !hasThreads ? "artifacts" : !hasArtifacts ? "threads" : choice;
  const day = useToday();
  const [refresh, setRefresh] = useState(0);
  // A new choice or day must never show the previous result, even before the effect runs.
  const request = `${groupId}:${day}:${source}:${refresh}`;
  const [result, setResult] = useState<{ request: string; lines: ReturnType<typeof todayBrief> | "error" }>();
  const lines = result?.request === request ? result.lines : null;

  useEffect(() => {
    let current = true;
    const base = `/api/groups/${groupId}`;
    void Promise.all([
      source === "threads" ? [] : call<WorkspaceItemSummary[]>("GET", base + "/artifacts"),
      source === "artifacts" ? { threads: [] } : call<{ threads: WorkspaceThread[] }>("GET", base + "/threads"),
    ]).then(([items, { threads }]) => {
      if (current) setResult({ request, lines: todayBrief(items, threads, Date.now()) });
    }).catch(() => {
      if (current) setResult({ request, lines: "error" });
    });
    return () => {
      current = false;
    };
  }, [groupId, source, request]);

  function choose(value: string) {
    setChoice(value);
    try {
      localStorage.setItem(key, value);
    } catch {
      // The choice still holds for this visit.
    }
  }

  return (
    <Panel
      title="Brief"
      icon={<ListChecks size={15} aria-hidden />}
      action={
        <>
          <span className="mr-1 text-[12px] text-ink-3">Today</span>
          {hasThreads && hasArtifacts && (
            <Chooser label="Include in Brief" look="field" className="h-7 w-auto px-2 text-[12px]" value={source} choices={sources} onChange={choose} />
          )}
          <Button
            variant="quiet"
            dense
            title="Refresh Brief"
            aria-label="Refresh"
            disabled={lines === null}
            onClick={() => setRefresh((n) => n + 1)}
            icon={<RefreshCw size={14} aria-hidden className={lines === null ? "motion-safe:animate-spin" : ""} />}
          >
            <span className="max-sm:hidden">Refresh</span>
          </Button>
        </>
      }
    >
      <div aria-live="polite" aria-busy={lines === null}>
        {lines === null ? <PanelEmpty>One moment…</PanelEmpty> : lines === "error" ? (
          <p role="alert" className="px-4 py-3 text-[13px] text-ink-2">Catervas cannot load Brief. Press Refresh to retry.</p>
        ) : !lines.length ? <PanelEmpty>No changes today.</PanelEmpty> : (
          <ul aria-label="Today’s changes" className="py-1">
            {lines.map((line) => (
              <li key={"itemId" in line ? line.itemId : `${line.agentId}-${line.sessionId}`}>
                <button
                  type="button"
                  className="flex w-full items-baseline gap-3 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-hover"
                  onClick={() => "itemId" in line ? store.showItem(groupId, line.itemId) : openThread(line, (id) => void store.selectAgent(id))}
                >
                  <span className="shrink-0 text-[12px] text-ink-3 sm:w-32">{line.label}</span>
                  <span className="truncate font-medium">{line.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
