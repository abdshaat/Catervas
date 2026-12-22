import * as WebBrowser from "expo-web-browser";
import { ACCOUNTS_URL, PHONE_RETURN } from "@catervas/remote";

/** Where this phone signs in, and where its browser comes back to. */
export const accounts = ACCOUNTS_URL;
export const returnTo = PHONE_RETURN;

/**
 * Open the sign-in page in the phone's own browser window, which the app cannot look into. Gives the address the
 * browser came back with, or null when the person closed it.
 */
export async function openSignIn(url: string): Promise<string | null> {
  const result = await WebBrowser.openAuthSessionAsync(url, PHONE_RETURN);
  return result.type === "success" ? result.url : null;
}
