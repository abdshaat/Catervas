import { AsyncLocalStorage } from "node:async_hooks";

/*
 * Who asked for the work that runs now: the id of an agent, for a call of one of its connections, or "" for the person
 * and for Catervas itself. Slow work is counted for each of them alone, so that one agent never uses up the time of the
 * others (limited.ts, aside.ts).
 */
const asker = new AsyncLocalStorage<string>();

export const askedBy = <T>(id: string, work: () => T): T => asker.run(id, work);
export const askerNow = (): string => asker.getStore() ?? "";
