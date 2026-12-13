import { createClient } from "@supabase/supabase-js";
import { SESSION_KEY, SUPABASE_KEY, SUPABASE_URL } from "./config.ts";

// Email links carry a one-time code that is only spent when the reader presses Continue,
// so the library is told not to act on the address by itself.
export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { storageKey: SESSION_KEY, detectSessionInUrl: false, flowType: "pkce" } });

/** For email links: the session stays in memory, so nothing changes in this browser until it is accepted. */
export const linkClient = () => createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { storageKey: `${SESSION_KEY}.link`, persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
