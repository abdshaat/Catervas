/**
 * For the test in a browser only. The page names the stand-in account service in its address (`?accounts=`), and the
 * sign-in opens in a second window, which comes back to this same site.
 */
const asked = new URLSearchParams(window.location.search).get("accounts");
if (asked) sessionStorage.setItem("catervas.accounts", asked);
export const accounts = sessionStorage.getItem("catervas.accounts") ?? "https://accounts.catervas.com";
export const returnTo = `${window.location.origin}/signed-in`;
/** `?code-only=1` shows the app as it is inside Expo Go, where only a code from the computer works. */
export const signInOffered = !new URLSearchParams(window.location.search).has("code-only");

export async function openSignIn(url: string): Promise<string | null> {
  const other = window.open(url, "_blank");
  if (!other) return null;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (other.closed) return null;
    try {
      const { href } = other.location;
      if (href.startsWith(returnTo)) {
        other.close();
        return href;
      }
    } catch {
      // The other window still shows another site, whose address this one may not read.
    }
  }
}
