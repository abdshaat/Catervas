/**
 * Tell of changes that can come close together: `tell` runs at once for a change after a quiet time, and changes that
 * follow within `ms` are told together, once, when `ms` have passed since the telling before. So the first is never
 * kept waiting, no change waits longer than `ms`, and the last is always told. `tell` reads how things stand when it runs.
 * `flush` tells of a waiting change now, and `cancel` drops it.
 */
export function grouped(tell: () => void, ms: number): (() => void) & { flush(): void; cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** Whether something changed since the last telling. */
  let changed = false;
  const now = () => {
    changed = false;
    timer = setTimeout(() => {
      timer = null;
      if (changed) now();
    }, ms);
    tell();
  };
  const change = () => {
    changed = true;
    if (timer === null) now();
  };
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    changed = false;
  };
  const flush = () => {
    if (!changed) return;
    cancel();
    now();
  };
  return Object.assign(change, { flush, cancel });
}
