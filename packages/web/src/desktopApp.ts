/** Whether the dashboard is in the window of the desktop app, which opens links in the person's own browser. */
export const inDesktopApp = () => typeof navigator !== "undefined" && navigator.userAgent.includes("CatervasDesktop/");
