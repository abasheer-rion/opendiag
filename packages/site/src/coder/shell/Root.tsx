import { useEffect, useState } from "react";
import { chassis } from "virtual:opendiag-data";
import { AddCar } from "../garage/AddCar.tsx";
import { supabase } from "../account/client.ts";
import { carLink, releaseOnSignOut } from "../car/index.ts";
import { Coder } from "./Coder.tsx";
import { DemoCoder } from "../demo/DemoCoder.tsx";
import { readGarage, writeGarage, type Vehicle } from "../garage/garage.ts";
import { startPrefs } from "../settings/prefs.ts";
import { pageTitle } from "./route.ts";
import { useTitle } from "./useRoute.ts";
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

function DemoPick({ onDone }: { onDone: (v: Vehicle) => void }) {
  useTitle(pageTitle({ page: "demo" }));
  return (
    <main className="coder-demo-pick">
      <AddCar demo onDone={onDone} onCancel={() => { window.location.hash = "overview"; }} />
    </main>
  );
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

  const keep = (v: Vehicle | undefined) => {
    try {
      if (v) sessionStorage.setItem(KEY, writeGarage({ cars: [v], current: v.id }));
      else sessionStorage.removeItem(KEY);
    } catch {
      // Storage is off: the demo lasts until the page is reloaded.
    }
    setDemo(v);
    window.location.hash = "overview";
  };

  // An email link, or adding or connecting a car, always opens the real app, even in a tab that was showing the demo.
  if (window.location.search.includes("token_hash=") || REAL.test(hash)) return <Coder />;
  if (hash === "#demo") return <DemoPick onDone={keep} />;
  return demo ? <DemoCoder vehicle={demo} onExit={() => keep(undefined)} /> : <Coder />;
}
