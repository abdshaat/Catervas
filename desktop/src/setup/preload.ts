import { contextBridge, ipcRenderer } from "electron";

/** All that the first page can do: hear what to show, and say which button was pressed. The dashboard has none of it. */
contextBridge.exposeInMainWorld("catervas", {
  onShow: (listener: (shown: unknown) => void) => {
    ipcRenderer.on("setup:show", (_event, shown) => listener(shown));
    ipcRenderer.send("setup:open");
  },
  press: (button: string) => ipcRenderer.send("setup:press", String(button)),
});
