import { contextBridge, ipcRenderer } from "electron";

/**
 * All that the app's own two pages can do: hear what to show, and say which button was pressed. The dashboard has none
 * of it.
 */
contextBridge.exposeInMainWorld("catervas", {
  mac: process.platform === "darwin",
  onShow: (listener: (shown: unknown) => void) => {
    ipcRenderer.on("setup:show", (_event, shown) => listener(shown));
    ipcRenderer.send("setup:open");
  },
  onFrame: (listener: (frame: unknown) => void) => void ipcRenderer.on("setup:frame", (_event, frame) => listener(frame)),
  press: (button: string) => ipcRenderer.send("setup:press", String(button)),
  onAsk: (listener: (question: unknown) => void) => {
    ipcRenderer.on("ask:show", (_event, question) => listener(question));
    ipcRenderer.send("ask:open");
  },
  answer: (index: number, ticked: boolean) => ipcRenderer.send("ask:answer", Number(index), ticked === true),
  height: (pixels: number) => ipcRenderer.send("ask:height", Number(pixels)),
});
