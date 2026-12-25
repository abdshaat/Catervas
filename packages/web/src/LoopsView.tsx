import { useEffect, useState } from "react";
import type { AgentView, LoopSettings, LoopTemplateView, LoopView } from "@catervas/daemon";
import { loopDraftKey } from "./loopDrafts";
import { LoopEditor } from "./LoopEditor";
import { LoopList, loopNameId } from "./LoopList";
import { copyOfLoop, draftFromTemplate, emptyLoop, type LoopDraft } from "./loops";
import { TemplateSetup } from "./LoopTemplates";
import { store, useCatervas } from "./store";

/**
 * The Loops tab of an agent, beside Skills: work the agent repeats round after round until its yes-or-no question
 * is answered no, as "take the most urgent open issue and fix it, as long as there are open issues". It stops by
 * itself at its limit and asks the person whether to go on.
 *
 * This file reads the loops and knows which of the tab's three screens is open. Each screen has a file of its own:
 * LoopList.tsx (the loops, the box to describe one and the templates), LoopTemplates.tsx (the templates and the
 * questions one can ask) and LoopEditor.tsx (one loop, made or changed). The words and the order are in loops.ts, and
 * the unsaved words in loopDrafts.ts.
 */

/** Read an agent's loops, again whenever a run changes, and every few seconds while one of them is going. */
function useLoops(agentId: string): { loops: LoopView[] | null; problem: string | null; reload: () => void } {
  const { jobStatuses } = useCatervas();
  const [loops, setLoops] = useState<LoopView[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let current = true;
    store.agentLoops(agentId).then(
      (list) => {
        if (!current) return;
        setLoops(list);
        setProblem(null);
      },
      (error: Error) => current && setProblem(error.message),
    );
    return () => {
      current = false;
    };
  }, [agentId, jobStatuses, tick]);
  const going = loops?.some((loop) => loop.state !== "stopped") ?? false;
  useEffect(() => {
    if (!going) return;
    // The round and the time worked change without a run beginning or ending.
    const timer = setInterval(() => setTick((value) => value + 1), 3000);
    return () => clearInterval(timer);
  }, [going]);
  return { loops, problem, reload: () => setTick((value) => value + 1) };
}

/**
 * Where the tab is: the list, which also holds the box to describe a new loop and the templates (idea 13 on the
 * page "Product Ideas", 25 November 2026: no New loop to press before writing); answering a template's setup
 * questions; or a loop being written, new or saved.
 */
type Place =
  | { kind: "list" }
  | { kind: "setup"; template: LoopTemplateView }
  | { kind: "new"; draft: LoopDraft; from: string }
  | { kind: "edit"; id: string; asTemplate?: boolean };

export function LoopsView({ agent }: { agent: AgentView }) {
  const { loops, problem, reload } = useLoops(agent.id);
  const [place, setPlace] = useState<Place>({ kind: "list" });
  const [settings, setSettings] = useState<LoopSettings | null>(null);
  /** The loop the person comes back from: the keyboard goes to its row, which says why it did not start, if it did not. */
  const [landed, setLanded] = useState<{ id: string; problem: string | null } | null>(null);
  useEffect(() => {
    store.loopSettings().then(setSettings, () => setSettings({ rounds: 20, minutes: 120 }));
  }, []);
  const onList = place.kind === "list";
  const landedShown = onList && landed !== null && (loops?.some((loop) => loop.id === landed.id) ?? false);
  useEffect(() => {
    if (landedShown) document.getElementById(loopNameId(landed!.id))?.focus();
    // Once for each return to the list, not each time the loops are read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landedShown, landed]);
  const editing = place.kind === "edit" ? (loops?.find((loop) => loop.id === place.id) ?? null) : null;
  const back = (saved?: { id: string; problem: string | null }) => {
    setLanded(saved ?? (place.kind === "edit" ? { id: place.id, problem: null } : null));
    setPlace({ kind: "list" });
    if (saved) reload();
  };
  const defaults = settings ?? { rounds: 20, minutes: 120 };
  const fromTemplate = (template: LoopTemplateView, answers: Record<string, string>) =>
    setPlace({ kind: "new", draft: draftFromTemplate(template, answers, defaults), from: template.id });
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="max-w-5xl px-4 pt-5 pb-12 md:px-6">
        {place.kind === "setup" ? (
          <TemplateSetup template={place.template} onBack={() => back()} onDone={(answers) => fromTemplate(place.template, answers)} />
        ) : (place.kind === "new" || (place.kind === "edit" && editing)) && settings ? (
          <LoopEditor
            key={place.kind === "new" ? place.from : place.id}
            agent={agent}
            loop={editing}
            start={place.kind === "new" ? place.draft : undefined}
            draftKey={loopDraftKey(agent.id, place.kind === "new" ? `new ${place.from}` : place.id)}
            asTemplate={place.kind === "edit" && place.asTemplate === true}
            canStart={!loops?.some((loop) => loop.state !== "stopped")}
            settings={settings}
            onClose={back}
          />
        ) : (
          <LoopList
            agent={agent}
            loops={loops}
            problem={problem}
            landed={landed}
            onScratch={() => setPlace({ kind: "new", draft: emptyLoop(defaults), from: "scratch" })}
            onTemplate={(template) => (template.questions.length > 0 ? setPlace({ kind: "setup", template }) : fromTemplate(template, {}))}
            onCopy={(loop) => setPlace({ kind: "new", draft: copyOfLoop(loop), from: `copy ${loop.id}` })}
            onOpen={(id, asTemplate = false) => setPlace({ kind: "edit", id, asTemplate })}
            reload={reload}
          />
        )}
      </div>
    </div>
  );
}
