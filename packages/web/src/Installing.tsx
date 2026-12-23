import { ChevronRight, CircleAlert, RotateCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { CopyButton } from "./CopyButton";
import type { InstallProblem } from "./store";
import { Button } from "./ui";

/*
 * What a person sees while Catervas installs an agent program, and when that fails. The start page and every place that
 * offers an Install button share it. Until 22 December 2026 a failure showed the installer's own last lines, such as
 * "npm error npm error The operation was rejected", with nothing that a newcomer could do next.
 */

/** Minutes and seconds, such as "1:05". */
export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** That the installation goes on, and for how long already. The makers' installers do not say how far they are. */
export function InstallWait({ from = "" }: { from?: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const began = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - began) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="flex items-baseline justify-between gap-3 text-[13px] font-normal text-ink-2">
      <span className="text-pretty">A large download{from && ` from ${from}`}. It can take a few minutes.</span>
      {/* Read aloud, a clock that changes each second would talk without an end. */}
      <span aria-hidden className="shrink-0 text-[12px] text-ink-3 tabular-nums">
        {clock(seconds)}
      </span>
    </span>
  );
}

/** Why the installation failed, one press to try again, and the way that needs no Catervas. */
export function InstallFailed({
  problem,
  command,
  onRetry,
  then = "try again",
  className = "",
}: {
  problem: InstallProblem;
  /** The command that the person can run in a terminal. */
  command: string | null;
  /** Left out where the page has a button of its own that tries again. */
  onRetry?: () => void;
  /** What to do after the command, as the end of "Then …". */
  then?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`pop-in text-[13px] ${className}`}>
      <div role="alert" className="flex gap-2.5 px-4 py-3">
        <CircleAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-fail-ink" />
        <p className="min-w-0 flex-1 text-pretty">{problem.words}</p>
        {onRetry && (
          <Button dense className="shrink-0 self-start" icon={<RotateCw size={13} aria-hidden />} onClick={onRetry}>
            Try again
          </Button>
        )}
      </div>
      {command !== null && problem.answered && (
        <div className="border-t border-line px-4 py-3">
          <p className="text-ink-2">You can also paste this line in a terminal. Then {then}.</p>
          <div className="mt-2 flex items-center gap-1 rounded-md border border-line bg-canvas py-1 pr-1 pl-3">
            <code className="min-w-0 flex-1 overflow-x-auto py-1 font-mono text-[12px] whitespace-nowrap text-ink select-all">{command}</code>
            <CopyButton text={command} label="Copy command" />
          </div>
        </div>
      )}
      {problem.output !== null && (
        <details className="group border-t border-line px-4 py-2">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-md py-1 text-[12px] text-ink-3 select-none hover:text-ink [&::-webkit-details-marker]:hidden">
            <ChevronRight size={13} aria-hidden className="transition-transform group-open:rotate-90 motion-reduce:transition-none" />
            What the installer said
          </summary>
          <pre className="mt-1 mb-1 max-h-48 overflow-auto rounded-md bg-sunken px-3 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]">
            {problem.output}
          </pre>
        </details>
      )}
    </div>
  );
}
