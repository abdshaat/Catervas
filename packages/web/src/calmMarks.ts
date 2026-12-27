/** How often the marks move. Between two moves the browser has nothing to do. */
const STEP_MS = 100;

/** The browser moves a large Cato without work for the page, and his blink is too quick for these steps. */
const isCato = (mark: Animation): boolean => (mark as CSSAnimation).animationName?.startsWith("cato-") ?? false;

/**
 * Slows down the marks that move without an end, such as the dot of an agent that works. A browser draws the page again
 * for each step of an animation, 60 times a second or more. An agent works for hours, and a dashboard on which nothing
 * else changed kept the browser at a quarter of a processor all that time.
 *
 * One clock moves all marks together, ten times a second. They keep their look and their speed. A mark is held after
 * its first round, so that the short turns of a "Loading" stay as smooth as they were.
 */
export function calmMarks(page: Document): void {
  /** Each held animation, with how far it is ahead of the clock of the page. */
  const held = new Map<Animation, number>();
  let clock: ReturnType<typeof setInterval> | null = null;

  function step() {
    if (page.hidden) return;
    // The browser ends an animation when its element goes. A new time would bring it back. Each look after a move makes
    // the browser work out the styles again, so all looks come first.
    for (const mark of [...held.keys()].filter((mark) => mark.playState !== "paused")) held.delete(mark);
    const now = performance.now();
    for (const [mark, ahead] of held) mark.currentTime = now + ahead;
    if (held.size > 0 || clock === null) return;
    clearInterval(clock);
    clock = null;
  }

  page.addEventListener("animationiteration", ({ target }) => {
    // With what CSS draws before and after the element. Its children tell of their own animations.
    for (const mark of (target as Element).getAnimations?.({ subtree: true }) ?? []) {
      if (held.has(mark) || isCato(mark) || mark.playState !== "running" || mark.effect?.getTiming().iterations !== Infinity) continue;
      held.set(mark, Number(mark.currentTime) - performance.now());
      mark.pause();
      clock ??= setInterval(step, STEP_MS);
    }
  });
}
