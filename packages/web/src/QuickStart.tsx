import { ArrowRight, Check, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { KindMark } from "./ModelCenter";
import { InstallFailed, InstallWait } from "./Installing";
import { PlanSignIn } from "./PlanSignIn";
import { QUICK_WORDS as WORDS, START_IDEAS, START_NAME, startPrograms, type StartProgram, type StartStep } from "./quickStartLogic";
import { keepFirstMessage, takeFirstMessage, withFirstMessage } from "./firstMessage";
import { store, useCatervas, type InstallProblem } from "./store";
import { clearStartDraft, type StartDraft } from "./startDraft";
import { Button, LogoMark, onSinglePress } from "./ui";

/**
 * The start page of a new Catervas (owner, 22 December 2026: the time between the install and the first message must
 * be as short as possible). The person writes the first task, presses one button and approves in the browser. The
 * workspace and its agent are made meanwhile, and the task is sent as soon as the agent runs.
 *
 * `onSteps` opens the longer start page, which asks for the project's name, its kind and its GitHub account.
 */
export function QuickStart({ draft, onSteps, onAccount }: { draft: StartDraft; onSteps: () => void; onAccount?: () => void }) {
  const state = useCatervas();
  const { harnesses } = state;
  const [signedIn, setSignedIn] = useState<Record<string, boolean>>({});
  const { chosen, setChosen, text, setText, name, setName } = draft;
  const [step, setStep] = useState<StartStep | null>(null);
  const [problem, setProblem] = useState<string | InstallProblem | null>(null);
  // What this try began with. The program counts as installed as soon as it is there, and the first step keeps its name.
  const [began, setBegan] = useState<StartProgram | null>(null);
  const [made, setMade] = useState<{ groupId: string; agentId: string; program: string } | null>(null);
  const boxId = useId();
  const nameId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  // Each press of the button is one try. A try that was stopped must not go on when its answer comes later.
  const attempt = useRef(0);
  const installs = useRef(new Map<string, Promise<InstallProblem | null>>());

  useEffect(() => {
    void store.signedInPrograms().then(setSignedIn);
  }, []);

  const programs = startPrograms(harnesses, signedIn);
  const program = programs.find((each) => each.id === chosen) ?? programs[0] ?? null;
  const gemini = program?.plan === "google";
  const claude = program?.plan === "claude";
  const signingIn = (claude ? state.claudeConnectors[made?.agentId ?? ""] : state.modelCenters[made?.agentId ?? ""])?.signingIn ?? null;
  const busy = step !== null;

  /** The workspace and its agent, made once. Another program after a stopped try gets a new agent. */
  async function prepare(program: StartProgram, stopped: () => boolean): Promise<{ groupId: string; agentId: string } | string | InstallProblem | null> {
    if (program.prepare !== null) {
      // An installation goes on when the person stops the try, and the next try for the same program joins it.
      const under = installs.current.get(program.id) ?? store.installHarness(program.id);
      installs.current.set(program.id, under);
      const failed = await under;
      installs.current.delete(program.id);
      if (stopped()) return null;
      if (failed) return failed;
    }
    if (made && made.program === program.id) {
      keepFirstMessage(made.agentId, text);
      return made;
    }
    if (made) {
      keepFirstMessage(made.agentId, "");
      await store.closeGroup(made.groupId);
    }
    if (stopped()) return null;
    setMade(null);
    // The page stays open while the workspace is made.
    store.askFirstUse(true);
    if (!(await store.createGroup(name.trim() || START_NAME, true, program.id, null, undefined, false))) return "Catervas could not make the workspace. Try again.";
    const groupId = store.snapshot().selectedGroupId!;
    const agentId = store.snapshot().groups.find((group) => group.id === groupId)?.members[0];
    if (!agentId) return "Catervas could not make the agent. Try again.";
    const next = { groupId, agentId, program: program.id };
    setMade(next);
    // The person pressed to send it. Behind this page the agent's chat is open already, and after a reload in the
    // middle of the sign-in the message waits there and goes when the sign-in ends.
    keepFirstMessage(agentId, text);
    store.askFirstUse(true, true);
    void store.selectAgent(agentId, "chat");
    await store.changeFirstUse({ use: "other", asked: true }, { keepAsking: true });
    return next;
  }

  async function begin(way: "browser" | "code" = "browser") {
    if (!program) return;
    if (program.plan === "google") return withKey();
    const mine = ++attempt.current;
    const stopped = () => mine !== attempt.current;
    setProblem(null);
    setBegan(program);
    setStep("prepare");
    const ready = await prepare(program, stopped);
    if (stopped() || ready === null) return;
    if (typeof ready === "string" || "words" in ready) {
      setProblem(ready);
      setStep(null);
      return;
    }
    setStep("approve");
    const refused = await (program.plan === "claude" ? store.waitForClaude(ready.agentId) : store.signInChatGpt(ready.agentId, way));
    if (stopped()) return;
    if (refused) {
      setProblem(refused);
      setStep(null);
      return;
    }
    setStep("start");
    await open(ready.agentId);
  }

  /** Leave the page for the agent's chat. The first message waits there until the agent runs. */
  async function open(agentId: string) {
    const written = text.trim() !== "";
    await withFirstMessage(agentId, async () => {
      // Nothing is left to send when another tab sent it.
      const message = takeFirstMessage(agentId)?.trim() ?? "";
      clearStartDraft();
      if (message !== "") void store.promptFromHome(agentId, message);
      else {
        void store.selectAgent(agentId, "chat");
        if (!written) void store.newSession(agentId);
      }
    });
    store.askFirstUse(false);
  }

  async function stop() {
    attempt.current++;
    setStep(null);
    if (made && !gemini) await (claude ? store.cancelClaudeSignIn(made.agentId) : store.stopPlanSignIn(made.agentId));
    box.current?.focus();
  }

  async function withCode() {
    attempt.current++;
    if (made) await store.stopPlanSignIn(made.agentId);
    await begin("code");
  }

  /** The chat of the agent takes a key, in the panel that shows while it has no model. */
  async function withKey() {
    if (!program) return;
    const mine = ++attempt.current;
    setProblem(null);
    setBegan(program);
    setStep("prepare");
    const ready = await prepare(program, () => mine !== attempt.current);
    if (mine !== attempt.current || ready === null) return;
    setStep(null);
    if (typeof ready === "string" || "words" in ready) return setProblem(ready);
    // The message waits in the chat, over the panel that takes the key.
    clearStartDraft();
    void store.selectAgent(ready.agentId, "chat");
    store.askFirstUse(false);
  }

  return (
    <main className="fade-in flex h-full flex-col items-center overflow-y-auto px-4 py-8 md:px-6">
      <div className="stagger my-auto w-full max-w-[640px] pb-[4vh]">
        <div className="flex flex-col items-center text-center">
          <LogoMark size={34} className="text-ink" arrive />
          {state.account?.dashboard && (
            <p role="status" className="mt-4 text-[14px] text-ink-2 [overflow-wrap:anywhere]">
              <b>{state.account.computer} · Main computer</b>
              <br />
              Your agents run here. Keep this computer awake and Catervas open for access from other devices.
            </p>
          )}
          <h1 className="mt-5 font-display text-[28px] leading-tight font-semibold tracking-[-0.03em] text-balance">{WORDS.title}</h1>
        </div>

        <form
          className="mt-7"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void begin();
          }}
        >
          <div
            className={`home-prompt rounded-2xl border border-line bg-surface px-4 pt-3.5 pb-2.5 shadow-[0_2px_6px_rgb(20_22_26/0.04),0_12px_32px_-16px_rgb(20_22_26/0.18)] transition-colors focus-within:border-line-strong ${busy ? "opacity-85" : ""}`}
          >
            <label htmlFor={boxId} className="sr-only">
              The first message to your agent
            </label>
            <textarea
              ref={box}
              id={boxId}
              rows={3}
              autoFocus
              value={text}
              maxLength={20000}
              readOnly={busy}
              placeholder={WORDS.placeholder}
              className="bare block max-h-60 min-h-18 w-full resize-none bg-transparent text-[16px] leading-6 outline-none placeholder:text-ink-3 [field-sizing:content]"
              onChange={(event) => {
                setText(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (!busy) void begin();
              }}
            />
            <div className="mt-1 flex items-center gap-2 border-t border-line pt-2 text-[13px]">
              <label htmlFor={nameId} className="shrink-0 text-ink-3">
                {WORDS.projectName}
              </label>
              <input
                id={nameId}
                value={name}
                maxLength={60}
                autoComplete="off"
                placeholder={WORDS.projectHint}
                readOnly={busy || made !== null}
                className="bare min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-ink-3"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          </div>

          {!busy && (
            // They keep their place when the person writes, so that nothing under them moves.
            <div className={`mt-3 flex flex-wrap justify-center gap-1.5 ${text === "" ? "" : "invisible"}`}>
              {START_IDEAS.map((idea) => (
                <button
                  key={idea.label}
                  type="button"
                  className="inline-flex h-8 items-center rounded-full border border-line px-3 text-[13px] text-ink-2 transition-colors hover:bg-hover hover:text-ink pointer-coarse:h-11"
                  onClick={() => {
                    setText(idea.text);
                    box.current?.focus();
                  }}
                >
                  {idea.label}
                </button>
              ))}
            </div>
          )}

          {programs.length > 1 && !busy && (
            <fieldset className="mt-6">
              <legend className="sr-only">Choose an AI account or API key</legend>
              <div className={programs.length === 3 ? "grid gap-2 sm:grid-cols-3" : "grid gap-2 sm:grid-cols-2"}>
                {programs.map((each) => (
                  <ProgramCard
                    key={each.id}
                    program={each}
                    chosen={each.id === program?.id}
                    onChoose={() => {
                      setChosen(each.id);
                      setProblem(null);
                    }}
                  />
                ))}
              </div>
            </fieldset>
          )}

          {problem !== null && typeof problem !== "string" && (
            <InstallFailed
              problem={problem}
              command={program?.command ?? null}
              then={
                <>
                  press <strong className="font-medium text-ink">{program ? WORDS.button(program) : ""}</strong>
                </>
              }
              className="panel mt-4 overflow-hidden"
            />
          )}
          {typeof problem === "string" && (
            <p role="alert" className="mt-4 rounded-xl border border-line bg-fail-soft px-3.5 py-2.5 text-[13px] text-pretty text-fail-ink">
              {problem}
            </p>
          )}

          {busy && program ? (
            <section aria-label="What happens now" className="panel pop-in mt-5 px-4 py-3.5">
              <ol className="space-y-2.5">
                <StepLine state={step === "prepare" ? "now" : "done"}>
                  {WORDS.steps.prepare(began ?? program)}
                  {step === "prepare" && program.prepare !== null && (
                    <div className="mt-0.5">
                      <InstallWait from={program.maker} />
                    </div>
                  )}
                </StepLine>
                <StepLine state={step === "approve" ? "now" : step === "start" ? "done" : "later"}>
                  {gemini ? "Enter your Gemini API key" : WORDS.steps.approve}
                  {step === "approve" && made && (
                    <div className="mt-1.5 font-normal">
                      <PlanSignIn
                        agentId={made.agentId}
                        name={program.name}
                        signingIn={signingIn}
                        {...(program.plan === "chatgpt" && { onUseCode: () => void withCode() })}
                      />
                    </div>
                  )}
                </StepLine>
                <StepLine state={step === "start" ? "now" : "later"}>{WORDS.steps.start}</StepLine>
              </ol>
              {step !== "start" && (
                <Button variant="quiet" dense className="mt-3 -ml-2" onClick={() => void stop()}>
                  {WORDS.stop}
                </Button>
              )}
            </section>
          ) : (
            program && (
              <div className="mt-5 flex flex-col items-center gap-2.5 text-center">
                <Button
                  type="submit"
                  variant="primary"
                  icon={<ArrowRight size={16} aria-hidden />}
                  className="!h-11 min-w-56 flex-row-reverse justify-center !px-5 !text-[15px]"
                >
                  {WORDS.button(program)}
                </Button>
                <p className="text-[12px] text-balance text-ink-3">{WORDS.after(program)}</p>
                <p className="text-[12px] text-balance text-ink-3">{WORDS.where}</p>
              </div>
            )
          )}
          {programs.length === 0 && (
            <p role="alert" className="mt-5 text-center text-[13px] text-ink-2">
              Catervas knows no agent program for this computer.
            </p>
          )}
        </form>

        {!busy && (
          <div className="mt-8 flex flex-wrap justify-center gap-1">
            {/* Claude offers an API key as an alternative to its sign-in. */}
            {program?.plan === "claude" && (
              <Button variant="quiet" dense onClick={() => void withKey()}>
                {WORDS.key(program)}
              </Button>
            )}
            {made ? (
              <Button variant="quiet" dense onClick={() => {
                keepFirstMessage(made.agentId, text);
                clearStartDraft();
                store.askFirstUse(false);
              }}>
                Open project
              </Button>
            ) : (
              <>
                <Button variant="quiet" dense onClick={() => {
                  if (program && !chosen && program.prepare !== "install") setChosen(program.id);
                  onSteps();
                }}>
                  Set up step by step
                </Button>
                {onAccount && <Button variant="quiet" dense onClick={onSinglePress(onAccount)}>Sign in to Catervas</Button>}
              </>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

/** One plan, as a choice that looks like a card. */
function ProgramCard({ program, chosen, onChoose }: { program: StartProgram; chosen: boolean; onChoose: () => void }) {
  return (
    <label
      className={`relative flex cursor-pointer items-center gap-3 rounded-xl border bg-raised px-3.5 py-3 text-left transition-[border-color,background-color,box-shadow] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus ${
        chosen ? "border-ink shadow-[0_0_0_1px_var(--color-ink)]" : "border-line-mid hover:border-line-strong hover:bg-hover"
      }`}
    >
      {/* Clicking the suggested plan confirms it too. A checked radio emits no change event. */}
      <input type="radio" name="start-program" value={program.id} checked={chosen} onChange={onChoose} onClick={chosen ? onChoose : undefined} className="sr-only" />
      <KindMark kind={program.plan} size={32} />
      <span className="min-w-0 pr-5">
        <span className="block text-[14px] font-semibold">{program.name}</span>
        <span className="block text-[12px] text-ink-2">{program.state}</span>
      </span>
      {chosen && (
        <span aria-hidden className="absolute top-2.5 right-2.5 inline-flex size-4 items-center justify-center rounded-full bg-ink text-canvas">
          <Check size={10} strokeWidth={3.5} />
        </span>
      )}
    </label>
  );
}

/** One step, with a tick when it is done and a turning ring while it goes on. */
function StepLine({ state, children }: { state: "done" | "now" | "later"; children: React.ReactNode }) {
  return (
    <li className={`flex gap-3 text-[14px] ${state === "later" ? "text-ink-3" : "font-medium text-ink"}`} aria-current={state === "now" ? "step" : undefined}>
      <span aria-hidden className="mt-0.5 inline-flex size-[18px] shrink-0 items-center justify-center">
        {state === "done" ? (
          <span className="inline-flex size-[18px] items-center justify-center rounded-full bg-run text-canvas">
            <Check size={11} strokeWidth={3} />
          </span>
        ) : state === "now" ? (
          <LoaderCircle size={17} className="animate-spin motion-reduce:animate-none" />
        ) : (
          <span className="size-[14px] rounded-full border border-line-strong" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        {children}
        {state === "done" && <span className="sr-only"> (done)</span>}
      </div>
    </li>
  );
}
