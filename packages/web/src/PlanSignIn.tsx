import { ExternalLink, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ModelSignIn } from "@catervas/core";
import { CopyButton } from "./GlobalSettings";
import { QUICK_WORDS as WORDS, pageToOpen } from "./quickStart";
import { store } from "./store";
import { Button, FIELD } from "./ui";

/** Whether the dashboard is in the window of the desktop app, which opens links in the person's own browser. */
export const inDesktopApp = () => typeof navigator !== "undefined" && navigator.userAgent.includes("CatervasDesktop/");

/**
 * A sign-in to a Claude or ChatGPT plan while it waits for the person: it opens the maker's page once, says what to
 * press there, and offers the other ways only when the person needs them. The start page and an agent's chat share it.
 */
export function PlanSignIn({ agentId, name, signingIn, onUseCode }: {
  agentId: string;
  /** The plan, such as "Claude". */
  name: string;
  signingIn: ModelSignIn | null;
  /** Starts again with a code to type, for a ChatGPT plan. */
  onUseCode?: () => void;
}) {
  const opened = useRef<string | null>(null);
  // A browser may refuse to open a page that no press asked for. The button is then the way.
  const [refused, setRefused] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const codeId = useId();
  const page = signingIn?.page ?? null;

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
    setProblem(null);
    const refusal = await store.sendSignInCode(agentId, code.trim());
    if (refusal) setProblem(refusal);
    else setCode("");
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
          <CopyButton text={signingIn.code} label="Copy the code" />
        </p>
      ) : (
        <p className="text-pretty text-ink-2">{WORDS.waiting(name)}</p>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-1 gap-y-1.5">
        <a
          href={page}
          target="_blank"
          rel="noreferrer"
          className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium pointer-coarse:h-11 ${
            refused ? "bg-ink text-canvas hover:opacity-90" : "border border-line-mid text-ink hover:bg-hover"
          }`}
        >
          {refused ? "Open the sign-in page" : WORDS.again}
          <ExternalLink size={12} aria-hidden />
        </a>
        {signingIn?.pastePage && !pasting && (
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
      {pasting && signingIn?.pastePage && (
        <form
          className="pop-in mt-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <label htmlFor={codeId} className="block text-[12px] font-medium">
            {WORDS.paste}.{" "}
            <a href={signingIn.pastePage} target="_blank" rel="noreferrer" className="font-normal text-ink-2 underline underline-offset-2">
              Open the page that shows a code
            </a>
          </label>
          <span className="mt-1 flex gap-2">
            <input id={codeId} type="password" autoComplete="off" spellCheck={false} autoFocus value={code} onChange={(event) => setCode(event.target.value)} className={`${FIELD} min-w-0 flex-1`} />
            <Button type="submit" disabled={code.trim() === ""}>
              Continue
            </Button>
          </span>
          {problem && (
            <p role="alert" className="mt-1 text-[12px] text-fail-ink">
              {problem}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
