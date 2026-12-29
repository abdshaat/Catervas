import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { askedWords, type ChatAnswer, type ToolKind } from "@catervas/core";
import type { PhonePermission, PhoneQuestion } from "@catervas/remote";
import { plainPageNames } from "../markdownLogic";
import { answered, answeredWords, fieldsOf, isPlan, mayChoose, orderedOptions, saidWords, type ToolItem } from "../phoneWords";
import { makeRests, OPENS_MS, rests } from "../phoneRest";
import { stepLine } from "../phoneSteps";
import { useDeskOf, useShared } from "./context";
import { useDesk } from "./desk";
import type { FileChange } from "../fileChangesLogic";
import { Changes, GivenParts } from "./look";
import { Button, Dot, Icon, Spinner } from "./parts";
import { askedGiven, readStep } from "./reading";
import { Text } from "./text";

/** The rests of the card that the answers are in, after a move of that card. The other cards take answers meanwhile. */
const OwnRests = createContext(rests);

/** The card of something that waits on the person, with the thread it belongs to at its top where that is not on the screen. */
export function AskCard({ head, label, children }: { head?: ReactNode; label: string; children: ReactNode }) {
  const card = useRef<HTMLElement>(null);
  const [ownRests] = useState(makeRests);
  const inList = head !== undefined;
  // What comes in or leaves above the card can move it under a finger. The person moves it only with the page.
  useEffect(() => {
    const own = card.current!;
    const field = own.closest(".d-scroll");
    if (!field) return;
    const drawnAt = Date.now();
    const place = () => {
      const { top: seen, bottom } = own.getBoundingClientRect();
      const view = field.getBoundingClientRect();
      const middle = view.top + view.height / 2;
      return { seen, onPage: seen - view.top + field.scrollTop, read: seen <= middle && bottom >= middle };
    };
    let at = place();
    let waits = 0;
    // One picture later, because the thread can put the card back where it was.
    const look = () => {
      waits = 0;
      if (!own.isConnected) return;
      const now = place();
      if (Date.now() - drawnAt > OPENS_MS && Math.abs(now.onPage - at.onPage) > 4 && Math.abs(now.seen - at.seen) > 4) ownRests.begin();
      at = now;
    };
    const sizes = new ResizeObserver(() => {
      // In a list, the card in the middle of the screen stays there when one above it leaves. After an answer of the
      // person the next card moves up instead.
      if (inList && at.read && own.isConnected && Date.now() - drawnAt > OPENS_MS && rests.left(Number.NEGATIVE_INFINITY) === 0) field.scrollTop += place().seen - at.seen;
      waits ||= requestAnimationFrame(look);
    });
    sizes.observe(own.parentElement!);
    const moved = () => void (waits === 0 && (at = place()));
    field.addEventListener("scroll", moved, { passive: true });
    return () => {
      cancelAnimationFrame(waits);
      sizes.disconnect();
      field.removeEventListener("scroll", moved);
    };
  }, []);
  return (
    <section ref={card} className="d-ask" aria-label={label}>
      {head}
      <div className="d-ask-body">
        <OwnRests.Provider value={ownRests}>{children}</OwnRests.Provider>
      </div>
    </section>
  );
}

const Asks = ({ children }: { children: string }) => (
  <p className="d-asks">
    <Dot tone="waiting" />
    {children}
  </p>
);

/** Whether a card still rests, which its dim answers show, and whether it takes an answer now. */
function useRests() {
  const own = useContext(OwnRests);
  const [drawnAt] = useState(Date.now);
  const [dim, setDim] = useState(true);
  const leftNow = () => Math.max(rests.left(drawnAt), own.left(drawnAt));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(timer);
      const left = leftNow();
      setDim(left > 0);
      if (left > 0) timer = setTimeout(look, left);
    };
    look();
    const gone = [rests.heard(look), own.heard(look)];
    return () => {
      clearTimeout(timer);
      for (const stop of gone) stop();
    };
  }, []);
  return { dim, takes: () => leftNow() === 0 };
}

/** The answer in words, whether it was a no, and the command or the file that it was about. */
type OnSaid = (words: string, no: boolean, about?: string) => void;
/** Whether an answer promises that the person can say what to do instead. */
const asksWhat = (label: string) => /\btell\b/i.test(label);

/** An action that waits for the person's yes. The agent's program gives the answers and their words. */
export function Approval({ agentId, permission, plan, step, onOpen, onSaid, onNo }: { /** The person said no, and wants to say what to do instead. */ onNo?: () => void; agentId: string; permission: PhonePermission; /** The number of the step that it is about, in the thread on the screen. */ step?: number | null; /** The agent's plan, where this approval is about one and its thread is on the screen. */ plan?: string | null; onOpen?: () => void; onSaid?: OnSaid }) {
  const { desk, computer } = useShared();
  const online = useDesk(desk, (state) => state.link === "online");
  const can = useDesk(desk, (state) => state.can.includes("steps"));
  const [busy, setBusy] = useState<string | null>(null);
  const given = useMemo(() => askedGiven(permission, agentId), [permission.input, permission.inputCut, agentId]);
  const told = given !== null && (given.command !== null || given.changes.length > 0);
  // The program tells some changes with the step only, and not with its question.
  const [changes, setChanges] = useState<FileChange[] | null>(null);
  const session = permission.sessionId;
  const asksStep = !told && can && Boolean(session) && step !== undefined && step !== null;
  // The person sees the change before they can say yes to it.
  const comes = asksStep && permission.toolKind === "edit" && changes === null;
  useEffect(() => {
    if (!asksStep || !online) return;
    let here = true;
    desk.step(agentId, session!, step!).then(
      (read) => here && setChanges(readStep(read, agentId).changes),
      () => here && setChanges([]),
    );
    return () => void (here = false);
  }, [desk, asksStep, online, agentId, session, step]);
  // A card can come up under a finger that goes to something else, so its answers wait for a moment.
  const { dim, takes } = useRests();
  const choose = async (option: PhonePermission["options"][number]) => {
    if (!takes()) return;
    rests.begin();
    // At once, because a phone opens its keyboard only for the press itself.
    if (option.kind.startsWith("reject") && asksWhat(option.label)) onNo?.();
    setBusy(option.id);
    if (await desk.approve(agentId, permission.id, option.id)) {
      // The card leaves now, and the next one takes its place.
      rests.begin();
      const { words, exact } = stepLine({ name: permission.tool, toolKind: (permission.toolKind ?? "execute") as ToolItem["toolKind"] });
      onSaid?.(saidWords(option.kind), option.kind.startsWith("reject"), exact ?? words);
    }
    setBusy(null);
  };
  // Nobody says yes to a plan that they cannot see. It is part of the thread, so the list only leads there.
  if (isPlan(permission) && !plan) {
    return (
      <>
        <Asks>Asks for your approval of its plan</Asks>
        <p className="d-ask-words">{onOpen ? "Read the plan first. It is in the thread." : `This page cannot show the plan. Read it on ${computer} and answer there.`}</p>
        {onOpen && (
          <Button kind="primary" className="d-wide" onClick={onOpen}>
            Read the plan
          </Button>
        )}
      </>
    );
  }
  const options = orderedOptions(permission);
  const asked = askedWords({ tool: permission.tool, toolKind: permission.toolKind as ToolKind | undefined });
  const fields = told ? [] : fieldsOf(permission);
  const button = (option: PhonePermission["options"][number]) => (
    <Button key={option.id} kind={option.kind === "allow_once" ? "primary" : "plain"} data-long={option.label.length > 16 || undefined} data-lasting={option.kind.endsWith("always") || undefined} busy={busy === option.id} disabled={!online || dim || busy !== null || !mayChoose(permission, option.kind) || (comes && !option.kind.startsWith("reject"))} onClick={() => void choose(option)}>
      {option.label}
    </Button>
  );
  return (
    <>
      <Asks>{permission.askedBy === undefined ? "Asks for your approval" : "A subagent asks for your approval"}</Asks>
      {asked && <p className="d-ask-words">It wants to {asked.does}{asked.exact === null ? "." : ":"}</p>}
      {/* Never shortened: the person must see all of what they allow. */}
      {given && told ? (
        <div className="d-asked">
          {given.command !== permission.tool && (asked === null || asked.exact !== null) && <p>{asked?.exact ?? permission.tool}</p>}
          <GivenParts given={given} all />
        </div>
      ) : (
        (asked === null || asked.exact !== null || fields.length > 0) && (
          <div className="d-command">
            {(asked === null || asked.exact !== null) && <p>{asked?.exact ?? permission.tool}</p>}
            {fields.map(({ name, value }) => (
              <pre key={name}>{name === "" ? value : `${name}: ${value}`}</pre>
            ))}
          </div>
        )
      )}
      {comes && <Spinner small />}
      {changes !== null && changes.length > 0 && (
        <div className="d-asked">
          <Changes changes={changes} all />
        </div>
      )}
      {permission.toolKind === "edit" && permission.input === undefined && !onOpen && !comes && !changes?.length && <p className="d-ask-words">This page cannot show the change. Read it on {computer} before you say yes.</p>}
      {!told && permission.toolKind === "edit" && onOpen && (
        <Button kind="quiet" className="d-see" onClick={onOpen}>
          See the change in the thread
        </Button>
      )}
      {permission.inputCut && <p className="d-ask-words">This is only the start. Read the rest on {computer} to say yes there. You can say no here.</p>}
      {plan ? <Text text={plan} /> : null}
      {permission.warnings?.map((words) => (
        <p key={words} className="d-ask-words d-ask-danger">
          <Icon name="alert" size={18} />
          <span>Warning: {words}</span>
        </p>
      ))}
      {options.length === 0 && <p className="d-ask-words">Answer this on {computer}.</p>}
      <StayingAnswers>{options.filter((option) => !option.kind.endsWith("always")).map(button)}</StayingAnswers>
      <div className="d-answers">{options.filter((option) => option.kind.endsWith("always")).map(button)}</div>
    </>
  );
}

/** How much of what is asked must be in sight above answers that stay: the title and about three lines. */
const FIRST_LINES = 120;
/** How far the answers stay above the soft edge of the page (remote.css). */
const SOFT_EDGE = 6;

/**
 * The answers for this time, which stay in sight while the person reads a long command. While its end is still under
 * them, words above them say so. Where there is no room for the beginning of the command too, such as with a keyboard
 * or while the card only comes in, they stand under the command.
 */
function StayingAnswers({ children }: { children: ReactNode }) {
  const end = useRef<HTMLSpanElement>(null);
  const answers = useRef<HTMLDivElement>(null);
  const [stays, setStays] = useState(false);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const card = answers.current!.parentElement!;
    const field = card.closest(".d-scroll");
    if (!field) return;
    const look = () => {
      if (!end.current || !answers.current) return;
      const top = (card.querySelector(":scope > .d-asked, :scope > .d-command") ?? end.current).getBoundingClientRect().top;
      const seen = field.getBoundingClientRect();
      const stay = seen.bottom - SOFT_EDGE - answers.current.offsetHeight;
      const roomy = stay - Math.max(top, seen.top) >= FIRST_LINES;
      setStays(roomy);
      setMore(roomy && end.current.getBoundingClientRect().bottom > stay);
    };
    const sizes = new ResizeObserver(look);
    sizes.observe(field);
    sizes.observe(card);
    // What stands above the card moves it, such as an answer to the card before it.
    sizes.observe(card.closest(".d-ask")!.parentElement!);
    field.addEventListener("scroll", look, { passive: true });
    look();
    return () => {
      sizes.disconnect();
      field.removeEventListener("scroll", look);
    };
  }, []);
  return (
    <>
      <span ref={end} className="d-asked-end" aria-hidden />
      <div ref={answers} className="d-answers" data-now data-stays={stays || undefined} data-more={more || undefined}>
        <p className="d-more-below" aria-hidden>
          <Icon name="down" size={16} />
          More below
        </p>
        {children}
      </div>
    </>
  );
}

const NOTHING: ChatAnswer = { picked: [], own: null };

/** Questions the agent asked. Each can also be answered in the person's own words. */
export function Questions({ agentId, sessionId, id, questions, onSaid }: { agentId: string; sessionId: string; id: string; questions: PhoneQuestion[]; onSaid?: OnSaid }) {
  const desk = useDeskOf();
  const online = useDesk(desk, (state) => state.link === "online");
  const field = useId();
  // Kept in the page's memory, because a person often reads the thread before they finish an answer.
  const [answers, setAnswers] = useState<ChatAnswer[]>(() => desk.answers.get(id) ?? questions.map(() => NOTHING));
  const [busy, setBusy] = useState(false);
  const change = (index: number, answer: ChatAnswer) => {
    const next = answers.map((each, at) => (at === index ? answer : each));
    desk.answers.set(id, next);
    setAnswers(next);
  };
  const send = async () => {
    setBusy(true);
    const given = answers.map((each) => ({ picked: each.picked, own: each.own?.trim() || null }));
    if (await desk.answer(agentId, sessionId, id, given)) {
      desk.answers.delete(id);
      rests.begin();
      onSaid?.(answeredWords(given), false);
    }
    setBusy(false);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <Asks>Asks you</Asks>
      {questions.map((question, index) => {
        const answer = answers[index] ?? NOTHING;
        return (
          <fieldset key={index} className="d-question" disabled={busy}>
            <legend>{question.question}</legend>
            {question.details ? <Text text={plainPageNames(question.details)} /> : null}
            {question.choices.map((choice) => {
              const on = answer.picked.includes(choice);
              return (
                <label key={choice} className="d-choice">
                  <input
                    type={question.multiple ? "checkbox" : "radio"}
                    name={`${field}-${index}`}
                    checked={on}
                    onChange={() => change(index, question.multiple ? { ...answer, picked: on ? answer.picked.filter((each) => each !== choice) : [...answer.picked, choice] } : { own: null, picked: [choice] })}
                  />
                  <span>{choice}</span>
                </label>
              );
            })}
            <textarea
              aria-label={`Your own answer to: ${question.question}`}
              placeholder={question.choices.length > 0 ? "Or write your own answer" : "Your answer"}
              rows={1}
              maxLength={2000}
              value={answer.own ?? ""}
              ref={(box) => {
                if (!box) return;
                const was = box.offsetHeight;
                box.style.height = "auto";
                box.style.height = `${box.scrollHeight + 2}px`;
                // A new line does not go under the message box while the person writes it.
                if (box.offsetHeight > was && document.activeElement === box) box.scrollIntoView({ block: "nearest" });
              }}
              onChange={(event) => change(index, { picked: question.multiple ? answer.picked : [], own: event.target.value })}
            />
          </fieldset>
        );
      })}
      <Button type="submit" kind="primary" className="d-wide" busy={busy} disabled={!online || !answered(questions, answers)}>
        Send answer
      </Button>
    </form>
  );
}
