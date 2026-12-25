import { useEffect, useState } from "react";
import { RemoteError, type ComputerLink } from "@catervas/remote";

type Receipt = { found: boolean; status: number | null; thread: string | null };
type Pending = { id: string; prompt: boolean };

// Only the random receipt id survives a reload in this tab. The text never goes to web storage.
export function useReceipts(device: string, link: ComputerLink | null, online: boolean, report: (s: string) => void, accepted: () => void) {
  const key = "catervas-receipt/" + device;
  const [pending, wait] = useState<Pending | null>(() => {
    const id = sessionStorage.getItem(key);
    return id && /^[a-f0-9-]{36}$/.test(id) ? { id, prompt: false } : null;
  });
  const [attempt, again] = useState(0);
  const [unknown, review] = useState(false);
  function clear() {
    sessionStorage.removeItem(key);
    wait(null);
    review(false);
  }
  useEffect(() => {
    if (!pending || !online || !link) return;
    let done = false;
    review(false);
    void link
      .call<Receipt>("GET", "/api/dashboard/receipts/" + pending.id)
      .then((r) => {
        if (done) return;
        if (!r.found || !r.status || r.status >= 500) {
          review(true);
          report("Delivery is uncertain. Check the thread before you send another message. Catervas will not send this action again.");
          return;
        }
        clear();
        if (r.status >= 300) report("The main computer refused the action. Check the thread and try again.");
        else if (pending.prompt) {
          accepted();
          report("");
        } else
          report(
            r.thread ? "The thread was created. Check the thread before you send your message." : "The main computer confirmed the last action.",
          );
      })
      .catch(() => {
        if (!done) {
          review(true);
          report("Catervas cannot check delivery yet. Check your connection and try again.");
        }
      });
    return () => {
      done = true;
    };
  }, [pending, online, link, attempt]);
  async function post(path: string, body?: unknown) {
    if (!link || pending || !online) throw new RemoteError(409, "Check delivery before you continue.");
    const id = crypto.randomUUID();
    sessionStorage.setItem(key, id);
    try {
      const result = await link.call("POST", path, body, id);
      sessionStorage.removeItem(key);
      return result;
    } catch (e) {
      if (e instanceof RemoteError && e.status >= 400 && e.status < 500) sessionStorage.removeItem(key);
      else wait({ id, prompt: path.endsWith("/prompt") || path.endsWith("/steer") });
      throw e;
    }
  }
  return { post, pending: !!pending, unknown, check: () => again((n) => n + 1), clear };
}
