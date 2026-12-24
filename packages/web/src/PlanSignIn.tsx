import { ExternalLink, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { CopyButton } from "./CopyButton";
import { inDesktopApp } from "./desktopApp";
import { QUICK_WORDS as WORDS, awaitsAnswer, pageToOpen, showsCodeBox, waitingWords, type WaitingSignIn } from "./quickStartLogic";
import { store } from "./store";
import { Button, buttonClass, FIELD } from "./ui";

/**
 * A sign-in to a Claude or ChatGPT plan while it waits for the person: it opens the maker's page once, says what to
 * press there, and offers the other ways only when the person needs them. The start page and an agent's chat share it.
 */
export function PlanSignIn({ agentId, name, signingIn, onUseCode }: {
  agentId: string;
  /** The plan, such as "Claude". */
  name: string;
  signingIn: WaitingSignIn | null;
  /** Starts again with a code to type, for a ChatGPT plan. */
  onUseCode?: () => void;
}) {
  const opened = useRef<string | null>(null);
  // A browser may refuse to open a page that no press asked for. The button is then the way.
  const [refused, setRefused] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const codeId = useId();
  const problemId = useId();
  const page = signingIn?.page ?? null;
  // Claude asks again for a code that is not whole. The box then opens again, with Claude's words under it.
  const waits = awaitsAnswer(sent, signingIn);
  const codeProblem = signingIn?.codeProblem;

  useEffect(() => {
    const next = pageToOpen(signingIn, opened.current);
    if (next === null) return;
    opened.current = next;
    // With a code to type, the person reads the code first and opens the page with the button.
    if (signingIn?.code) return setRefused(true);
    const tab = window.open(next, "_blank");
    if (tab) tab.opener = null;
    setRefused(tab === null && !inDesktopApp());
  }, [signingIn]);

  async function send() {
    setSent(true);
    if (!(await store.sendClaudeCode(agentId, code.trim()))) setSent(false);
  }

  if (page === null) {
    return (
      <p role="status" className="flex items-center gap-2 text-[13px] text-ink-2">
        <LoaderCircle size={14} aria-hidden className="shrink-0 animate-spin motion-reduce:animate-none" />
        Getting the sign-in page of {name}…
      </p>
    );
  }
  return (
    <div className="text-[13px]" aria-live="polite">
      {signingIn?.code ? (
        <p className="flex flex-wrap items-center gap-2 text-ink-2">
          {WORDS.typeCode}
          <code className="rounded-md border border-line bg-canvas px-2 py-1 font-mono text-[15px] font-semibold tracking-wide text-ink select-all">{signingIn.code}</code>
          <CopyButton text={signingIn.code} label="Copy code" words="Copy code" />
        </p>
      ) : (
        <p className="text-pretty text-ink-2">{waitingWords(name, signingIn, refused)}</p>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-1 gap-y-1.5">
        <a
          href={page}
          target="_blank"
          rel="noreferrer"
          className={buttonClass({ variant: refused ? "primary" : "plain" })}
        >
          {refused ? "Open the sign-in page" : WORDS.again}
          <ExternalLink size={12} aria-hidden />
        </a>
        {signingIn?.codePage && !showsCodeBox(signingIn, pasting) && (
          <Button variant="quiet" onClick={() => setPasting(true)}>
            {WORDS.noReturn}
          </Button>
        )}
        {onUseCode && !signingIn?.code && (
          <Button variant="quiet" onClick={onUseCode}>
            {WORDS.useCode}
          </Button>
        )}
      </div>
      {signingIn?.codePage && showsCodeBox(signingIn, pasting) && (
        <form
          className="pop-in mt-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <label htmlFor={codeId} className="block text-[12px] font-medium">
            {WORDS.paste}.{" "}
            {/* Where the code is the only way, the page above is already the one that shows it. */}
            {!signingIn.byCode && (
              <a href={signingIn.codePage} target="_blank" rel="noreferrer" className="font-normal text-ink-2 underline underline-offset-2">
                Open the page that shows a code
              </a>
            )}
          </label>
          <span className="mt-1 flex gap-2">
            <input
              id={codeId}
              type="password"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              value={code}
              disabled={waits}
              aria-invalid={codeProblem ? true : undefined}
              aria-describedby={codeProblem ? problemId : undefined}
              onChange={(event) => setCode(event.target.value)}
              className={`${FIELD} min-w-0 flex-1`}
            />
            <Button type="submit" disabled={code.trim().length < 4 || waits} aria-busy={waits}>
              Continue
            </Button>
          </span>
          {codeProblem && (
            <p id={problemId} role="alert" className="mt-1.5 text-[12px] text-pretty text-fail-ink">
              {codeProblem}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
