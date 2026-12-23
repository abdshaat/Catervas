import { BrowserWindow, ipcMain, type Session } from "electron";
import { canvas, here, SAFE } from "./pages.js";
import type { Question } from "./setup/ask.js";

export interface Answer {
  /** The number of the choice or button. */
  index: number;
  ticked: boolean;
}

const WIDTH = 440;

/**
 * The app's questions, in a small window with the look of the dashboard, in place of the message boxes of the system.
 * One question at a time: a second one waits for the first.
 */
export class Asker {
  private turn: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly session: Session,
    private readonly dark: () => boolean,
    /** The window that the question belongs to, when it is on the screen. */
    private readonly parent: () => BrowserWindow | null,
    /** Told when a question comes, and gives what to do when it is gone, such as to take a veil off the window. */
    private readonly veil: () => () => void,
  ) {}

  ask(question: Question): Promise<Answer> {
    const answer = this.turn.then(() => this.show(question));
    this.turn = answer.catch(() => undefined);
    return answer;
  }

  /** Something the person only needs to read. */
  async tell(title: string, text: string): Promise<void> {
    await this.ask({ title, text, buttons: [{ label: "OK", kind: "main" }], cancel: 0 });
  }

  private show(question: Question): Promise<Answer> {
    const parent = this.parent();
    const window = new BrowserWindow({
      width: WIDTH,
      height: 200,
      useContentSize: true,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      center: true,
      title: "Catervas",
      backgroundColor: canvas(this.dark()),
      ...(parent && { parent, modal: true }),
      webPreferences: { ...SAFE, session: this.session, preload: here("preload.cjs") },
    });
    window.removeMenu();
    const unveil = parent ? this.veil() : () => undefined;
    const contents = window.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event) => event.preventDefault());
    return new Promise((resolve) => {
      const mine = (event: { sender: unknown }) => event.sender === contents;
      const open = (event: Electron.IpcMainEvent) => mine(event) && contents.send("ask:show", { ...question, dark: this.dark() });
      const height = (event: Electron.IpcMainEvent, pixels: unknown) => {
        if (!mine(event) || !Number.isFinite(pixels)) return;
        window.setContentSize(WIDTH, Math.min(720, Math.max(120, Number(pixels))));
        if (parent && !parent.isDestroyed()) {
          const [at, own] = [parent.getBounds(), window.getBounds()];
          window.setPosition(Math.round(at.x + (at.width - own.width) / 2), Math.round(at.y + (at.height - own.height) / 2.4));
        } else window.center();
        window.show();
        window.focus();
      };
      const answer = (event: Electron.IpcMainEvent, index: unknown, ticked: unknown) => {
        if (!mine(event)) return;
        done({ index: Number.isInteger(index) ? Number(index) : question.cancel, ticked: ticked === true });
      };
      const done = (value: Answer) => {
        ipcMain.off("ask:open", open);
        ipcMain.off("ask:height", height);
        ipcMain.off("ask:answer", answer);
        unveil();
        resolve(value);
        if (!window.isDestroyed()) window.destroy();
      };
      ipcMain.on("ask:open", open);
      ipcMain.on("ask:height", height);
      ipcMain.on("ask:answer", answer);
      window.once("closed", () => done({ index: question.cancel, ticked: false }));
      void window.loadURL("catervas-app://setup/ask.html");
    });
  }
}
