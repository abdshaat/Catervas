/** Whether the dashboard is in the window of the desktop app, which opens links in the person's own browser. */
export const inDesktopApp = () => typeof navigator !== "undefined" && navigator.userAgent.includes("CatervasDesktop/");

/** Whether that app came from the Microsoft Store, which installs its updates and has rules of its own. */
export const inStoreApp = () => inDesktopApp() && navigator.userAgent.includes("CatervasStore");
