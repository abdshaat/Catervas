import { phone } from "./app";
import { Cato } from "./drawings";
import { usePart } from "./phone";
import { Calm } from "./ui";

/** Whether the computer's Catervas is from before this screen, so that it cannot give what the screen shows. */
export const useOlder = (): boolean => usePart(phone, (state) => state.older);

export function Older({ what }: { what: string }) {
  const name = usePart(phone, (state) => state.computers.find((each) => each.id === state.current)?.name ?? "your computer");
  return <Calm drawing={<Cato size={52} />} title="Update Catervas first" words={`${what} on the phone needs a newer Catervas on ${name}. Update it there, then come back.`} />;
}
