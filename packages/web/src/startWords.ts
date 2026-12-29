import { workspaceAgentName } from "@catervas/core";
import { inDesktopApp } from "./desktopApp";

/**
 * How a person starts Catervas or gets its link again. scripts/start.sh does both: when Catervas runs already, it
 * prints the link and opens the dashboard.
 */
export const START_WORDS = {
  offline: "The dashboard cannot reach Catervas on this computer. Open a terminal in the Catervas folder and run scripts/start.sh. Then press Try again.",
  signedOut:
    "For safety, a browser signs in with a link from Catervas. Each link works once. To get a new link, open a terminal in the Catervas folder and run scripts/start.sh.",
  lost: "Lost the connection to Catervas, trying again… Until it is back, this page can be out of date. If it stays away, run scripts/start.sh in the Catervas folder.",
  noAnswer: "The dashboard cannot reach Catervas. If this stays, run scripts/start.sh in the Catervas folder.",
  again: "Try again. If it fails again, run scripts/stop.sh and then scripts/start.sh in the Catervas folder.",
};

/** The same moments in the desktop app, which starts Catervas and connects to it by itself. */
export const APP_START_WORDS: typeof START_WORDS = {
  offline: "The app cannot reach Catervas and tries again by itself. If this takes longer than a minute, choose Quit Catervas in the menu at the top left, then open the app again.",
  signedOut: "The app signs you in by itself. Choose Quit Catervas in the menu at the top left, then open the app again.",
  lost: "Lost the connection to Catervas. The app opens it again… Until then, this page can be out of date.",
  noAnswer: "The app cannot reach Catervas and connects again by itself. If this stays, quit Catervas and open the app again.",
  again: "Try again. If it fails again, quit Catervas and open the app again.",
};

/** The name that a new agent gets, for the person to read and change before it is made. Empty where it is in no workspace. */
export const suggestedAgentName = (workspace: string | null, taken: readonly string[]): string => (workspace === null ? "" : workspaceAgentName(workspace, new Set(taken)));

/** The words for the window that shows this page. */
export const startWords = inDesktopApp() ? APP_START_WORDS : START_WORDS;
