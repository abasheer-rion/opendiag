import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Status, Shell, Toaster, toast } from "@opendiag/ui";
import type { NavGroup, NavNode } from "@opendiag/ui";
import { getBridge } from "./bridge.ts";
import type { ProApi, Status as ProStatus, Vehicle } from "./bridge.ts";
import { Backups, Car, Coding, Faults } from "./screens.tsx";
import { StoppedPutBack } from "./bits.tsx";

const NAV: NavGroup[] = [
  {
    id: "main",
    items: [
      { id: "car", label: "Car", icon: "car", href: "#/car" },
      { id: "faults", label: "Faults", icon: "alert", href: "#/faults" },
      { id: "coding", label: "Coding", icon: "sliders", href: "#/coding" },
      { id: "backups", label: "Backups", icon: "backup", href: "#/backups" },
    ],
  },
];

function useHash(): string[] {
  const [h, setH] = useState(() => location.hash.replace(/^#\/?/, "") || "car");
  useEffect(() => {
    const on = () => setH(location.hash.replace(/^#\/?/, "") || "car");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return h.split("/");
}

export function App() {
  const api: ProApi = useMemo(() => getBridge(), []);
  const [route, arg] = useHash();
  const [status, setStatus] = useState<ProStatus>();
  const [vehicle, setVehicle] = useState<Vehicle>();
  const [error, setError] = useState<string>();

  const refresh = useCallback(async () => {
    try {
      // Status first and on its own: it is quick, and screens act on it (a closed stopped put-back must vanish at once).
      setStatus(await api.status());
      setVehicle(await api.vehicle());
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the car.");
    }
  }, [api]);
  useEffect(() => void refresh(), [refresh]);
  // Another Pro window can take or give back the car at any time, so the lock line is checked on its own.
  useEffect(() => {
    const t = setInterval(() => void api.status().then(setStatus, () => undefined), 4000);
    return () => clearInterval(t);
  }, [api]);
  const lockedOut = status?.carLock && (status.carLock.state === "other" || status.carLock.state === "waiting") ? status.carLock.message : "";

  const go = (n: NavNode) => {
    location.hash = n.href ?? "#/car";
  };
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : "Something went wrong.");

  return (
    <>
      <Shell
        brand={{ name: "OpenDiag Pro", href: "#/car" }}
        nav={NAV}
        activeId={route === "faults" ? "faults" : route ?? "car"}
        onNavigate={go}
        topRight={
          <>
            <Status value={error ? "No answer" : status ? (status.stage === "car" ? "Real car" : "Simulator") : "Connecting"} tone={error ? "alert" : status ? (status.stage === "car" ? "ok" : "info") : "neutral"} />
            {status?.realCarMode ? <Badge tone="alert" icon="alert">Real car mode on</Badge> : <Badge tone="warn" icon="flask">{status?.stage === "car" ? "Read only" : "Practice only"}</Badge>}
          </>
        }
        sidebarFooter={<p className="pro-muted">{status?.realCarMode ? "Real car mode is on. Changes go to the car, each one with a saved copy first." : "Writes work on the simulated car. A real car is read only until you switch Real car mode on."}</p>}
      >
        {error && <p className="pro-note warn">{error}</p>}
        {lockedOut && <p className="pro-note warn" role="status">{lockedOut}</p>}
        {/* On every page: a stopped put-back blocks every write, so it must never be hidden on the page the owner happens to be on. */}
        <StoppedPutBack api={api} status={status} onChanged={refresh} onError={fail} />
        {route === "faults" ? (
          <Faults api={api} vehicle={vehicle} focus={arg ? Number(arg) : undefined} onChanged={refresh} onError={fail} />
        ) : route === "coding" ? (
          <Coding api={api} status={status} onChanged={refresh} onError={fail} />
        ) : route === "backups" ? (
          <Backups api={api} onError={fail} />
        ) : (
          <Car api={api} status={status} vehicle={vehicle} onChanged={refresh} onError={fail} />
        )}
      </Shell>
      <Toaster />
    </>
  );
}
