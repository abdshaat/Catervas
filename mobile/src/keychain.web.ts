import type { PairedComputer } from "@catervas/remote";
import { readComputers, type Keychain } from "./computers";

/** For the test in a browser only. The app is not offered as a web page: a browser has no keychain. */
const KEY = "catervas.computers";

export const keychain: Keychain = {
  async read() {
    const texts = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as string[];
    return readComputers(texts);
  },
  async write(computers: PairedComputer[]) {
    sessionStorage.setItem(KEY, JSON.stringify(computers.map((each) => JSON.stringify(each))));
  },
};
