/**
 * How a job's wake-up reads in words, for the jobs list and Home. Until December 2026 this file also held the logic
 * of the whiteboards, which left Catervas.
 */

/** How a job that wakes for pull request comments reads: "When someone comments on a pull request in catervas/website". */
export function pullRequestCommentWords(wake: { repository?: string | null }): string {
  return `When someone comments on a pull request${wake.repository ? ` in ${wake.repository}` : ""}`;
}

/** How a workflow's schedule reads, such as "Weekdays at 07:00". */
export function scheduleWords(
  schedule: { days: number[]; time: string; everyMinutes?: number | undefined } | undefined,
  card?: { column: string },
  pullRequestComment?: { repository?: string | null },
): string {
  // A job that wakes each time a card lands in a column, or each time someone comments on a pull request (card kcard_716c18fa97).
  if (card) return `When a card lands in ${card.column}`;
  if (pullRequestComment) return pullRequestCommentWords(pullRequestComment);
  if (!schedule) return "No schedule";
  const days = [...new Set(schedule.days)].sort();
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const which =
    days.length === 7
      ? "Every day"
      : days.length === 0
        ? "No days chosen"
        : days.join() === "1,2,3,4,5"
          ? "Weekdays"
          : days.join() === "0,6"
            ? "Weekends"
            : days.map((day) => names[day]).join(", ");
  if (days.length > 0 && schedule.everyMinutes) {
    const every = schedule.everyMinutes === 1 ? "Every minute" : `Every ${schedule.everyMinutes} minutes`;
    return days.length === 7 ? every : `${every}, ${which.toLowerCase()}`;
  }
  return days.length === 0 ? which : `${which} at ${schedule.time}`;
}
