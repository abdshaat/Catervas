/**
 * The phone's browser comes back from the sign-in at catervas://signed-in. `src/browser.ts` reads that address, and no
 * screen belongs to it, so the app stays on its first screen.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return path.includes("signed-in") ? "/" : path;
}
