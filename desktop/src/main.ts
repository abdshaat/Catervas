import { app, BrowserWindow, ipcMain, Menu, nativeImage, net, Notification, powerMonitor, protocol, screen, session, shell, Tray, WebContentsView, type MenuItemConstructorOptions, type Session, type WebContents } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { AppUpdate, atRest, isNewer } from "./app-update.js";
import { Asker } from "./ask.js";
import { Catervas } from "./catervas.js";
import type { Ready } from "./connection.js";
import { isSignIn, localPorts, outsideLink, Ports } from "./links.js";
import { canvas, here, SAFE, servePages } from "./pages.js";
import type { Archive } from "./runtime.js";
import { permits, SESSION_COOKIE, signedHeaders } from "./session.js";
import { readSettings, saveSettings } from "./settings.js";
import type { Frame } from "./setup/page.js";
import { shown, type Progress } from "./setup/words.js";
import { openDoor, type Door } from "./socks.js";
import { linuxSystems, openAfterRestart, windowsProgram } from "./wsl.js";

/** What scripts/build.mjs learned about the archive when the app was built. It travels inside the signed app. */
declare const ARCHIVE: Omit<Archive, "file"> & { name: string };

const WINDOWS = process.platform === "win32";
const MAC = process.platform === "darwin";
/** Installed from the Microsoft Store, which updates the app and keeps it apart from the rest of Windows. */
const STORE = process.windowsStore === true;
/** Started with the computer, so the window waits until the person asks for it. */
const hidden = () => process.argv.includes("--hidden") || (process.platform === "darwin" && app.getLoginItemSettings().wasOpenedAtLogin);
const began = Date.now();
/** A line in the app's log. It never holds the secret of Catervas or anything of the person's work. */
const note = (text: string) => {
  try {
    fs.mkdirSync(app.getPath("logs"), { recursive: true });
    const file = path.join(app.getPath("logs"), "app.log");
    if (fs.existsSync(file) && fs.statSync(file).size > 1_000_000) fs.renameSync(file, `${file}.old`);
    fs.appendFileSync(file, `${new Date().toISOString()} +${Date.now() - began}ms ${text}\n`);
  } catch {
    // The app works without its log.
  }
};

// Windows knows a package from the Store by its own name.
if (!STORE) app.setAppUserModelId("com.catervas.desktop");
if (process.env.CATERVAS_DESKTOP_DATA) app.setPath("userData", process.env.CATERVAS_DESKTOP_DATA);
// Every page of the app runs in the browser's sandbox.
app.enableSandbox();
protocol.registerSchemesAsPrivileged([{ scheme: "catervas-app", privileges: { standard: true, secure: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(main);

async function main(): Promise<void> {
  const folder = app.getPath("userData");
  let settings = readSettings(folder);
  /** The installer of an update opened the app again, and not the person. */
  const updated = process.argv.includes("--updated") && settings.update?.version === app.getVersion();
  /** The window was hidden before that update, so it stays hidden. */
  const stayHidden = updated && settings.update?.hidden === true;
  const change = (next: Partial<typeof settings>) => {
    settings = { ...settings, ...next };
    saveSettings(folder, settings);
  };

  /** The app's one window. Its own page is the title bar and the first page. The dashboard stands under the title bar. */
  let shellWindow: BrowserWindow | null = null;
  let dashboard: WebContentsView | null = null;
  /** The dashboard was painted, and the first page is gone. */
  let open = false;
  let tray: Tray | null = null;
  let door: Door | null = null;
  let progress: Progress = { at: "start", first: false };
  let quitting = false;
  /** The person was asked whether to remove Catervas, and that goes on. */
  let removing = false;
  /** The dashboard's own address, such as http://127.0.0.1:4777. */
  let origin: string | null = null;

  const { name, ...about } = ARCHIVE;
  const resources = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "resources");
  const catervas = new Catervas({
    archive: { ...about, file: path.join(resources, name) },
    platform: process.platform,
    chosen: () => settings.linux,
    onProgress: (next) => {
      if (next.at !== "copy") note(next.at === "problem" ? `problem: ${next.title}: ${next.text}` : next.at);
      progress = next;
      showProgress();
    },
    onReady: (ready) => void opened(ready),
  });
  const ports = new Ports((port) => catervas.reach(port));
  const updates = WINDOWS && !STORE && app.isPackaged ? followCatervas() : null;

  const pagesOfApp = session.fromPartition("setup");
  servePages(pagesOfApp, () => settings.dark);
  lock(pagesOfApp, () => null);
  const asker = new Asker(pagesOfApp, () => settings.dark, () => (shellWindow?.isVisible() && !shellWindow.isMinimized() ? shellWindow : null), () => {
    // The window behind a question goes a little darker, so that the eye finds the question.
    veils = [];
    for (const page of [shellWindow?.webContents, dashboard?.webContents]) if (page) cover(page);
    return () => {
      for (const { page, key } of veils ?? []) void key.then((name) => (page.isDestroyed() ? undefined : page.removeInsertedCSS(name))).catch(() => undefined);
      veils = null;
    };
  });
  /** The pages that are darker while a question is open, or null without one. */
  let veils: { page: WebContents; key: Promise<string> }[] | null = null;
  const cover = (page: WebContents) => void (page.isDestroyed() || veils?.push({ page, key: page.insertCSS(VEIL) }));
  const pages = session.fromPartition("persist:dashboard");
  /** Where Catervas is and what lets this window in. */
  let signIn: { origin: string; token: string } | null = null;
  pages.webRequest.onBeforeSendHeaders((details, answer) => answer({ requestHeaders: signedHeaders(details.url, details.requestHeaders, signIn) }));
  lock(pages, () => origin);

  // ---- the window: a title bar, and the first page until the dashboard is there ------------------

  function shellOf(visible = !hidden() && !stayHidden, quietly = false): BrowserWindow {
    if (shellWindow && !shellWindow.isDestroyed()) return shellWindow;
    const window = new BrowserWindow({
      ...place(),
      minWidth: 420,
      minHeight: 480,
      title: "Catervas",
      show: false,
      backgroundColor: canvas(settings.dark),
      // The page draws the title bar, and Windows only its three buttons on it.
      titleBarStyle: "hidden",
      ...(MAC ? { trafficLightPosition: { x: 14, y: (TITLE_BAR - 14) / 2 } } : { titleBarOverlay: controls() }),
      webPreferences: { ...SAFE, session: pagesOfApp, preload: here("preload.cjs") },
    });
    shellWindow = window;
    window.setMenuBarVisibility(false);
    big = settings.window?.maximized === true;
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.once("ready-to-show", () => {
      if (visible && !window.isDestroyed()) appear(window, quietly);
    });
    for (const each of ["resize", "maximize", "unmaximize", "enter-full-screen", "leave-full-screen", "show", "restore"] as const) window.on(each as "resize", layOut);
    window.on("focus", () => {
      if (open) dashboard?.webContents.focus();
    });
    // The two buttons at the side of many mice.
    window.on("app-command", (_event, command) => {
      if (command === "browser-backward") go(-1);
      else if (command === "browser-forward") go(1);
    });
    window.on("close", (event) => {
      if (quitting) return;
      event.preventDefault();
      // Closed by the person before Catervas was there.
      if (!origin) return void quit();
      keepPlace(window);
      // The agents go on, so the app goes on beside the clock.
      window.hide();
      if (!settings.toldAboutTray && tray && WINDOWS && Notification.isSupported()) {
        const told = new Notification({ title: "Your agents keep working", body: "Open or quit Catervas from its symbol beside the clock.", silent: true });
        told.on("click", show);
        told.show();
        change({ toldAboutTray: true });
      }
    });
    window.once("closed", () => {
      if (shellWindow === window) shellWindow = null;
    });
    void window.loadURL("catervas-app://setup/index.html");
    return window;
  }

  /** Whether the window was maximized the last time. Electron shows a window that it makes maximal, so that waits for the first show. */
  let big = false;
  function appear(window: BrowserWindow, quietly = false): void {
    if (big) window.maximize();
    big = false;
    // After an update the person possibly works in another program by now.
    if (quietly) window.showInactive();
    else window.show();
  }

  const controls = () => ({ color: "#00000000", symbolColor: settings.dark ? "#c4c1ba" : "#3a3e45", height: TITLE_BAR - 1 });
  const keepPlace = (window: BrowserWindow) => change({ window: { ...window.getNormalBounds(), maximized: window.isMaximized() } });

  /** Put the dashboard under the title bar. Until it is painted it waits below the edge of the window, at its
   *  real size. One row of it stays inside, because Chromium draws nothing for a page that is wholly out of sight. */
  function layOut(): void {
    if (!dashboard || !shellWindow || shellWindow.isDestroyed()) return;
    const { width, height } = shellWindow.getContentBounds();
    const top = shellWindow.isFullScreen() ? 0 : TITLE_BAR;
    dashboard.setBounds({ x: 0, y: open ? top : height - 1, width, height: Math.max(0, height - top) });
  }

  function showFrame(): void {
    const history = dashboard?.webContents.navigationHistory;
    const frame: Frame = { open, dark: settings.dark, back: history?.canGoBack() ?? false, forward: history?.canGoForward() ?? false };
    if (shellWindow && !shellWindow.isDestroyed()) shellWindow.webContents.send("setup:frame", frame);
  }

  function showProgress(): void {
    // A connection that is lost for a moment comes back behind the dashboard. What the person must do comes in front.
    if ((open && progress.at !== "problem") || (removing && !shellWindow)) return;
    if (progress.at === "problem" && !quitting) {
      open = false;
      layOut();
      showFrame();
      if (!shellWindow) shellOf(true);
      else if (!shellWindow.isVisible()) appear(shellWindow);
    }
    if (shellWindow && !shellWindow.isDestroyed()) shellWindow.webContents.send("setup:show", shown(progress, settings.used));
  }

  const go = (steps: -1 | 1) => {
    const history = dashboard?.webContents.navigationHistory;
    if (open && history?.canGoToOffset(steps)) history.goToOffset(steps);
  };

  ipcMain.on("setup:open", (event) => {
    if (event.sender !== shellWindow?.webContents) return;
    showFrame();
    if (!open) showProgress();
  });
  ipcMain.on("setup:press", (event, button: unknown) => {
    if (event.sender !== shellWindow?.webContents) return;
    if (button === "again") void catervas.open();
    else if (button === "quit") void quit();
    else if (button === "back") go(-1);
    else if (button === "forward") go(1);
    else if (button === "menu") Menu.buildFromTemplate([...viewItems(), { type: "separator" }, ...appItems()]).popup({ window: shellWindow!, x: 36, y: TITLE_BAR - 2 });
    else if (button === "install-wsl") void catervas.installWsl();
    else if (button === "install-linux") void catervas.installLinux();
    else if (button === "upgrade-wsl") void catervas.upgradeWsl();
    else if (button === "restart") void restartWindows();
  });

  /** Windows starts again after the installation of WSL, and the app opens by itself after that. */
  async function restartWindows(): Promise<void> {
    await openAfterRestart(process.execPath, STORE);
    if ((await windowsProgram("shutdown.exe", ["/r", "/t", "0"])) === 0) quitting = true;
    else {
      await asker.tell("Windows did not restart", "Restart it from the Start menu. Then open Catervas, and it goes on from here.");
      showProgress();
    }
  }

  // ---- the dashboard -------------------------------------------------------

  async function opened(ready: Ready): Promise<void> {
    note(`ready: Catervas ${ready.version ?? "of before the app"} (${ready.kind ?? "unknown"}), started ${ready.started} ${ready.took}`);
    if (ready.returned) {
      note(`the update to ${ARCHIVE.version} did not work, and Catervas ${ready.version ?? "from before"} goes on`);
      if (Notification.isSupported()) {
        const told = new Notification({ title: "The update did not work", body: `Catervas ${ready.version ?? "from before"} goes on with your work as it was before.`, silent: true });
        told.on("click", show);
        told.show();
      }
    }
    const next = `http://127.0.0.1:${ready.port}`;
    const same = next === origin;
    origin = next;
    if (!door) {
      door = await openDoor((port) => catervas.reach(port), () => catervas.ready?.port ?? null);
      // Every request of the window goes through the door, also those to this computer itself.
      await pages.setProxy({ proxyRules: `socks5://127.0.0.1:${door.port}`, proxyBypassRules: "<-loopback>" });
      await pages.closeAllConnections();
    }
    signIn = { origin: next, token: ready.token };
    await pages.cookies.remove(next, SESSION_COOKIE);
    drawTray();
    // A sign-in to a service comes back to Catervas's own port in the person's browser.
    if (WINDOWS) void ports.open(ready.port).then((how) => note(`port of Catervas: ${how}`));
    updates?.seen(ready.version);
    // Only the question about the removal is on the screen.
    if (removing && !shellWindow) return;
    if (!dashboard) return openDashboard(next);
    if (!same) return void dashboard.webContents.loadURL(`${next}/`);
    // Its page waits between its tries to connect again. It need not wait any more.
    void dashboard.webContents.executeJavaScript('window.dispatchEvent(new Event("online"))').catch(() => undefined);
    reveal();
  }

  function openDashboard(address: string): void {
    const window = shellOf();
    const view = new WebContentsView({ webPreferences: { ...SAFE, session: pages } });
    dashboard = view;
    const contents = view.webContents;
    view.setBackgroundColor(canvas(settings.dark));
    contents.setUserAgent(`${contents.getUserAgent().replace(/ (catervas-desktop|Catervas|Electron)\/\S+/g, "")} CatervasDesktop/${app.getVersion()}${STORE ? " CatervasStore" : ""}`);
    keepInside(contents, window);
    window.contentView.addChildView(view);
    layOut();
    // The dashboard names its background as the colour of its window. White is its light look.
    contents.on("did-change-theme-color", (_event, colour) => {
      if (colour === null) return;
      const dark = colour.toUpperCase() !== "#FFFFFF";
      if (dark === settings.dark) return;
      change({ dark });
      view.setBackgroundColor(canvas(dark));
      if (!window.isDestroyed()) {
        window.setBackgroundColor(canvas(dark));
        if (!MAC) window.setTitleBarOverlay(controls());
      }
      showFrame();
    });
    let failed = false;
    contents.on("did-start-navigation", (event) => {
      if (event.isMainFrame && !event.isSameDocument) failed = false;
    });
    // A page that loads while a question is open is as dark as the rest.
    contents.on("dom-ready", () => cover(contents));
    contents.on("dom-ready", () => void contents.executeJavaScript(PAINTED).then(() => failed || reveal(), () => undefined));
    contents.on("did-fail-load", (_event, code, text, _address, main) => {
      if (!main || code === -3) return;
      failed = true;
      note(`the dashboard did not load: ${code} ${text}`);
      setTimeout(() => !contents.isDestroyed() && origin && void contents.loadURL(`${origin}/`), 1_000);
    });
    contents.on("render-process-gone", (_event, details) => {
      note(`the page ended: ${details.reason}`);
      if (details.reason !== "clean-exit" && !contents.isDestroyed()) contents.reload();
    });
    contents.on("did-navigate", showFrame);
    contents.on("did-navigate-in-page", showFrame);
    contents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || !input.alt || input.control || input.shift || input.meta || MAC) return;
      if (input.key !== "ArrowLeft" && input.key !== "ArrowRight") return;
      event.preventDefault();
      go(input.key === "ArrowLeft" ? -1 : 1);
    });
    contents.once("destroyed", () => {
      if (dashboard !== view) return;
      dashboard = null;
      open = false;
    });
    void contents.loadURL(`${address}/`);
  }

  /** Take the first page away, once the dashboard behind it is painted. */
  function reveal(): void {
    if (open || !dashboard || !catervas.ready) return;
    note("dashboard shown");
    open = true;
    if (!settings.used) change({ used: true });
    layOut();
    showFrame();
    if (shellWindow?.isFocused()) dashboard.webContents.focus();
  }

  /** The dashboard shows only itself. Everything else opens in the person's own browser. */
  function keepInside(contents: WebContents, window: BrowserWindow): void {
    // The door carries no direct call of a page to another computer, so the window makes none (socks.ts).
    contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    contents.setWindowOpenHandler(({ url }) => {
      // The dashboard says that a sign-in in the browser is done.
      if (url === FRONT) {
        if (Date.now() < awaited) comeToFront();
        awaited = 0;
        return { action: "deny" };
      }
      // A picture or a mockup of Catervas itself, which the person's browser is not signed in to see.
      if (origin !== null && outsideLink(url)?.origin === origin) openInside(url);
      else openOutside(url);
      return { action: "deny" };
    });
    const stay = (event: { preventDefault(): void }, url: string) => {
      if (origin !== null && new URL(url).origin === origin) return;
      event.preventDefault();
      openOutside(url);
    };
    contents.on("will-navigate", (event) => stay(event, event.url));
    contents.on("will-redirect", (event) => stay(event, event.url));
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.on("context-menu", (_event, on) => {
      const items: MenuItemConstructorOptions[] = [];
      for (const word of on.dictionarySuggestions.slice(0, 4)) items.push({ label: word, click: () => contents.replaceMisspelling(word) });
      if (items.length > 0) items.push({ type: "separator" });
      if (on.isEditable) items.push({ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" });
      else if (on.selectionText.trim() !== "") items.push({ role: "copy" });
      if (on.linkURL && outsideLink(on.linkURL)) items.push({ label: "Copy link", click: () => void import("electron").then(({ clipboard }) => clipboard.writeText(on.linkURL)) });
      if (items.length > 0) Menu.buildFromTemplate(items).popup({ window });
    });
  }

  /** Another page of Catervas, in a window of its own with the same locks. */
  function openInside(address: string): void {
    const window = new BrowserWindow({ width: 1100, height: 800, minWidth: 420, minHeight: 480, title: "Catervas", backgroundColor: canvas(settings.dark), webPreferences: { ...SAFE, session: pages } });
    window.setMenuBarVisibility(false);
    keepInside(window.webContents, window);
    void window.loadURL(address);
  }

  function openOutside(address: string): void {
    const link = outsideLink(address);
    if (!link) return note("a link that is not a web address was not opened");
    // Only the place is noted. The rest of the address can hold a code of the sign-in.
    note(`opened in the browser: ${link.host || link.protocol}`);
    if (isSignIn(link)) awaited = Date.now() + 30 * 60_000;
    if (WINDOWS) for (const port of localPorts(link)) void ports.open(port).then((how) => note(`port ${port} for a link: ${how}`));
    void shell.openExternal(link.href);
  }

  /** Until when the end of a sign-in brings the window back. A page of the browser was opened from here before that. */
  let awaited = 0;

  /** The person approved in the browser and comes back. Windows lets no program take the front, but one can stand on top. */
  function comeToFront(): void {
    note("the sign-in is done");
    show();
    if (WINDOWS && shellWindow) {
      shellWindow.setAlwaysOnTop(true);
      shellWindow.setAlwaysOnTop(false);
    } else if (MAC) app.focus({ steal: true });
  }

  // ---- the update of the app itself --------------------------------------------

  /** Install the version of the app that Catervas has now, after the person updated Catervas. */
  function followCatervas(): AppUpdate {
    if (settings.update && !isNewer(settings.update.version, app.getVersion())) change({ update: null });
    return new AppUpdate({
      current: app.getVersion(),
      folder: path.join(folder, "updates"),
      ...(process.env.CATERVAS_DESKTOP_RELEASES && { releases: process.env.CATERVAS_DESKTOP_RELEASES }),
      fetch: (address, options) => net.fetch(address, options),
      atRest: async () => {
        if (quitting || removing || veils !== null || !catervas.ready) return false;
        const writing = open && ((await dashboard?.webContents.executeJavaScript(WRITING).catch(() => false)) as boolean);
        return atRest({ seen: seen(), idleSeconds: powerMonitor.getSystemIdleTime(), writing });
      },
      tried: () => settings.update,
      install: (file, { version, tries, asked }) => {
        if (shellWindow && !shellWindow.isDestroyed()) keepPlace(shellWindow);
        change({ update: { version, tries, hidden: !asked && !seen() } });
        return new Promise((resolve) => {
          // The installer closes the app when it is ready to, keeps Linux awake meanwhile, and opens the new app. So an installer that Windows does
          // not start leaves the app as it is. A person who asked for it sees its window.
          const child = spawn(file, asked ? [] : ["/S", "--updated", "--force-run"], { detached: true, stdio: "ignore", cwd: app.getPath("temp") });
          const ended = (how: string) => {
            note(`the installer of ${version} ended, and the app is still open: ${how}`);
            resolve();
          };
          child.once("error", (error) => ended(error.message));
          child.once("exit", (code) => ended(String(code)));
        });
      },
      note,
      onReady: () => tray && drawTray(),
      onFailed: () => {
        if (!Notification.isSupported()) return;
        const told = new Notification({ title: "The app was not updated", body: "Catervas works as before. To try again, open the menu of its symbol beside the clock.", silent: true });
        told.on("click", show);
        told.show();
      },
    });
  }

  /** Whether the person can see the window now. */
  const seen = () => shellWindow !== null && !shellWindow.isDestroyed() && shellWindow.isVisible() && !shellWindow.isMinimized();

  // ---- beside the clock, and the menu ----------------------------------------

  function show(): void {
    const window = shellOf(true);
    // The page of the dashboard is gone, but the connection is there.
    if (!dashboard && origin && catervas.ready) openDashboard(origin);
    // A connection that could not come back is tried again when the person asks for the window.
    if (!catervas.ready) void catervas.open();
    if (window.isMinimized()) window.restore();
    appear(window);
    window.focus();
  }

  /** What the person can do with the app itself, beside the clock and in the menu of the window. */
  function appItems(): MenuItemConstructorOptions[] {
    const ready = catervas.ready;
    const items: MenuItemConstructorOptions[] = [];
    if (updates?.ready) items.push({ label: `Update the app to ${updates.ready}`, click: () => void updates.now() });
    if (ready?.newer) items.push({ label: `Update Catervas to ${ready.newer}…`, click: () => void replace(ready) });
    if (WINDOWS && catervas.system) items.push({ label: `Runs in ${catervas.system}…`, click: () => void chooseLinux() });
    // For a package from the Store, only the person switches this, on the page of Windows for it.
    if (STORE) items.push({ label: "Start with Windows…", click: () => void shell.openExternal("ms-settings:startupapps") });
    else
      items.push({
        label: WINDOWS ? "Start with Windows" : "Start at login",
        type: "checkbox",
        checked: app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin,
        click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: ["--hidden"] }),
      });
    if (ready?.kind === "ready") items.push({ type: "separator" }, { label: "Remove Catervas…", click: () => void removeAll() });
    items.push({ type: "separator" }, { label: `Version ${app.getVersion()}`, enabled: false }, { label: "Quit Catervas", click: () => void leave() });
    return items;
  }

  /** The look of the dashboard. The usual items of Electron would change the title bar and not the page under it. */
  function viewItems(): MenuItemConstructorOptions[] {
    const contents = () => (open ? dashboard?.webContents : undefined);
    const zoom = (by: number | null) => () => {
      const page = contents();
      page?.setZoomLevel(by === null ? 0 : Math.max(-3, Math.min(5, page.getZoomLevel() + by)));
    };
    return [
      { label: "Reload", accelerator: "CommandOrControl+R", click: () => contents()?.reload() },
      { type: "separator" },
      { label: "Larger", accelerator: "CommandOrControl+Plus", click: zoom(0.5) },
      { label: "Smaller", accelerator: "CommandOrControl+-", click: zoom(-0.5) },
      { label: "Usual size", accelerator: "CommandOrControl+0", click: zoom(null) },
      { type: "separator" },
      { role: "togglefullscreen", label: "Full screen" },
    ];
  }

  function drawTray(): void {
    if (!tray) {
      const image = nativeImage.createFromPath(here(MAC ? "trayTemplate.png" : WINDOWS ? "tray.ico" : "tray.png"));
      tray = new Tray(image);
      tray.setToolTip("Catervas");
      tray.on("click", () => (MAC ? undefined : show()));
    }
    tray.setContextMenu(Menu.buildFromTemplate([{ label: "Open Catervas", click: show }, { type: "separator" }, ...appItems()]));
  }

  async function replace(ready: Ready): Promise<void> {
    const { index } = await asker.ask({
      title: `Update Catervas to ${ready.newer}?`,
      text: `${ready.version ? `Catervas ${ready.version}` : "An older Catervas"} runs now. The app stops it, and starts the newer one with the same workspaces and agents.`,
      buttons: [{ label: "Update", kind: "main" }, { label: "Not now" }],
      cancel: 1,
    });
    if (index !== 0) return;
    await catervas.replace().catch((error: Error) => asker.tell("Catervas was not updated", error.message));
    dashboard?.webContents.reload();
  }

  async function chooseLinux(): Promise<void> {
    const systems = ((await linuxSystems()) ?? []).filter((system) => system.version === 2 && !/^(docker|rancher|podman)-/i.test(system.name));
    const { index } = await asker.ask({
      title: "Where should Catervas run?",
      text: "Each Linux system has its own workspaces and agents. The app starts again after a change.",
      choices: systems.map((system) => ({ label: system.name, ...(system.name === catervas.system && { note: "Runs here now" }) })),
      buttons: [{ label: "Cancel" }],
      cancel: systems.length,
    });
    const next = systems[index];
    if (!next || next.name === catervas.system) return;
    change({ linux: next.name });
    app.relaunch({ args: process.argv.slice(1).filter((each) => each !== "--hidden") });
    await quit();
  }

  /** The program that takes the app out of Windows. A package of the Store and an app on a Mac have none. */
  const uninstaller = path.join(path.dirname(process.execPath), "Uninstall Catervas.exe");

  /**
   * Take Catervas out of Linux or the Mac, and then the app itself. Windows alone would leave what is inside Linux.
   * The work is deleted only after a tick and a second question. `leaving` says that the person came from Windows's
   * list of apps, so the app goes also when Catervas cannot be reached.
   */
  async function removeAll(leavingWindows = false): Promise<void> {
    if (removing) return;
    removing = true;
    try {
      await remove(leavingWindows);
    } finally {
      removing = false;
    }
  }

  async function remove(leavingWindows: boolean): Promise<void> {
    // A Catervas that the person started from its repository is theirs, and stays.
    const own = () => catervas.ready === null || catervas.ready.kind === "ready";
    const asked = await asker.ask({
      title: "Remove Catervas?",
      text: own() ? "Your agents stop, and the program is deleted. Your workspaces stay in the folder .catervas, so you can come back to them." : "The app is removed. The Catervas that you started yourself stays.",
      ...(own() && { tick: "Also delete my workspaces, conversations and sign-ins" }),
      buttons: [{ label: "Remove", kind: "danger" }, { label: "Cancel" }],
      cancel: 1,
    });
    const quitAfter = leavingWindows && !shellWindow;
    if (asked.index !== 0) return quitAfter ? quit() : undefined;
    if (asked.ticked) {
      const sure = await asker.ask({
        title: "Delete all your work?",
        text: "This deletes every workspace with its files, conversations and sign-ins. Nobody can bring them back.",
        buttons: [{ label: "Delete everything", kind: "danger" }, { label: "Cancel" }],
        cancel: 1,
      });
      if (sure.index !== 0) return quitAfter ? quit() : undefined;
    }
    if (!catervas.ready) await catervas.open();
    if (own()) {
      try {
        await catervas.remove(asked.ticked);
      } catch (error) {
        if (!leavingWindows) return asker.tell("Catervas was not removed", (error as Error).message);
        const { index } = await asker.ask({
          title: "Remove only the app?",
          text: `The app could not take Catervas out of Linux. ${(error as Error).message} You can remove the app now, and what is in Linux stays there.`,
          buttons: [{ label: "Remove the app", kind: "danger" }, { label: "Cancel" }],
          cancel: 1,
        });
        if (index !== 0) return quitAfter ? quit() : undefined;
      }
    }
    note("removed");
    if (WINDOWS && !STORE && fs.existsSync(uninstaller)) {
      // It waits until the app is gone, and then takes its files.
      spawn(uninstaller, ["/currentuser", "/S", ...(asked.ticked ? ["--delete-app-data"] : [])], { detached: true, stdio: "ignore", cwd: app.getPath("temp") }).unref();
      return quit();
    }
    await asker.tell("Now remove the app", WINDOWS ? "Windows opens its list of apps. Find Catervas there, and remove it." : "Move Catervas from Applications to the bin.");
    if (WINDOWS) await shell.openExternal("ms-settings:appsfeatures");
    await quit();
  }

  /** Quit, after a question when an agent is in the middle of its work. */
  async function leave(): Promise<void> {
    // A Catervas that the person started themselves goes on after the app quits, and so do its agents.
    const busy = catervas.ready?.kind === "ready" ? await catervas.busyAgents() : [];
    if (busy.length > 0) {
      const { index } = await asker.ask({
        title: busy.length === 1 ? `${busy[0]} is still at work` : `${busy.length} agents are still at work`,
        text: busy.length === 1 ? "Its work stops when you quit. To let it go on, close the window instead." : "Their work stops when you quit. To let them go on, close the window instead.",
        buttons: [{ label: "Keep Catervas open", kind: "main" }, { label: "Quit" }],
        cancel: 0,
      });
      if (index === 0) return;
    }
    await quit();
  }

  let leaving: Promise<void> | null = null;
  function quit(): Promise<void> {
    leaving ??= (async () => {
      quitting = true;
      note("quit");
      if (shellWindow && !shellWindow.isDestroyed()) {
        if (origin) keepPlace(shellWindow);
        shellWindow.hide();
      }
      await Promise.race([catervas.quit(), new Promise((resolve) => setTimeout(resolve, 20_000))]);
      ports.close();
      door?.close();
      tray?.destroy();
      app.exit(0);
    })();
    return leaving;
  }

  app.on("before-quit", (event) => {
    if (leaving) return;
    event.preventDefault();
    void quit();
  });
  app.on("window-all-closed", () => undefined);
  app.on("second-instance", (_event, words) => (words.includes("--remove") ? void removeAll(true) : show()));
  app.on("activate", show);
  Menu.setApplicationMenu(menu(viewItems(), () => void leave()));

  function place(): { width: number; height: number; x?: number; y?: number } {
    const saved = settings.window;
    const area = screen.getPrimaryDisplay().workArea;
    const size = { width: Math.min(saved?.width ?? 1280, area.width), height: Math.min(saved?.height ?? 840, area.height) };
    // A place on a screen that is no longer there would open the window out of sight.
    const seen = saved?.x !== undefined && saved.y !== undefined && screen.getAllDisplays().some(({ workArea: each }) => saved.x! + 80 < each.x + each.width && saved.x! + size.width - 80 > each.x && saved.y! >= each.y - 8 && saved.y! + 80 < each.y + each.height);
    return seen ? { ...size, x: saved!.x!, y: saved!.y! } : size;
  }

  note(`Catervas ${app.getVersion()} with ${ARCHIVE.version} for ${ARCHIVE.target}`);
  powerMonitor.on("resume", () => catervas.check());
  // Windows's list of apps opens the app like this when the person presses Uninstall there (installer/installer.nsh).
  if (process.argv.includes("--remove")) return removeAll(true);
  if (!hidden() && !stayHidden) shellOf(true, updated);
  await catervas.open();
}

/** The height of the title bar, as in src/setup/setup.css. */
const TITLE_BAR = 40;
/** The address that the dashboard "opens" when a sign-in is done (packages/web/src/desktopApp.ts). It is never loaded. */
const FRONT = "https://front.desktop.catervas.invalid/";
const VEIL = 'html::after { content: ""; position: fixed; inset: 0; z-index: 2147483647; background: rgb(10 11 13 / 0.32); }';
/** Whether a text on the page is not sent or saved yet. */
const WRITING = '[...document.querySelectorAll("textarea")].some((each) => each.value.trim() !== "")';
/** Ends when the dashboard has drawn its first screen. A window that nobody sees draws nothing, so there is a limit. */
const PAINTED = `new Promise((done) => {
  const look = () => (document.getElementById("root")?.childElementCount ? requestAnimationFrame(() => requestAnimationFrame(done)) : setTimeout(look, 16));
  look();
  setTimeout(done, 4000);
}).then(() => undefined)`;

/** Refuse what a page asks of the computer, but for the few things the dashboard needs. */
function lock(of: Session, dashboard: () => string | null): void {
  of.setPermissionRequestHandler((contents, permission, answer, details) => {
    const kinds = "mediaTypes" in details ? (details.mediaTypes ?? []) : [];
    answer(permits(permission, originOf(details.requestingUrl || contents.getURL()), dashboard(), kinds));
  });
  of.setPermissionCheckHandler((_contents, permission, origin, details) => permits(permission, originOf(origin), dashboard(), details.mediaType ? [details.mediaType] : []));
  of.setDevicePermissionHandler(() => false);
}

function originOf(address: string): string {
  try {
    return new URL(address).origin;
  } catch {
    return "";
  }
}

function menu(viewItems: MenuItemConstructorOptions[], leave: () => void): Menu {
  const view: MenuItemConstructorOptions = { label: "View", submenu: viewItems };
  const edit: MenuItemConstructorOptions = { role: "editMenu" };
  const quit: MenuItemConstructorOptions = { label: "Quit Catervas", accelerator: "CommandOrControl+Q", click: leave };
  return Menu.buildFromTemplate(
    MAC
      ? [{ label: "Catervas", submenu: [{ role: "about" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, quit] }, edit, view, { role: "windowMenu" }]
      : [{ label: "Catervas", submenu: [quit] }, edit, view],
  );
}
