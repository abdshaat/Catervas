import { readAccount, readComputers, type Held, type Keychain } from "./computers";

/** For the test in a browser only. The app is not offered as a web page: a browser has no keychain. */
const KEY = "catervas.held";

export const keychain: Keychain = {
  async read() {
    const held = JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as { account?: string; computers?: string[] };
    return { account: readAccount(held.account ?? null), computers: readComputers(held.computers ?? []) };
  },
  async write({ account, computers }: Held) {
    sessionStorage.setItem(KEY, JSON.stringify({ account: JSON.stringify(account), computers: computers.map((each) => JSON.stringify(each)) }));
  },
};
