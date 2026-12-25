/**
 * Where a key moves the highlight in a menu, given the entries' words and the
 * entry that has the keyboard now (-1 for none). The arrow keys step and wrap
 * around, Home and End go to the first and last entry, and typing a letter
 * goes to the next entry that begins with it, as in any menu of the computer.
 * Gives null for a key the menu does not handle.
 */
export function menuMove(key: string, now: number, labels: string[]): number | null {
  const count = labels.length;
  if (count === 0) return null;
  if (key === "ArrowDown") return (now + 1 + count) % count;
  if (key === "ArrowUp") return (now - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key.length === 1 && /\S/.test(key)) {
    const letter = key.toLowerCase();
    for (let step = 1; step <= count; step++) {
      const index = (now + step + count) % count;
      if (labels[index]!.trim().toLowerCase().startsWith(letter)) return index;
    }
  }
  return null;
}
