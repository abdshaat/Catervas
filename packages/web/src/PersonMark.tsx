import { initialOf, personTone } from "./people";

/**
 * A person's round mark: their initial on their own colour. Agents are drawn
 * as Cato squares, so a round mark always means a person.
 */
export function PersonMark({
  personId,
  name,
  size = 28,
}: {
  personId: string;
  name: string;
  size?: number;
}) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white select-none"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, Math.round(size * 0.43)),
        background: personTone(personId),
      }}
    >
      {initialOf(name)}
    </span>
  );
}
