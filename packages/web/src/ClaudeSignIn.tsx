import type { ClaudeConnectorsView } from "@catervas/core";
import { ExternalLink, LoaderCircle } from "lucide-react";
import { useId, useState } from "react";
import { awaitsAnswer } from "./quickStartLogic";
import { store, useCatervas } from "./store";
import { Button, FIELD } from "./ui";

/*
 * An agent's own sign-in to a Claude account, which Claude Code runs on Anthropic's page and keeps itself (owner,
 * 22 December 2026: in place of a pasted token). The chat of a new agent, the Model center and the tab Claude
 * Connectors all start it with the same button and show the same steps.
 */

export function Spinner() {
  return <LoaderCircle size={14} aria-hidden className="shrink-0 animate-spin motion-reduce:animate-none" />;
}

/** The button that starts it. The page opens in the tab that the press makes. */
export function ClaudeSignInButton({ agentId, disabled }: { agentId: string; disabled?: boolean }) {
  const [starting, setStarting] = useState(false);
  return (
    <Button
      variant="primary"
      disabled={starting || disabled}
      aria-busy={starting}
      icon={starting ? <Spinner /> : undefined}
      onClick={() => {
        setStarting(true);
        void store.signInClaude(agentId).finally(() => setStarting(false));
      }}
    >
      Sign in to Claude
    </Button>
  );
}

/** The state of the sign-in, where a screen shows no more of the account than that. Nothing while none waits. */
export function ClaudeSignInState({ agentId }: { agentId: string }) {
  const view = useCatervas().claudeConnectors[agentId];
  if (view?.signingIn) return <ClaudeSignInWaiting agentId={agentId} {...view.signingIn} />;
  if (!view?.problem || view.account !== null) return null;
  return (
    <p role="alert" className="text-[12px] text-pretty text-fail-ink [overflow-wrap:anywhere]">
      {view.problem}
    </p>
  );
}

/** The words of a sign-in that waits. An agent in a container cannot take the answer of Claude's page, so its page shows a code. */
export const WAITING_WORDS = {
  preparing: "Claude Code prepares the sign-in page…",
  page: "Finish the sign-in on Claude's page. This page then changes by itself.",
  code: "Sign in on Claude's page. The page then shows a code.",
  pasteCode: "Paste the code from Claude's page here.",
};

/** What a waiting sign-in says first. */
export function waitingWords({ page, byCode }: Pick<NonNullable<ClaudeConnectorsView["signingIn"]>, "page" | "byCode">): string {
  if (!page) return WAITING_WORDS.preparing;
  return byCode ? WAITING_WORDS.code : WAITING_WORDS.page;
}

/**
 * A sign-in that waits for the person: its page again, and for a browser on another computer the page that shows a
 * code. With `byCode` the code is the only way, so the box for it stands alone.
 */
export function ClaudeSignInWaiting({ agentId, page, codePage, byCode, codeProblem }: { agentId: string } & NonNullable<ClaudeConnectorsView["signingIn"]>) {
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const codeId = useId();
  const problemId = useId();
  // Claude asks again for a code that is not whole. The box then opens again, with Claude's words under it.
  const waits = awaitsAnswer(sent, { page, codePage, ...(codeProblem !== undefined && { codeProblem }) });
  return (
    <div className="space-y-3" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
        <span className="flex items-center gap-2 text-ink-2">
          <Spinner />
          {waitingWords({ page, byCode })}
        </span>
        {page && (
          <a href={page} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium underline underline-offset-2">
            Open the page again <ExternalLink size={12} aria-hidden />
          </a>
        )}
        <Button dense variant="quiet" onClick={() => void store.cancelClaudeSignIn(agentId)}>
          Cancel
        </Button>
      </div>
      {codePage && (
        <form
          className="space-y-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            setSent(true);
            void store.sendClaudeCode(agentId, code.trim()).then((ok) => {
              if (!ok) setSent(false);
            });
          }}
        >
          <label htmlFor={codeId} className="block text-[12px] text-ink-2">
            {byCode ? (
              WAITING_WORDS.pasteCode
            ) : (
              <>
                Is this browser not on the computer that runs Catervas?{" "}
                <a href={codePage} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
                  Get a code from Claude
                </a>
                , then paste the code here.
              </>
            )}
          </label>
          <span className="flex max-w-md items-center gap-2">
            <input
              id={codeId}
              className={`${FIELD} min-w-0 flex-1`}
              autoComplete="off"
              spellCheck={false}
              value={code}
              disabled={waits}
              aria-invalid={codeProblem ? true : undefined}
              aria-describedby={codeProblem ? problemId : undefined}
              onChange={(event) => setCode(event.target.value)}
            />
            <Button type="submit" disabled={code.trim().length < 4 || waits} aria-busy={waits}>
              Continue
            </Button>
          </span>
          {codeProblem && (
            <p id={problemId} role="alert" className="text-[12px] text-pretty text-fail-ink [overflow-wrap:anywhere]">
              {codeProblem}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
