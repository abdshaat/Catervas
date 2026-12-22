import * as SecureStore from "expo-secure-store";
import type { PairedComputer } from "@catervas/remote";
import { readComputers, type Keychain } from "./computers";

/**
 * The phone's keychain. It holds the computers of this phone with their keys, one entry for each, because an entry has
 * a small size limit. The entries stay on this phone: no backup and no other phone gets them.
 */
const LIST = "catervas.computers";
const entry = (id: string) => `catervas.computer.${id}`;
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export const keychain: Keychain = {
  async read() {
    const ids = JSON.parse((await SecureStore.getItemAsync(LIST, options)) ?? "[]") as string[];
    const texts = await Promise.all(ids.map((id) => SecureStore.getItemAsync(entry(id), options)));
    return readComputers(texts);
  },
  async write(computers: PairedComputer[]) {
    const before = JSON.parse((await SecureStore.getItemAsync(LIST, options)) ?? "[]") as string[];
    for (const computer of computers) await SecureStore.setItemAsync(entry(computer.id), JSON.stringify(computer), options);
    await SecureStore.setItemAsync(LIST, JSON.stringify(computers.map((each) => each.id)), options);
    for (const id of before) if (!computers.some((each) => each.id === id)) await SecureStore.deleteItemAsync(entry(id), options);
  },
};
