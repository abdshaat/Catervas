/** Whether the dashboard is in the window of the desktop app, which opens links in the person's own browser. */
export const inDesktopApp = () => typeof navigator !== "undefined" && (navigator.userAgent ?? "").includes("CatervasDesktop/");

/** Whether that app came from the Microsoft Store, which installs its updates and has rules of its own. */
export const inStoreApp = () => inDesktopApp() && navigator.userAgent.includes("CatervasStore");

/**
 * A new tab for a sign-in page, opened while the press still counts as the person's, because browsers block a tab that
 * opens later. The window of the desktop app has no tabs: it hands each page to the person's own browser when its
 * address is known.
 */
export const newSignInTab = (): Window | null => (inDesktopApp() ? null : window.open("about:blank", "_blank"));

/** Show a sign-in page: in the tab that was made for it, in the browser beside the desktop app, or else here. */
export function showSignInPage(tab: Window | null, address: string): void {
  if (tab) tab.location.href = address;
  else if (inDesktopApp()) window.open(address, "_blank");
  else window.location.href = address;
}

/** The desktop app knows this address and never loads it (desktop/src/main.ts). Any other window has no use for it. */
const FRONT = "https://front.desktop.catervas.invalid/";

/** A sign-in in the browser is done, so the desktop app comes back to the front. In a browser nothing happens. */
export function comeBackToApp(): void {
  if (inDesktopApp()) window.open(FRONT, "_blank");
}
