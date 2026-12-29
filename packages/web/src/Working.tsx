import { useEffect, useState } from "react";
import { tookWords } from "./dashboard/reading";

/** That the agent works, and for how long already. */
export function Working({ since }: { /** When its reply began, in milliseconds. */ since: number | null }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (since === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return (
    <p className="flex items-center gap-2 text-[13px] text-ink-2">
      <span className="pulse inline-block size-2 rounded-full bg-work" />
      <span aria-live="polite">Working…</span>
      {/* Outside the live words, or a screen reader says it each second. */}
      {since !== null && <span className="tabular-nums text-ink-3">{tookWords(now - since)}</span>}
    </p>
  );
}
