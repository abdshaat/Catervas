/** The most letters of saved setups that are remembered. A workspace's setup holds its logo, so the number of setups says little. */
const KEPT = 32_000_000;

/**
 * Reads the saved setup of an agent or a workspace. It is read many times for each message, and checking it took most of
 * that time. A setup that was checked before is only read, and each reader still gets a copy of its own.
 */
export function checkedOnce<T>(check: (value: unknown) => T, most = KEPT): (text: string) => T {
  const known = new Map<string, string>();
  let letters = 0;
  return (text) => {
    const checked = known.get(text);
    if (checked !== undefined) return JSON.parse(checked) as T;
    const value = check(JSON.parse(text));
    // The text is remembered as saved and as checked.
    const kept = JSON.stringify(value);
    known.set(text, kept);
    letters += text.length + kept.length;
    for (const [oldest, its] of known) {
      if (letters <= most) break;
      known.delete(oldest);
      letters -= oldest.length + its.length;
    }
    return value;
  };
}
