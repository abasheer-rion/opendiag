// Is anyone signed in? Answered from the saved session, so public pages never load the sign-in library.
import { useSyncExternalStore } from "react";
import { SESSION_KEY } from "../coder/account/config.ts";

/** null when signed out. Otherwise the email, or "" if the session does not name one. */
export function sessionEmail(raw: string | null | undefined): string | null {
  try {
    const s = JSON.parse(raw ?? "null") as { access_token?: unknown; user?: { email?: unknown } } | null;
    if (typeof s?.access_token !== "string") return null;
    return typeof s.user?.email === "string" ? s.user.email : "";
  } catch {
    return null;
  }
}

const read = (): string | null => {
  try {
    return sessionEmail(window.localStorage.getItem(SESSION_KEY));
  } catch {
    return null;
  }
};

/** Another tab signing in or out, and coming back to a page the browser kept. */
const subscribe = (fn: () => void) => {
  window.addEventListener("storage", fn);
  window.addEventListener("pageshow", fn);
  return () => {
    window.removeEventListener("storage", fn);
    window.removeEventListener("pageshow", fn);
  };
};

/** Read on the first render, so a signed-in reader never sees "Sign in" first. */
export const useSignedIn = (): string | null => useSyncExternalStore(subscribe, read, () => null);
