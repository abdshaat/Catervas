/** That the agent works, and for how long already. */
export function Working(_: { /** When its reply began, in milliseconds. */ since: number | null }) {
  return (
    <p className="flex items-center gap-2 text-[13px] text-ink-2" aria-live="polite">
      <span className="pulse inline-block size-2 rounded-full bg-work" />
      Working…
    </p>
  );
}
