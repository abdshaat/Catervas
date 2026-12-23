import "./polyfill";
import * as Device from "expo-device";
import { Platform } from "react-native";
import type { Connect, PairAsk } from "@catervas/remote";
import { accounts, openSignIn, returnTo } from "./browser";
import { choices } from "./choices";
import { keychain } from "./keychain";
import { Phone } from "./phone";

const connect: Connect = (address) => new WebSocket(address) as never;

/** The one phone of the app. */
export const phone = new Phone(keychain, connect, { accounts, returnTo, open: openSignIn, ask: (address, init) => fetch(address, init) }, choices);

/** What the computer lists this phone as. */
export function thisPhone(): { name: string; platform: PairAsk["platform"] } {
  const platform = Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web";
  const name = (Device.deviceName ?? Device.modelName ?? "").trim() || (platform === "ios" ? "iPhone" : platform === "android" ? "Android phone" : "Test browser");
  return { name: name.slice(0, 60), platform };
}
