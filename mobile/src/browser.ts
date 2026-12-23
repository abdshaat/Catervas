import Constants, { ExecutionEnvironment } from "expo-constants";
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

/**
 * Whether this app can sign in to an account. Inside Expo Go the browser cannot come back to the app, because only an
 * installed app owns its address. A code from the computer works there.
 */
export const signInOffered = Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;
