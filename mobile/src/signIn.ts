import { useState } from "react";
import { RemoteError } from "@catervas/remote";
import { phone, thisPhone } from "./app";

/** The sign-in as a button uses it: whether it goes on, and what went wrong. */
export function useSignIn(): { signIn: () => void; busy: boolean; problem: string | null } {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const signIn = () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    phone
      .signIn(thisPhone())
      .catch((error: unknown) => setProblem(error instanceof RemoteError ? error.message : "The sign-in did not work. Try again."))
      .finally(() => setBusy(false));
  };
  return { signIn, busy, problem };
}
