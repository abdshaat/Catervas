import * as Crypto from "expo-crypto";

// The keys are made from random numbers. A phone's JavaScript has none of its own, so they come from the phone's system.
const own = globalThis as { crypto?: { getRandomValues?: unknown } };
if (typeof own.crypto?.getRandomValues !== "function") {
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { ...own.crypto, getRandomValues: Crypto.getRandomValues } });
}
