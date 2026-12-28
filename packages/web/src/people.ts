/** The letter on a person's round mark: the first letter of their name, or of their email address. */
export function initialOf(name: string): string {
  const letter = [...name.trim()].find((char) => /\p{L}|\p{N}/u.test(char));
  return (letter ?? "?").toUpperCase();
}

/**
 * The colours of people's round marks. Each is deep enough for a white letter
 * at more than 4.5 to 1, and none is an agent's colour or a state's colour, so
 * that a person's mark is never read as a state.
 */
export const PERSON_TONES = ["#2f6f5e", "#3c5aa8", "#8a4fb0", "#a2482e", "#5f6420", "#1f6a83", "#8c3b5e", "#4a5560"] as const;

/** A person's colour: always the same for the same person, from their id. */
export function personTone(personId: string): string {
  let hash = 0;
  for (const char of personId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PERSON_TONES[hash % PERSON_TONES.length]!;
}
