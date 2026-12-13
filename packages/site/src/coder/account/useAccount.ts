import { useCallback, useEffect, useRef, useState } from "react";
import { chassis } from "virtual:opendiag-data";
import type { Vehicle } from "../garage/garage.ts";
import { COLUMNS, fromRows, toRow } from "./cars.ts";
import { supabase } from "./client.ts";
import { registerCar, type CarTable, type Registered } from "./register.ts";
import { SESSION_KEY } from "./config.ts";
import { READ_KEY } from "../connect/record.ts";

/** The row rules mean every one of these sees only the signed-in account's cars. */
const table: CarTable = {
  async find(vin) {
    const { data, error } = await supabase.from("vehicles").select(COLUMNS).eq("vin", vin);
    return { error, car: fromRows(data ?? [], chassis.map((c) => c.code))[0] };
  },
  insert: async (v) => ({ error: (await supabase.from("vehicles").insert(toRow(v))).error }),
};

const IDS_KEY = "opendiag.coder.account-cars";
const readIds = (): string[] => {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(IDS_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const stored = () => {
  try {
    return window.localStorage.getItem(SESSION_KEY) !== null;
  } catch {
    return false;
  }
};
const writeIds = (ids: string[]) => {
  try {
    window.localStorage.setItem(IDS_KEY, JSON.stringify(ids));
  } catch {
    // Storage is off: nothing from the account outlives the tab anyway.
  }
};

/** `sync` is handed the ids that came from the account before, and the cars it holds now. */
export function useAccount(sync: (was: readonly string[], cars: readonly Vehicle[]) => void) {
  const [email, setEmail] = useState<string>();
  const [since, setSince] = useState<string>();
  const [ids, setIds] = useState(readIds);
  const syncRef = useRef(sync);
  syncRef.current = sync;

  const apply = useCallback((cars: readonly Vehicle[]) => {
    const was = readIds();
    const now = cars.map((c) => c.id);
    writeIds(now);
    setIds(now);
    syncRef.current(was, cars);
  }, []);

  /** Moves on every sign-in and sign-out, so a slow answer meant for an earlier one is dropped. */
  const turn = useRef(0);
  const load = useCallback(async () => {
    const asked = turn.current;
    const { data, error } = await supabase.from("vehicles").select(COLUMNS).order("created_at");
    // A failed read changes nothing: an outage must not empty the garage.
    if (!error && asked === turn.current) apply(fromRows(data, chassis.map((c) => c.code)));
  }, [apply]);

  useEffect(() => {
    let who: string | undefined;
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user.id !== who) turn.current++;
      who = session?.user.id;
      // Whoever signs in next must read the car themselves.
      if (event === "SIGNED_OUT") {
        try {
          window.localStorage.removeItem(READ_KEY);
        } catch {
          // Storage is off: nothing was kept.
        }
      }
      setEmail(session?.user.email);
      setSince(session?.user.created_at);
      // Outside the callback: the library holds a lock while it runs.
      setTimeout(() => {
        if (session) void load();
        // Offline, the library can report nobody while the session is still saved: that is not a sign-out.
        else if ((event === "SIGNED_OUT" || !stored()) && readIds().length) apply([]);
      }, 0);
    });
    return () => data.subscription.unsubscribe();
  }, [apply, load]);

  const register = async (v: Vehicle): Promise<Registered> => {
    const done = await registerCar(table, v);
    if (!("error" in done)) await load();
    return done;
  };
  const unregister = async (id: string): Promise<boolean> => {
    const { error } = await supabase.from("vehicles").delete().eq("id", id);
    if (error) return false;
    // Forgotten as an account car, but the reader decides whether it leaves this browser.
    const left = readIds().filter((x) => x !== id);
    writeIds(left);
    setIds(left);
    return true;
  };
  return { email, since, ids, register, unregister };
}
export type Account = ReturnType<typeof useAccount>;
