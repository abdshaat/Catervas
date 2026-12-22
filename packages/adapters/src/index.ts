import { builtinAdapters, RETIRED_PROGRAMS } from "./builtin.js";
import { fakeAdapter } from "./fake.js";
import type { HarnessAdapter } from "./types.js";

export * from "./types.js";
export * from "./acp.js";
export * from "./fake.js";
export * from "./detect.js";
export * from "./bridges.js";
export * from "./manifest.js";
export * from "./context.js";
export * from "./builtin.js";

const adapters = new Map<string, HarnessAdapter>(
  [fakeAdapter, ...builtinAdapters].map((adapter) => [adapter.id, adapter]),
);

export function registerAdapter(adapter: HarnessAdapter): void {
  adapters.set(adapter.id, adapter);
}

export function getAdapter(id: string): HarnessAdapter | undefined {
  return adapters.get(id);
}

/**
 * The name of the program that left Catervas which an agent was made on, or null for an agent that can still run. A
 * person who describes that program in a manifest of their own brings its agents back.
 */
export function retiredProgram(id: string): string | null {
  return adapters.has(id) ? null : (RETIRED_PROGRAMS[id] ?? null);
}

export function listAdapters(): HarnessAdapter[] {
  return [...adapters.values()];
}
