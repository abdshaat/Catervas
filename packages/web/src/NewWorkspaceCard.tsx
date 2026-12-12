import { Check, X } from "lucide-react";
import { WORKSPACE_COLOURS, nextWorkspaceColour, type WorkspaceColour } from "@catervas/core";
import type { FirstUseChoice } from "@catervas/daemon";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { programOf } from "./cato";
import { CHOICES, spaceOf } from "./firstUse";
import { PROJECT_SYMBOLS } from "./projectSymbols";
import { WorkspaceMark } from "./Rail";
import { store, useCatervas } from "./store";
import { Button, Cato, FIELD } from "./ui";
import { COLOUR_NAMES } from "./WorkspaceSettings";
import { PROGRAM_WORDS, programFor, useWorkspaceProgram } from "./WorkspaceProgram";
import { NO_AGENT, catoProgram, workspacePrograms } from "./workspaceProgram";

/**
 * The card that makes a new workspace (owner, 8 December 2026). It opens from "New workspace" in the workspace
 * switcher and on the Workspaces page, and asks four things in order: the workspace's name, its colour, what it is
 * for and the agent that works in it. Two workspaces may share a colour. What it is for is one of the kinds the
 * first-use question offers; the four with a ready-made space give the board its columns and the workspace its
 * starter pages, and the other two start empty.
 */
export function NewWorkspaceCard({ onClose }: { onClose: () => void }) {
  const { groups, harnesses, offers } = useCatervas();
  const [name, setName] = useState("");
  // The colour offered first is the one the fewest workspaces have, so a person who does not choose still gets a new one.
  const [colour, setColour] = useState<WorkspaceColour>(() => nextWorkspaceColour(groups.map((group) => group.colour)));
  const [kind, setKind] = useState<FirstUseChoice>("other");
  const [program, setProgram] = useWorkspaceProgram();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const titleId = useId();
  useEffect(() => {
    nameField.current?.focus();
  }, []);
  // Only where Catervas makes a new workspace's agent itself.
  const offersAgent = offers.workspaceStarter && offers.agents;
  const programs = workspacePrograms(harnesses);
  const cato = catoProgram(harnesses);
  const others = programs.filter((harness) => harness !== cato);
  const [othersOpen, setOthersOpen] = useState(false);
  // A choice other than Cato keeps the other programs in sight.
  const showOthers = othersOpen || cato === null || program !== cato.id;
  // A name already in use is left to Catervas to refuse: a person's own computer refuses it, and the cloud allows it.
  const ready = name.trim() !== "" && !busy;

  const make = async () => {
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    store.dismissProblem();
    const { withAgent, program: chosen } = offersAgent ? programFor(program) : { withAgent: false, program: undefined };
    const made = await store.createGroup(name.trim(), withAgent, chosen, spaceOf(kind), colour);
    setBusy(false);
    if (made) {
      onClose();
      return;
    }
    // The page's notice lies under the card's veil, so the card says what went wrong itself.
    setProblem(store.snapshot().problem ?? "The workspace could not be made. Try again.");
    store.dismissProblem();
  };

  // Tab stays inside the card while it is open, and Escape closes it.
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      if (!busy) onClose();
      return;
    }
    if (event.key !== "Tab" || !card.current) return;
    const stops = [...card.current.querySelectorAll<HTMLElement>("input:not([disabled]), button:not([disabled])")].filter(
      (each) => each.tabIndex !== -1 && !(each instanceof HTMLInputElement && each.type === "radio" && !each.checked),
    );
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 max-sm:items-end max-sm:p-0" onKeyDown={keys}>
      <div aria-hidden className="absolute inset-0 bg-black/30" onClick={() => !busy && onClose()} />
      <div
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="pop-in relative flex max-h-[min(880px,calc(100dvh-2rem))] w-full max-w-[560px] flex-col rounded-xl border border-line bg-panel shadow-[var(--shadow-pop)] max-sm:max-h-[92dvh] max-sm:rounded-b-none"
      >
        <header className="flex items-center gap-3 border-b border-line px-5 py-4">
          <WorkspaceMark name={name.trim() || "W"} logo={null} colour={colour} size={32} />
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="font-display text-[17px] font-semibold">
              New workspace
            </h2>
            <p className="truncate text-[13px] text-ink-3">{name.trim() || "One project, with its own agent, pages and board."}</p>
          </div>
          <Button variant="quiet" iconOnly aria-label="Close" title="Close" disabled={busy} onClick={onClose}>
            <X size={16} aria-hidden />
          </Button>
        </header>

        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void make();
          }}
        >
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
            <Part label="Name">
              <input
                ref={nameField}
                value={name}
                maxLength={64}
                autoComplete="off"
                spellCheck={false}
                placeholder="For example Acme website"
                aria-label="Name of the new workspace"
                aria-invalid={problem !== null}
                onChange={(event) => {
                  setName(event.target.value);
                  setProblem(null);
                }}
                className={`${FIELD} h-9 w-full`}
              />
            </Part>

            <Part label="Colour" hint="Two workspaces can have the same colour.">
              <div role="radiogroup" aria-label="Colour of the new workspace" className="flex flex-wrap gap-1.5">
                {WORKSPACE_COLOURS.map((each) => {
                  const chosen = colour === each;
                  return (
                    <button
                      key={each}
                      type="button"
                      role="radio"
                      aria-checked={chosen}
                      aria-label={COLOUR_NAMES[each]}
                      title={COLOUR_NAMES[each]}
                      tabIndex={chosen ? 0 : -1}
                      onClick={() => setColour(each)}
                      onKeyDown={(event) => {
                        const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
                        if (step === 0) return;
                        event.preventDefault();
                        const at = (WORKSPACE_COLOURS.indexOf(each) + step + WORKSPACE_COLOURS.length) % WORKSPACE_COLOURS.length;
                        setColour(WORKSPACE_COLOURS[at]!);
                        (event.currentTarget.parentElement?.children[at] as HTMLElement | undefined)?.focus();
                      }}
                      className={`flex items-center justify-center rounded-md border p-1 pointer-coarse:p-2 ${
                        chosen ? "border-ink-2 bg-active" : "border-transparent hover:bg-hover"
                      }`}
                    >
                      <span
                        aria-hidden
                        className="inline-flex size-7 items-center justify-center rounded-[5px] text-white"
                        style={{ background: `var(--color-ws-${each})` }}
                      >
                        {chosen ? <Check size={15} strokeWidth={2.5} /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </Part>

            <Part label="What it is for">
              <div className="grid grid-cols-2 gap-2 max-[420px]:grid-cols-1">
                {CHOICES.map((choice) => {
                  const Symbol = PROJECT_SYMBOLS[choice.id];
                  return (
                    <Tile key={choice.id} group="new-workspace-kind" chosen={kind === choice.id} onChoose={() => setKind(choice.id)}>
                      <span aria-hidden className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-sunken">
                        <Symbol size={22} />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[13px] font-semibold">{choice.title}</span>
                        <span className="block text-[12px] leading-snug text-pretty text-ink-3">{choice.line}</span>
                      </span>
                    </Tile>
                  );
                })}
              </div>
            </Part>

            {offersAgent && (
              <Part label="Its agent" hint="The agent program cannot change later. You can add more agents afterwards.">
                <div className="grid grid-cols-2 gap-2 max-[420px]:grid-cols-1">
                  {/* Cato, Catervas's own agent, comes first and alone; the other programs wait under a button (Cato build 3). */}
                  {cato && (
                    <div className="col-span-2 max-[420px]:col-span-1">
                      <Tile group="new-workspace-agent" chosen={program === cato.id} onChoose={() => setProgram(cato.id)}>
                        <Cato program={programOf(cato.id)} workspaceColour={colour} size={32} />
                        <span className="min-w-0">
                          <span className="block text-[13px] font-semibold">{cato.name}</span>
                          {cato.description && <span className="block text-[12px] leading-snug text-pretty text-ink-3">{cato.description}</span>}
                          {!cato.installed && <span className="block text-[12px] leading-snug text-pretty text-ink-3">{PROGRAM_WORDS.install}</span>}
                        </span>
                      </Tile>
                    </div>
                  )}
                  {cato && !showOthers ? (
                    <button
                      type="button"
                      className="col-span-2 justify-self-start text-[12px] text-ink-2 underline underline-offset-2 hover:text-ink max-[420px]:col-span-1"
                      onClick={() => setOthersOpen(true)}
                    >
                      {PROGRAM_WORDS.others}
                    </button>
                  ) : (
                    <>
                      {cato && <p className="col-span-2 text-[12px] font-medium text-ink-3 max-[420px]:col-span-1">{PROGRAM_WORDS.others}</p>}
                      {others.map((harness) => (
                        <Tile key={harness.id} group="new-workspace-agent" chosen={program === harness.id} onChoose={() => setProgram(harness.id)}>
                          <Cato program={programOf(harness.id)} workspaceColour={colour} size={28} />
                          <span className="min-w-0 truncate text-[13px] font-semibold">{harness.name}</span>
                        </Tile>
                      ))}
                      <Tile group="new-workspace-agent" chosen={program === NO_AGENT} onChoose={() => setProgram(NO_AGENT)}>
                        <Cato program="other" workspaceColour={colour} size={28} />
                        <span className="min-w-0 truncate text-[13px] font-semibold text-ink-2">No agent for now</span>
                      </Tile>
                    </>
                  )}
                </div>
              </Part>
            )}
          </div>

          <footer className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3.5">
            {problem ? (
              <p role="alert" className="min-w-0 flex-1 basis-60 text-[12px] text-fail-ink [overflow-wrap:anywhere]">
                {problem}
              </p>
            ) : (
              <span className="flex-1" />
            )}
            <Button variant="quiet" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!ready} aria-busy={busy}>
              {busy ? "Making…" : "Make workspace"}
            </Button>
          </footer>
        </form>
      </div>
    </div>
  );
}

/** One question of the card: its name in small grey words, an optional line under it, and its answer. */
function Part({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-[12px] font-medium text-ink-3">
        {label}
        {hint && <span className="font-normal"> · {hint}</span>}
      </legend>
      {children}
    </fieldset>
  );
}

/** A choice that looks like a small card, as on the first-use screen: chosen, it takes an Ink border and a tick. */
function Tile({ group, chosen, onChoose, children }: { group: string; chosen: boolean; onChoose: () => void; children: ReactNode }) {
  return (
    <label
      className={`relative flex min-h-12 cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 pr-7 text-left transition-[border-color,background-color,box-shadow] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus ${
        chosen ? "border-ink bg-raised shadow-[0_0_0_1px_var(--color-ink)]" : "border-line-mid bg-raised hover:border-line-strong hover:bg-hover"
      }`}
    >
      <input type="radio" name={group} checked={chosen} onChange={onChoose} className="sr-only" />
      {children}
      <span
        aria-hidden
        className={`absolute top-2 right-2 inline-flex size-4 items-center justify-center rounded-full transition-opacity ${chosen ? "bg-ink text-canvas opacity-100" : "opacity-0"}`}
      >
        <Check size={10} strokeWidth={3.5} />
      </span>
    </label>
  );
}
