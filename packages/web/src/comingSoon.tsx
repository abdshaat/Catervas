/**
 * The small grey tag beside a place that is not here yet. The owner's decision of 29 November 2026: Catervas launches
 * without its Calendar and Email, which the rail's Apps menu and a workspace's + menu show greyed out with this tag.
 */
export function ComingSoonTag() {
  return <span className="ml-1.5 shrink-0 rounded-full bg-hover px-1.5 py-px text-[10px] font-medium whitespace-nowrap text-ink-3">Coming soon</span>;
}

/** The small coloured tag beside a place that came to Catervas lately, such as the Design System in the Apps menu. */
export function NewTag() {
  return <span className="ml-1.5 shrink-0 rounded-full bg-[var(--color-ws-teal)] px-1.5 py-px text-[10px] font-semibold whitespace-nowrap text-white">New</span>;
}
