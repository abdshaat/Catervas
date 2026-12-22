import * as SecureStore from "expo-secure-store";
import { readAccount, readComputers, type Held, type Keychain } from "./computers";

/**
 * The phone's keychain. It holds the account of this phone and its computers with their keys, one entry for each,
 * because an entry has a small size limit. The entries stay on this phone: no backup and no other phone gets them.
 */
const LIST = "catervas.computers";
const ACCOUNT = "catervas.account";
const entry = (id: string) => `catervas.computer.${id}`;
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const read = (name: string) => SecureStore.getItemAsync(name, options);
const list = async () => JSON.parse((await read(LIST)) ?? "[]") as string[];

export const keychain: Keychain = {
  async read() {
    const texts = await Promise.all((await list()).map((id) => read(entry(id))));
    return { account: readAccount(await read(ACCOUNT)), computers: readComputers(texts) };
  },
  async write({ account, computers }: Held) {
    const before = await list();
    if (account) await SecureStore.setItemAsync(ACCOUNT, JSON.stringify(account), options);
    else await SecureStore.deleteItemAsync(ACCOUNT, options);
    for (const computer of computers) await SecureStore.setItemAsync(entry(computer.id), JSON.stringify(computer), options);
    await SecureStore.setItemAsync(LIST, JSON.stringify(computers.map((each) => each.id)), options);
    for (const id of before) if (!computers.some((each) => each.id === id)) await SecureStore.deleteItemAsync(entry(id), options);
  },
};
