// Both values are public: they ship in the page. What protects data is the database's row rules
// (supabase/migrations), never secrecy. A fork sets its own two variables at build time.
const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
export const SUPABASE_URL = env.VITE_SUPABASE_URL ?? "https://rnrcofhoofhwiiqjqver.supabase.co";
/** Where the browser keeps the session. Named here so "is anyone signed in" can be answered offline. */
export const SESSION_KEY = "opendiag.coder.session";
export const SUPABASE_KEY = env.VITE_SUPABASE_KEY ?? "sb_publishable_p2yUvdVMXRhXJPApSeMj8A_-P1Mh2OQ";
