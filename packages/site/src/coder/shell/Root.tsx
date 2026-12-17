import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { chassis } from "virtual:opendiag-data";
import { supabase } from "../account/client.ts";
import { carLink, releaseOnSignOut } from "../car/index.ts";
import { Coder } from "./Coder.tsx";
import { DemoCoder } from "../demo/DemoCoder.tsx";
import { readGarage, writeGarage, type Vehicle } from "../garage/garage.ts";
import { startPrefs } from "../settings/prefs.ts";
import "../settings/settings.css";

/** Kept for this tab only, so the demo never turns up among the owner's cars. */
const KEY = "opendiag.coder.demo";
const stored = (): Vehicle | undefined => {
  try {
    return readGarage(sessionStorage.getItem(KEY), chassis.map((c) => c.code)).cars[0];
  } catch {
    return undefined;
  }
};

/** Addresses that are only ever the owner's own pages. */
const REAL = /^#(account|connect|add-car|settings|documents)(\/|$)/;

/** Everyone tries the demo in the same car, so there is nothing to pick. */
const DEMO_CAR: Vehicle = { id: "demo-m3", code: "F80", model: "M3", year: 2018, fuel: "petrol", tune: "stock" };

function DemoStart({ onStart }: { onStart: (v: Vehicle) => void }) {
  // Before paint, so there is no blank frame on the way in.
  useLayoutEffect(() => onStart(DEMO_CAR), [onStart]);
  return null;
}

export function Root() {
  const [demo, setDemo] = useState(stored);
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(startPrefs, []);
  useEffect(() => releaseOnSignOut(carLink, supabase.auth), []);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const keep = useCallback((v: Vehicle | undefined) => {
    try {
      if (v) sessionStorage.setItem(KEY, writeGarage({ cars: [v], current: v.id }));
      else sessionStorage.removeItem(KEY);
    } catch {
      // Storage is off: the demo lasts until the page is reloaded.
    }
    setDemo(v);
    // Replaced, so Back leaves the demo address instead of starting the demo again.
    window.location.replace("#overview");
    setHash("#overview");
  }, []);

  // An email link, or adding or connecting a car, always opens the real app, even in a tab that was showing the demo.
  if (window.location.search.includes("token_hash=") || REAL.test(hash)) return <Coder />;
  if (hash === "#demo") return <DemoStart onStart={keep} />;
  return demo ? <DemoCoder vehicle={demo} onExit={() => keep(undefined)} /> : <Coder />;
}
