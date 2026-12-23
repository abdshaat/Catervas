import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, protocol, screen, session, shell, Tray, type MenuItemConstructorOptions, type Session } from "electron";
import fs from "node:fs";
import path from "node:path";
import { Catervas } from "./catervas.js";
import type { Ready } from "./connection.js";
import { localPorts, outsideLink, Ports } from "./links.js";
import type { Archive } from "./runtime.js";
import { permits, SESSION_COOKIE, sessionValue } from "./session.js";
import { readSettings, saveSettings } from "./settings.js";
import { shown, type Progress } from "./setup/words.js";
import { openDoor, type Door } from "./socks.js";
import { linuxSystems } from "./wsl.js";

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

const here = (file: string) => path.join(app.getAppPath(), "dist", file);

async function main(): Promise<void> {
  const folder = app.getPath("userData");
  let settings = readSettings(folder);
  const change = (next: Partial<typeof settings>) => {
    settings = { ...settings, ...next };
    saveSettings(folder, settings);
  };

  let first: BrowserWindow | null = null;
  let dashboard: BrowserWindow | null = null;
  let tray: Tray | null = null;
  let door: Door | null = null;
  let progress: Progress = { at: "start", first: false };
  let quitting = false;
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

  // ---- the first page ----------------------------------------------------

  const setupSession = session.fromPartition("setup");
  serveSetup(setupSession, () => settings.dark);
  lock(setupSession, () => null);

  function showFirst(): BrowserWindow {
    if (first && !first.isDestroyed()) return first;
    const window = new BrowserWindow({
      ...place(),
      ...LOOK,
      backgroundColor: colour(),
      show: false,
      webPreferences: { ...SAFE, session: setupSession, preload: here("preload.cjs") },
    });
    first = window;
    window.once("ready-to-show", () => {
      // The dashboard may already be there on a fast start.
      if (!window.isDestroyed() && !dashboard?.isVisible()) window.show();
    });
    window.once("closed", () => {
      if (first === window) first = null;
      // Closed by the person before Catervas was there.
      if (!quitting && !dashboard) app.quit();
    });
    void window.loadURL("catervas-app://setup/index.html");
    return window;
  }

  function showProgress(): void {
    if (first && !first.isDestroyed()) first.webContents.send("setup:show", shown(progress));
    else if (progress.at === "problem" && !quitting) showFirst();
  }

  ipcMain.on("setup:open", (event) => {
    if (event.sender === first?.webContents) showProgress();
  });
  ipcMain.on("setup:press", (event, button: unknown) => {
    if (event.sender !== first?.webContents) return;
    if (button === "again") void catervas.open();
    else if (button === "quit") app.quit();
    else if (button === "install-wsl") void installWsl();
    else if (button === "upgrade-wsl") void upgradeWsl();
  });

  async function installWsl(): Promise<void> {
    progress = { at: "linux", host: "the installation of Linux for Windows" };
    showProgress();
    const done = await Catervas.installWsl();
    progress = done
      ? { at: "problem", title: "Restart the computer", text: "Windows finishes the installation when it starts again. Then open Catervas.", help: "again" }
      : { at: "problem", title: "Linux for Windows is not installed", text: "Windows did not install it. Try again, and choose Yes when Windows asks for permission.", help: "install-wsl" };
    showProgress();
  }

  async function upgradeWsl(): Promise<void> {
    progress = { at: "linux", host: `${catervas.system ?? "Linux"} on WSL 2` };
    showProgress();
    await catervas.upgradeWsl();
    await catervas.open();
  }

  // ---- the dashboard -------------------------------------------------------

  const pages = session.fromPartition("persist:dashboard");
  lock(pages, () => origin);

  async function opened(ready: Ready): Promise<void> {
    note(`ready: Catervas ${ready.version ?? "of before the app"} (${ready.kind ?? "unknown"}), started ${ready.started} ${ready.took}`);
    if (ready.returned) {
      note(`the update to ${ARCHIVE.version} did not work, and Catervas ${ready.version ?? "from before"} goes on`);
      new Notification({ title: "The update did not work", body: `Catervas ${ready.version ?? ""} goes on with your work as it was before.`.replace("  ", " ") }).show();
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
    await pages.cookies.set({ url: next, name: SESSION_COOKIE, value: sessionValue(ready.token), httpOnly: true, sameSite: "strict", path: "/" });
    drawTray();
    // A sign-in to a service comes back to Catervas's own port in the person's browser.
    if (WINDOWS) void ports.open(ready.port).then((how) => note(`port of Catervas: ${how}`));
    if (dashboard && !dashboard.isDestroyed()) {
      if (!same) void dashboard.loadURL(`${next}/`);
      // Its page waits between its tries to connect again. It need not wait any more.
      else void dashboard.webContents.executeJavaScript('window.dispatchEvent(new Event("online"))').catch(() => undefined);
      first?.destroy();
      return;
    }
    openDashboard(next);
  }

  function openDashboard(address: string, visible = !hidden()): void {
    const window = new BrowserWindow({ ...place(), ...LOOK, backgroundColor: colour(), show: false, webPreferences: { ...SAFE, session: pages } });
    dashboard = window;
    window.webContents.setUserAgent(`${window.webContents.getUserAgent().replace(/ (catervas-desktop|Catervas|Electron)\/\S+/g, "")} CatervasDesktop/${app.getVersion()}${STORE ? " CatervasStore" : ""}`);
    if (settings.window?.maximized) window.maximize();
    keepInside(window);
    const reveal = () => {
      if (window.isDestroyed() || window.isVisible()) return;
      note("dashboard shown");
      if (visible || first?.isVisible()) window.show();
      first?.destroy();
    };
    // The dashboard names its background as the colour of its window. White is its light look.
    window.webContents.on("did-change-theme-color", (_event, colour) => {
      if (colour === null) return;
      const dark = colour.toUpperCase() !== "#FFFFFF";
      if (dark !== settings.dark) change({ dark });
    });
    window.once("ready-to-show", reveal);
    window.webContents.on("did-fail-load", (_event, code, text, _address, main) => {
      if (!main || code === -3) return;
      note(`the dashboard did not load: ${code} ${text}`);
      setTimeout(() => !window.isDestroyed() && origin && void window.loadURL(`${origin}/`), 1_000);
    });
    window.webContents.on("render-process-gone", (_event, details) => {
      note(`the page ended: ${details.reason}`);
      if (details.reason !== "clean-exit" && !window.isDestroyed()) window.webContents.reload();
    });
    window.on("close", (event) => {
      const bounds = window.getNormalBounds();
      change({ window: { ...bounds, maximized: window.isMaximized() } });
      if (quitting) return;
      // The agents go on, so the app goes on beside the clock.
      event.preventDefault();
      window.hide();
      if (!settings.toldAboutTray && tray && WINDOWS) {
        tray.displayBalloon({ title: "Catervas goes on", content: "Your agents keep working. Open or quit Catervas from this symbol beside the clock.", iconType: "info" });
        change({ toldAboutTray: true });
      }
    });
    window.once("closed", () => (dashboard = null));
    void window.loadURL(`${address}/`);
  }

  /** The dashboard shows only itself. Everything else opens in the person's own browser. */
  function keepInside(window: BrowserWindow): void {
    const contents = window.webContents;
    contents.setWindowOpenHandler(({ url }) => {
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
    const window = new BrowserWindow({ ...LOOK, width: 1100, height: 800, backgroundColor: colour(), webPreferences: { ...SAFE, session: pages } });
    keepInside(window);
    void window.loadURL(address);
  }

  function openOutside(address: string): void {
    const link = outsideLink(address);
    if (!link) return note("a link that is not a web address was not opened");
    if (WINDOWS) for (const port of localPorts(link)) void ports.open(port).then((how) => note(`port ${port} for a link: ${how}`));
    void shell.openExternal(link.href);
  }

  // ---- beside the clock, and the menu ----------------------------------------

  function show(): void {
    const window = dashboard ?? first;
    // The page of the dashboard is gone, but the connection is there.
    if (!window && origin && catervas.ready) return openDashboard(origin, true);
    // A connection that could not come back is tried again when the person asks for the window.
    if (!catervas.ready) void catervas.open();
    if (!window) return void showFirst();
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  function drawTray(): void {
    if (!tray) {
      const image = nativeImage.createFromPath(here(MAC ? "trayTemplate.png" : "tray.png"));
      tray = new Tray(image);
      tray.setToolTip("Catervas");
      tray.on("click", () => (MAC ? undefined : show()));
    }
    const ready = catervas.ready;
    const items: MenuItemConstructorOptions[] = [{ label: "Open Catervas", click: show }, { type: "separator" }];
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
    items.push({ type: "separator" }, { label: "Quit Catervas", click: () => void leave() });
    tray.setContextMenu(Menu.buildFromTemplate(items));
  }

  async function replace(ready: Ready): Promise<void> {
    const { response } = await dialog.showMessageBox({
      type: "question",
      message: `Update Catervas to ${ready.newer}?`,
      detail: `${ready.version ? `Catervas ${ready.version}` : "An older Catervas"} runs now. The app makes a backup, stops it, and starts the newer one with the same workspaces and agents.`,
      buttons: ["Update", "Not now"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) return;
    await catervas.replace().catch((error: Error) => dialog.showErrorBox("Catervas was not updated", error.message));
    if (dashboard && !dashboard.isDestroyed()) dashboard.webContents.reload();
  }

  async function chooseLinux(): Promise<void> {
    const systems = ((await linuxSystems()) ?? []).filter((system) => system.version === 2 && !/^(docker|rancher|podman)-/i.test(system.name));
    const { response } = await dialog.showMessageBox({
      type: "question",
      message: "Where should Catervas run?",
      detail: "Each Linux system has its own workspaces and agents. The app starts again after a change.",
      buttons: [...systems.map((system) => system.name), "Cancel"],
      cancelId: systems.length,
      noLink: true,
    });
    const next = systems[response];
    if (!next || next.name === catervas.system) return;
    change({ linux: next.name });
    app.relaunch({ args: process.argv.slice(1).filter((each) => each !== "--hidden") });
    await quit();
  }

  /**
   * Take Catervas out of Linux or the Mac before the person removes the app, which cannot do that when it is gone. The
   * work is deleted only after a tick and a second question.
   */
  async function removeAll(): Promise<void> {
    const where = catervas.system ?? "this computer";
    const asked = await dialog.showMessageBox({
      type: "question",
      message: `Remove Catervas from ${where}?`,
      detail: "Your agents stop, and the program is deleted there. Your workspaces stay in the folder .catervas, so you can come back to them.",
      checkboxLabel: "Also delete my workspaces, conversations and sign-ins",
      buttons: ["Remove", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (asked.response !== 0) return;
    if (asked.checkboxChecked) {
      const sure = await dialog.showMessageBox({
        type: "warning",
        message: "Delete all your work?",
        detail: "This deletes every workspace with its files, conversations and sign-ins. Nobody can bring them back.",
        buttons: ["Delete everything", "Cancel"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      if (sure.response !== 0) return;
    }
    try {
      await catervas.remove(asked.checkboxChecked);
    } catch (error) {
      dialog.showErrorBox("Catervas was not removed", (error as Error).message);
      return;
    }
    note("removed");
    await dialog.showMessageBox({
      type: "info",
      message: "Now remove the app",
      detail: WINDOWS ? "Windows opens its list of apps. Find Catervas there, and remove it." : "Move Catervas from Applications to the bin.",
      buttons: ["OK"],
      noLink: true,
    });
    if (WINDOWS) await shell.openExternal("ms-settings:appsfeatures");
    await quit();
  }

  /** Quit, after a question when an agent is in the middle of its work. */
  async function leave(): Promise<void> {
    // A Catervas that the person started themselves goes on after the app quits, and so do its agents.
    const busy = catervas.ready?.kind === "ready" ? await catervas.busyAgents() : [];
    if (busy.length > 0) {
      const { response } = await dialog.showMessageBox({
        type: "question",
        message: busy.length === 1 ? `${busy[0]} is still at work.` : `${busy.length} agents are still at work.`,
        detail: "Their work stops when you quit. To let them go on, close the window instead.",
        buttons: ["Keep Catervas open", "Quit"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (response === 0) return;
    }
    await quit();
  }

  let leaving: Promise<void> | null = null;
  function quit(): Promise<void> {
    leaving ??= (async () => {
      quitting = true;
      note("quit");
      if (dashboard && !dashboard.isDestroyed()) change({ window: { ...dashboard.getNormalBounds(), maximized: dashboard.isMaximized() } });
      dashboard?.hide();
      first?.hide();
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
  app.on("second-instance", show);
  app.on("activate", show);
  Menu.setApplicationMenu(menu(() => void leave()));

  const colour = () => (settings.dark ? "#121316" : "#ffffff");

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
  if (!hidden()) showFirst();
  await catervas.open();
}

const SAFE = { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, webSecurity: true, navigateOnDragDrop: false } as const;
const LOOK = {
  minWidth: 420,
  minHeight: 480,
  title: "Catervas",
  autoHideMenuBar: true,
};

/** The files of the first page, and nothing else. */
function serveSetup(of: Session, dark: () => boolean): void {
  const files = new Set(["index.html", "setup.css", "setup.js"]);
  of.protocol.handle("catervas-app", async (request) => {
    const file = new URL(request.url).pathname.slice(1);
    if (!files.has(file)) return new Response(null, { status: 404 });
    const type = file.endsWith(".html") ? "text/html" : file.endsWith(".css") ? "text/css" : "text/javascript";
    const text = fs.readFileSync(here(path.join("setup", file)), "utf8");
    return new Response(dark() ? text.replace('<html lang="en">', '<html lang="en" data-dark>') : text, {
      headers: { "content-type": `${type}; charset=utf-8`, "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'" },
    });
  });
}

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

function menu(leave: () => void): Menu {
  const view: MenuItemConstructorOptions = {
    label: "View",
    submenu: [{ role: "reload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }],
  };
  const edit: MenuItemConstructorOptions = { role: "editMenu" };
  const quit: MenuItemConstructorOptions = { label: "Quit Catervas", accelerator: "CommandOrControl+Q", click: leave };
  return Menu.buildFromTemplate(
    MAC
      ? [{ label: "Catervas", submenu: [{ role: "about" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, quit] }, edit, view, { role: "windowMenu" }]
      : [{ label: "Catervas", submenu: [quit] }, edit, view],
  );
}
