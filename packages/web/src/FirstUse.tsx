import { AccountStart } from "./AccountStart";
import { asksForAccount, onThisComputer, keepAccountLater, readAccountLater } from "./catervasAccount";
import { Chooser } from "./Chooser";
import { WorkspaceProgram, programFor, useWorkspaceProgram } from "./WorkspaceProgram";
import { Check, ChevronRight, ListChecks, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { GitHubConnectButton, GitHubConnectPanel, gitHubWay } from "./GitHubConnect";
import { GitHubMark, withGitHubMarks } from "./WorkspaceGitHub";
import type { FirstUseChoice, HarnessView } from "@catervas/daemon";
import { PROJECT_SYMBOLS } from "./projectSymbols";
import {
  CHOICES,
  checklistChosen,
  checklistShown,
  checklistWorkspace,
  choiceOf,
  type Choice,
  newlyDone,
  offerSuggestion,
  spaceOf,
  stepsFor,
  type Step,
  type StepAction,
} from "./firstUse";
import { store, useCatervas } from "./store";
import { Button, FIELD, LogoLockup } from "./ui";
import { openDirectory } from "./Directory";
import { suggestedWhere } from "./where";
import { workspacePrograms } from "./workspaceProgram";

/**
 * The start page, shown while a person has no workspace (owner, 6 December 2026): the name of their first project, its
 * kind and its agent, then, on the same page once the workspace is made, its GitHub sign-in. The person leaves the
 * page only after that, with "Open the workspace". The kind picks the checklist on the workspace's Home. Asked again
 * from the checklist, once a workspace exists, only the kind is asked.
 *
 * Until 6 December 2026 a person who had answered the question once, or skipped it, came to the welcome page instead,
 * which offered agents in two places and a GitHub step with no button. A person with no workspace now always comes
 * here, so "Skip for now" is offered only where a workspace already exists. For "Something else" the person may
 * describe the project in their own words; Catervas keeps them.
 */
export function FirstUseQuestion({ again = false }: { again?: boolean }) {
  const { groups, firstUse, offers, me, account, accountRead } = useCatervas();
  // Decided once, when the page opens: making the workspace adds one, and the page must not change its questions then.
  const [first] = useState(() => !again && groups.length === 0);
  const [askedAgain] = useState(again);
  const [made, setMade] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [name, setName] = useState("");
  // An earlier answer is kept, also for a person who answered the old question and still has no workspace.
  const [kind, setKind] = useState<FirstUseChoice | null>(firstUse?.use ?? null);
  const [tried, setTried] = useState(false);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [workspaceProgram, setWorkspaceProgram] = useWorkspaceProgram();
  // The optional account comes first (owner, 21 December 2026). Once it is on screen it stays until the person moves on,
  // so that they see that the sign-in worked.
  const [accountStep, setAccountStep] = useState<"undecided" | "shown" | "done">("undecided");
  const [later] = useState(readAccountLater);
  const asks = first && asksForAccount(me, account, later, onThisComputer());
  useEffect(() => {
    if (asks && accountStep === "undecided") setAccountStep("shown");
  }, [asks, accountStep]);
  const nameId = useId();
  const wordsId = useId();
  const github = first ? gitHubWay(offers) : null;
  const madeGroup = made ? (groups.find((group) => group.id === made) ?? null) : null;
  const ready = kind !== null && (!first || name.trim() !== "");
  const onConnected = useCallback(() => setConnected(true), []);
  // Once the workspace is made, the GitHub part below is brought into sight, so that the person sees what comes next.
  const githubPart = useRef<HTMLElement>(null);
  useEffect(() => {
    if (madeGroup) githubPart.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [madeGroup !== null]);

  async function answer() {
    setTried(true);
    if (!ready || busy || made) return;
    setBusy(true);
    try {
      // The kind is saved before the workspace is made, so the workspace's Home opens with its checklist. The
      // question counts as answered only once the person leaves the page, so a refused name keeps them here.
      const own = kind === "other" ? words.trim() : "";
      await store.changeFirstUse({ use: kind, ...(own && { words: own }), hidden: false });
      if (!first) {
        await store.changeFirstUse({ asked: true });
        // The checklist lives on its workspace's Home, so the person is taken there to see it.
        const home = checklistWorkspace(store.snapshot());
        if (home) store.showGroup(home.id, "overview");
        else store.showPage("home");
        return;
      }
      // The page stays open while the workspace is made, for the GitHub part that follows on it.
      store.askFirstUse(true);
      const { withAgent, program } = programFor(workspaceProgram);
      if (!(await store.createGroup(name.trim(), withAgent, program, spaceOf(kind)))) return;
      const groupId = store.snapshot().selectedGroupId;
      if (!groupId) return;
      // The question counts as answered as soon as the workspace exists, so that a reload during the GitHub part, as a
      // phone does on coming back from GitHub, keeps the kind and the checklist (QA, 7 December 2026). The page stays
      // open for the GitHub part until the person leaves it.
      await store.changeFirstUse({ asked: true }, { keepAsking: github !== null });
      if (github === null) await finish(groupId);
      else setMade(groupId);
    } finally {
      setBusy(false);
    }
  }

  async function finish(groupId: string | null = made) {
    store.askFirstUse(false);
    if (groupId) store.showGroup(groupId, "overview");
    else store.showPage("home");
  }

  // Nothing is drawn for the moment in which Catervas learns who is here.
  if (first && !accountRead) return <main className="h-full" aria-busy />;
  if (accountStep === "shown" || (asks && accountStep === "undecided")) {
    return (
      <AccountStart
        onDone={(signedIn) => {
          if (!signedIn) keepAccountLater();
          setAccountStep("done");
        }}
      />
    );
  }

  return (
    <main className="fade-in flex h-full flex-col items-center overflow-y-auto px-4 py-[7vh] md:px-6">
      <form
        className="stagger w-full max-w-2xl"
        onSubmit={(event) => {
          event.preventDefault();
          void answer();
        }}
      >
        {first && <LogoLockup size={48} className="mb-10" arrive />}
        <h1 className="text-[28px] leading-tight font-bold text-balance md:text-[34px]">
          {first ? "Set up your first project" : "What kind of project is it?"}
        </h1>
        <p className="mt-3 max-w-[36rem] text-[15px] leading-relaxed text-ink-2">
          {first ? START_WORDS.lead : START_WORDS.again}
        </p>

        {first && (
          <section className="mt-8" aria-labelledby={`${nameId}-label`}>
            <PartHeading number={1} done={name.trim() !== ""} id={`${nameId}-label`}>
              What is the project called?
            </PartHeading>
            <div className="mt-2.5 pl-8">
              <label htmlFor={nameId} className="sr-only">
                The project's name
              </label>
              <input
                id={nameId}
                className={`${FIELD} h-10 w-full max-w-md text-[15px]`}
                value={name}
                maxLength={60}
                autoFocus
                autoComplete="off"
                disabled={made !== null}
                placeholder="For example: Catervas website, or Habit Tracker"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          </section>
        )}

        <fieldset className={first ? "mt-8" : "mt-7"} disabled={made !== null}>
          {first ? (
            <legend className="contents">
              <PartHeading number={2} done={kind !== null}>
                What kind of project is it?
              </PartHeading>
            </legend>
          ) : (
            <legend className="sr-only">The kind of project</legend>
          )}
          <div className={`mt-3 grid gap-2 sm:grid-cols-2 ${first ? "sm:pl-8" : ""}`}>
            {CHOICES.map((choice) => (
              <KindCard key={choice.id} choice={choice} chosen={kind === choice.id} locked={made !== null} onChoose={() => setKind(choice.id)} />
            ))}
          </div>
          {kind === "other" && (
            <div className={`pop-in mt-3 ${first ? "sm:pl-8" : ""}`}>
              <label htmlFor={wordsId} className="block text-[13px] font-medium">
                The project in a few words <span className="font-normal text-ink-3">(optional)</span>
              </label>
              <input
                id={wordsId}
                className={`${FIELD} mt-1.5 w-full`}
                value={words}
                maxLength={300}
                placeholder="For example: a podcast about local history"
                onChange={(event) => setWords(event.target.value)}
              />
            </div>
          )}
        </fieldset>

        {made === null && (
          <div className={`mt-8 flex flex-wrap items-center gap-x-3 gap-y-2 ${first ? "sm:pl-8" : ""}`}>
            {/* The agent of the new workspace, Cato, on its own line above the button (Cato build 3). */}
            {first && <WorkspaceProgram className="w-full pb-1" value={workspaceProgram} onChange={setWorkspaceProgram} />}
            <Button type="submit" variant="primary" disabled={busy} aria-disabled={!ready} aria-busy={busy} className={ready ? "" : "opacity-60"}>
              {first ? (busy ? "Making the workspace…" : "Make the workspace") : "Use this checklist"}
            </Button>
            {askedAgain && (
              <Button
                variant="quiet"
                onClick={() => {
                  store.askFirstUse(false);
                  // Back to the workspace's Home, where the checklist is, rather than to whatever page lay under this one.
                  const home = checklistWorkspace(store.snapshot());
                  if (home) store.showGroup(home.id, "overview");
                }}
              >
                Cancel
              </Button>
            )}
            {!first && !askedAgain && (
              <Button
                variant="quiet"
                onClick={() => {
                  void store.changeFirstUse({ use: null, asked: true });
                  store.showPage("home");
                }}
              >
                Skip for now
              </Button>
            )}
          </div>
        )}

        {github !== null && (
          <section ref={githubPart} className="mt-10 scroll-mt-6" aria-labelledby={`${nameId}-github`}>
            <PartHeading number={3} done={connected} id={`${nameId}-github`} muted={made === null}>
              {/* GitHub's mark stands for the word, which screen readers and the tooltip keep. */}
              Connect <GitHubMark size={18} label="GitHub" className={made === null ? "text-ink-3" : "text-ink"} />
            </PartHeading>
            <div className="mt-2.5 pl-8">
              {madeGroup === null ? (
                <p className="text-[13px] text-ink-3">{START_WORDS.githubLater}</p>
              ) : (
                <div className="pop-in panel px-4 py-4 text-[13px]">
                  <GitHubConnectPanel group={madeGroup} onConnected={onConnected} />
                </div>
              )}
            </div>
          </section>
        )}

        {made !== null && (
          <div className="pop-in mt-8 flex flex-wrap items-center gap-x-3 gap-y-2 sm:pl-8">
            <Button variant={connected ? "primary" : "plain"} icon={<ChevronRight size={14} aria-hidden />} onClick={() => void finish()}>
              Open the workspace
            </Button>
          </div>
        )}
        {tried && !ready && made === null && (
          <p role="alert" className={`mt-2 text-[13px] text-fail-ink ${first ? "sm:pl-8" : ""}`}>
            {first && name.trim() === "" && kind === null
              ? "Type the project's name and choose its kind first."
              : first && name.trim() === ""
                ? "Type the project's name first."
                : "Choose the kind of project first."}
          </p>
        )}
      </form>
    </main>
  );
}

/** The number of a part of the question, ticked once that part is answered, and its question. */
function PartHeading({ number, done, id, muted = false, children }: { number: number; done: boolean; id?: string; muted?: boolean; children: ReactNode }) {
  return (
    <h2 id={id} className={`flex items-center gap-x-3 text-[16px] font-semibold ${muted ? "text-ink-3" : ""}`}>
      <span
        aria-hidden
        className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold transition-colors ${
          done ? "bg-run text-canvas" : muted ? "border border-line-strong text-ink-3" : "border border-ink text-ink"
        }`}
      >
        {done ? <Check size={12} strokeWidth={3} /> : number}
      </span>
      {children}
    </h2>
  );
}

/** One kind of project, as a choice that looks like a card: its symbol, its name and one line on what it suits. */
function KindCard({ choice, chosen, locked = false, onChoose }: { choice: Choice; chosen: boolean; locked?: boolean; onChoose: () => void }) {
  const Symbol = PROJECT_SYMBOLS[choice.id];
  return (
    <label
      className={`relative flex h-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-[border-color,background-color,box-shadow] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus ${
        locked ? "cursor-default" : "cursor-pointer"
      } ${
        chosen
          ? "border-ink bg-raised shadow-[0_0_0_1px_var(--color-ink)]"
          : locked
            ? "border-line-mid bg-raised opacity-60"
            : "border-line-mid bg-raised hover:border-line-strong hover:bg-hover"
      }`}
    >
      <input type="radio" name="first-use-kind" value={choice.id} checked={chosen} onChange={onChoose} className="sr-only" />
      <span aria-hidden className="inline-flex size-11 shrink-0 items-center justify-center rounded-[10px] bg-sunken">
        <Symbol size={28} />
      </span>
      <span className="min-w-0 pr-5">
        <span className="block text-[14px] font-semibold">{choice.title}</span>
        <span className="mt-0.5 block text-[13px] leading-snug text-pretty text-ink-2">{choice.line}</span>
      </span>
      <span
        aria-hidden
        className={`absolute top-2.5 right-2.5 inline-flex size-4 items-center justify-center rounded-full transition-opacity ${
          chosen ? "bg-ink text-canvas opacity-100" : "opacity-0"
        }`}
      >
        <Check size={10} strokeWidth={3.5} />
      </span>
    </label>
  );
}

/**
 * Watches for checklist steps that have happened and records them, so that
 * they stay ticked. It runs on every page, because a step such as opening the
 * page an agent wrote happens away from the checklist.
 */
export function useFirstUseTicks(): void {
  const state = useCatervas();
  const { firstUse } = state;
  const opened = state.page === "item" ? (state.selectedItem?.itemId ?? null) : null;
  const steps = useMemo(
    () =>
      checklistShown(firstUse)
        ? stepsFor(firstUse.use, {
            agents: state.agents,
            groups: state.groups,
            jobStatuses: state.jobStatuses,
            firstUse,
            modelCenters: state.modelCenters,
          })
        : [],
    [firstUse, state.agents, state.groups, state.jobStatuses, state.offers, state.modelCenters],
  );
  const fresh = firstUse ? newlyDone(steps, firstUse) : [];
  // Opening the page an agent wrote is seen here, wherever the person opened it from.
  const openStep = steps.find((step) => step.id === "open-page");
  const pageButton = openStep?.button?.action;
  if (
    openStep &&
    !openStep.done &&
    pageButton?.kind === "open-page" &&
    opened === pageButton.itemId &&
    firstUse?.ticks["open-page"] === undefined
  ) {
    fresh.push("open-page");
  }
  // Opening Waiting on you, from the rail or the checklist, ticks the step that shows where it is.
  if (
    state.page === "waiting" &&
    steps.some((step) => step.id === "waiting-on-you" && !step.done) &&
    firstUse?.ticks["waiting-on-you"] === undefined
  ) {
    fresh.push("waiting-on-you");
  }
  const key = fresh.join(" ");
  useEffect(() => {
    if (key) void store.changeFirstUse({ ticked: key.split(" ") });
  }, [key]);
}

/** Which agent programs a new agent can run on here: Cato first, which Catervas installs itself, then the others. */
function usable(harnesses: HarnessView[]): HarnessView[] {
  return workspacePrograms(harnesses);
}

/**
 * The checklist for the use the person chose, at the top of Home and of the
 * welcome screen. Each step ticks itself when it has really happened; the
 * person never ticks a box by hand. It can be hidden at any time.
 */
export function Checklist({ groupId }: { groupId: string }) {
  const state = useCatervas();
  const { firstUse } = state;
  if (!checklistShown(firstUse)) return null;
  // Only the Home of the workspace the checklist is about shows it, so that it never seems to be about another one.
  if (checklistWorkspace(state)?.id !== groupId) return null;
  const steps = stepsFor(firstUse.use, {
    agents: state.agents,
    groups: state.groups,
    jobStatuses: state.jobStatuses,
    firstUse,
    modelCenters: state.modelCenters,
  });
  const done = steps.filter((step) => step.done).length;
  const next = steps.find((step) => !step.done) ?? null;
  const choice = choiceOf(firstUse.use);
  const KindSymbol = PROJECT_SYMBOLS[firstUse.use];

  return (
    <section aria-labelledby="first-steps" className="panel pop-in overflow-hidden">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-3">
        <ListChecks size={16} aria-hidden className="text-ink-3" />
        <div className="min-w-0 flex-1">
          <h2 id="first-steps" className="text-[14px] font-semibold">
            First steps · {done} of {steps.length}
          </h2>
          <p className="flex flex-wrap items-center gap-x-1.5 text-[12px] text-ink-3">
            <KindSymbol size={14} className="shrink-0" />
            <span>{choice.title}.</span>
            <button type="button" className="underline underline-offset-2 hover:text-ink" onClick={() => store.askFirstUse(true)}>
              Choose another
            </button>
          </p>
        </div>
        <Button variant="quiet" iconOnly aria-label="Hide the checklist" title="Hide the checklist" icon={<X size={16} aria-hidden />} onClick={() => void hideChecklist()} />
      </header>
      <div
        className="h-1 bg-sunken"
        role="progressbar"
        aria-label="Steps done"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={done}
      >
        <div className="h-full bg-run transition-[width] duration-500" style={{ width: `${(done / steps.length) * 100}%` }} />
      </div>

      {next === null ? (
        <div className="px-4 py-4">
          <p className="text-[14px] font-semibold">Your first piece of work is done.</p>
          <p className="mt-1 max-w-prose text-[13px] text-ink-2">
            Next, ask the agent to put work on the Board, or make a workspace for another project from the switcher at the
            top left.
          </p>
          <Button className="mt-3" onClick={() => void store.changeFirstUse({ hidden: true })}>
            Close the checklist
          </Button>
        </div>
      ) : (
        <ol className="divide-y divide-line">
          {steps.map((step, index) => (
            <StepRow key={step.id} step={step} number={index + 1} current={step === next} />
          ))}
        </ol>
      )}
    </section>
  );
}

/** Hide the checklist, and say where it comes back from. */
async function hideChecklist(): Promise<void> {
  await store.changeFirstUse({ hidden: true });
  store.tell(CHECKLIST_WORDS.hidden, () => void store.changeFirstUse({ hidden: false }));
}

/** Words of the start page, kept together so that the tests can read them. */
export const START_WORDS = {
  /** The one line under the heading: the core message, that nothing crosses between projects. */
  lead: "Every project gets its own workspace and agent. Nothing from one project reaches another.",
  again: "The kind decides the steps of your checklist.",
  /** Under the GitHub part while the workspace is not made yet. */
  githubLater: "After the workspace is made.",
};

/** Words of the checklist, kept together so that the tests can read them. */
export const CHECKLIST_WORDS = {
  hidden: "The checklist is hidden. First steps, at the foot of the sidebar, shows it again.",
  rowHidden: "Show",
};

function StepRow({ step, number, current }: { step: Step; number: number; current: boolean }) {
  return (
    <li className={`flex items-start gap-3 px-4 py-3 ${current ? "bg-raised" : ""}`}>
      <span
        aria-hidden
        className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
          step.done ? "bg-run text-canvas" : current ? "border border-ink text-ink" : "border border-line-strong text-ink-3"
        }`}
      >
        {step.done ? <Check size={12} strokeWidth={3} /> : number}
      </span>
      <div className="min-w-0 flex-1">
        <p className={`text-[13px] font-medium ${step.done ? "text-ink-3 line-through decoration-ink-3/50" : ""}`}>
          <span className="sr-only">{step.done ? "Done: " : "To do: "}</span>
          {withGitHubMarks(step.title)}
        </p>
        {!step.done && step.explain && <p className="mt-0.5 max-w-prose text-[12px] text-pretty text-ink-2">{withGitHubMarks(step.explain, 12)}</p>}
        {current && step.button && <StepButton action={step.button.action} label={step.button.label} />}
      </div>
    </li>
  );
}

/** The button that takes the person to where the step is done, or does it right here when it is small. */
function StepButton({ action, label }: { action: StepAction; label: string }) {
  const { harnesses, containers, groups, offers } = useCatervas();
  const [name, setName] = useState(action.kind === "make-workspace" ? action.name : "");
  const [workspaceProgram, setWorkspaceProgram] = useWorkspaceProgram();
  const programs = usable(harnesses);
  const [program, setProgram] = useState(programs[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const nameId = useId();

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  }

  switch (action.kind) {
    case "make-workspace":
      return (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            // The person comes back to the checklist, where the next step is waiting.
            if (name.trim())
              void run(() =>
                store.createGroup(name.trim(), programFor(workspaceProgram).withAgent, programFor(workspaceProgram).program, action.space).then((made) => {
                  // The new workspace's Home holds the checklist, so the next step is in sight.
                  const groupId = store.snapshot().selectedGroupId;
                  if (made && groupId) store.showGroup(groupId, "overview");
                  else store.showPage("home");
                }),
              );
          }}
        >
          <label htmlFor={nameId} className="sr-only">
            The workspace's name
          </label>
          <input id={nameId} className={`${FIELD} w-56 max-w-full`} value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
          <WorkspaceProgram className="w-full" value={workspaceProgram} onChange={setWorkspaceProgram} />
          <Button type="submit" variant="primary" disabled={busy || name.trim() === ""} aria-busy={busy}>
            Make the workspace
          </Button>
        </form>
      );
    case "github": {
      const group = groups.find((each) => each.id === action.groupId);
      if (!group || gitHubWay(offers) === null) return null;
      return <GitHubConnectButton group={group} label={label} onConnected={tickGitHub} />;
    }
    case "add-agent": {
      const where = suggestedWhere(containers && (programs.find((each) => each.id === program)?.container ?? false), store.lastWhere);
      if (programs.length === 0) {
        return (
          <p className="mt-2 text-[12px] text-ink-2">
            No agent program was found on this computer yet. Install one, such as Claude Code, then come back here.
          </p>
        );
      }
      return (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() =>
              store
                .createAgent(
                  program,
                  where,
                  false,
                  action.groupId,
                  name.trim() || undefined,
                )
                .then(() => store.showGroup(action.groupId, "overview")),
            );
          }}
        >
          <label className="block text-[12px]">
            <span className="block text-ink-2">Its name (optional)</span>
            <input className={`${FIELD} mt-1 w-48 max-w-full`} value={name} maxLength={40} placeholder="For example: Ada" onChange={(event) => setName(event.target.value)} />
          </label>
          {programs.length > 1 && (
            <label className="block text-[12px]">
              <span className="block text-ink-2">Its agent program</span>
              <Chooser
                look="field"
                label="Its agent program"
                className="mt-1"
                value={program}
                onChange={setProgram}
                choices={programs.map(({ id, name }) => ({ value: id, name, program: id }))}
              />
            </label>
          )}
          <Button type="submit" variant="primary" disabled={busy} aria-busy={busy}>
            {busy ? "Adding…" : label}
          </Button>
          <p className="w-full text-[12px] text-ink-3">
            {where === "docker"
              ? "It runs in a container of its own."
              : "It runs on this computer, so it is not separated from your files or your other agents. Start Docker to give it a container instead."}
          </p>
        </form>
      );
    }
    default:
      return (
        <Button className="mt-2" variant="primary" icon={<ChevronRight size={14} aria-hidden />} onClick={() => go(action)}>
          {label}
        </Button>
      );
  }
}

/** Tick the GitHub step once the workspace is seen signed in. */
function tickGitHub(): void {
  if (store.snapshot().firstUse?.ticks.github === undefined) void store.changeFirstUse({ ticked: ["github"] });
}

/** Take the person to where a step is done. */
function go(action: StepAction): void {
  switch (action.kind) {
    case "sign-in": {
      // A Cato agent on this computer gets its model from its chat, where "Connect Cato to a model" waits (Cato build
      // 3). Anywhere else the key goes straight in the agent's own Model center, on its tab.
      const { agents } = store.snapshot();
      const agent = agents.find((each) => each.id === action.agentId);
      if (agent?.harness.id === "goose") void store.selectAgent(action.agentId);
      else if (agent?.group) store.openModelCenter(agent.group.id, agent.id);
      return;
    }
    case "chat":
      if (action.suggestion) offerSuggestion(action.agentId, action.suggestion);
      void store.selectAgent(action.agentId);
      return;
    case "open-page":
      store.showItem(action.groupId, action.itemId);
      return;
    case "library":
      openDirectory();
      return;
    case "workspace":
      store.showGroup(action.groupId, action.tab);
      return;
    case "agent-access":
      store.openSettings(action.agentId, "access");
      return;
    case "waiting":
      store.showPage("waiting");
      return;
    case "make-workspace":
    case "add-agent":
    case "github":
      return;
  }
}

/**
 * A row at the foot of the sidebar that keeps the checklist in sight from every page. It stays while the checklist is
 * hidden, as the way to show it again, until every step is done.
 */
export function FirstStepsRow({ className, onShown }: { className: string; onShown?: () => void }) {
  const state = useCatervas();
  const { firstUse } = state;
  if (!checklistChosen(firstUse)) return null;
  const steps = stepsFor(firstUse.use, {
    agents: state.agents,
    groups: state.groups,
    jobStatuses: state.jobStatuses,
    firstUse,
    modelCenters: state.modelCenters,
  });
  const done = steps.filter((step) => step.done).length;
  const group = checklistWorkspace(state);
  if (group === null || (firstUse.hidden && done === steps.length)) return null;
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        if (firstUse.hidden) void store.changeFirstUse({ hidden: false });
        store.showGroup(group.id, "overview");
        // On a phone the list covers the page, so the workspace's Home is brought forward.
        onShown?.();
      }}
    >
      <ListChecks size={16} aria-hidden />
      <span className="flex-1">First steps</span>
      <span className="text-[12px] text-ink-3">{firstUse.hidden ? CHECKLIST_WORDS.rowHidden : `${done} of ${steps.length}`}</span>
    </button>
  );
}

/** After "Skip for now": one quiet link that offers the question again, until the first agent exists. */
export function FirstUseInvite() {
  const { firstUse, agents } = useCatervas();
  if (!firstUse || !firstUse.asked || firstUse.use !== null || agents.length > 0) return null;
  return (
    <p className="text-[13px]">
      <button type="button" className="inline-flex items-center gap-1.5 font-medium text-ink underline underline-offset-2" onClick={() => store.askFirstUse(true)}>
        <ListChecks size={14} aria-hidden />
        Set up your first project
      </button>
    </p>
  );
}
