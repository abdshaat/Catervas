/**
 * The way back from a service's sign-in page. It leads to Catervas's own address on the computer, which a phone cannot
 * open. So the phone reads from the address what the service sent, and gives it to the computer.
 */
export interface SignBack {
  state: string;
  code: string;
  iss?: string;
}

/** What an address holds: the service's yes, its no, or null for any other page. */
export function readBack(address: string): SignBack | "refused" | null {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/api/oauth/callback") return null;
  const [state, code, iss] = ["state", "code", "iss"].map((name) => url.searchParams.get(name));
  if (url.searchParams.get("error") !== null || !state || !code) return "refused";
  return { state, code, ...(iss && { iss }) };
}

/** A sign-in page opens only at a secure web address. */
export const isSecurePage = (address: string): boolean => /^https:\/\/[^\s/]/i.test(address);
