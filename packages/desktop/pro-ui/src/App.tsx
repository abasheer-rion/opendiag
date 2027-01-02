import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, PageHeader, Panel, Status, Shell, Toaster, toast } from "@opendiag/ui";
import type { NavGroup, NavNode } from "@opendiag/ui";
import { getBridge } from "./bridge.ts";
import type { ProApi, Status as ProStatus, Vehicle } from "./bridge.ts";
import { Backups, Car, Coding, Faults } from "./screens.tsx";
import { Srs } from "./Srs.tsx";
import { History } from "./History.tsx";
import { Logging } from "./Logging.tsx";
import { BackupFile } from "./BackupFile.tsx";
import { AssistedJob } from "./AssistedJob.tsx";
import { SafeModeStrip, StoppedPutBack } from "./bits.tsx";
import { UpdateCheck } from "./expert/update-check.tsx";
import { safeModeStrip } from "./safe-mode.ts";
import { ExpertApp } from "./expert/ExpertApp.tsx";
import { useExpertState, useRules, useScan } from "./expert/hooks.ts";
import { ModeSwitch, switchOff } from "./expert/mode-switch.tsx";
import { readMode, writeMode } from "./expert/mode.ts";
import type { Mode } from "./expert/mode.ts";

const NAV: NavGroup[] = [
  {
    id: "main",
    items: [
      { id: "car", label: "Car", icon: "car", href: "#/car" },
      { id: "faults", label: "Faults", icon: "alert", href: "#/faults" },
      { id: "srs", label: "Airbag (SRS)", icon: "shield", href: "#/srs" },
      { id: "assist", label: "Assisted job", icon: "play", href: "#/assist" },
      { id: "coding", label: "Coding", icon: "sliders", href: "#/coding" },
      { id: "backups", label: "Backups", icon: "backup", href: "#/backups" },
      { id: "history", label: "History", icon: "clock", href: "#/history" },
      { id: "logging", label: "Logging", icon: "graph", href: "#/logging" },
      { id: "backupfile", label: "Backup file", icon: "download", href: "#/backupfile" },
      { id: "settings", label: "Settings", icon: "gear", href: "#/settings" },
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
  const [status, setStatusRaw] = useState<ProStatus>();
  // When the reply came in, so the armed countdown counts from then and not from when the page drew it.
  const [statusAt, setStatusAt] = useState(0);
  const setStatus = useCallback((s: ProStatus) => {
    setStatusRaw(s);
    setStatusAt(Date.now());
  }, []);
  const [vehicle, setVehicle] = useState<Vehicle>();
  const [vehicleAt, setVehicleAt] = useState(0);
  // Simple or Expert. Only what is shown changes: every refusal and every gate lives in the main process.
  const [mode, setModeRaw] = useState<Mode>(() => readMode(typeof localStorage === "undefined" ? undefined : localStorage));
  const setMode = useCallback((m: Mode) => {
    setModeRaw(m);
    writeMode(typeof localStorage === "undefined" ? undefined : localStorage, m);
  }, []);
  // A new connection starts the scan table over: a table from another car must never stay on screen.
  const [connects, setConnects] = useState(0);
  const carKey = `${status?.adapter.id ?? ""}|${status?.vin ?? ""}|${connects}`;
  const scan = useScan(api, carKey);
  const rules = useRules(api, carKey);
  const ex = useExpertState(vehicle, scan.rows, rules.hidden, typeof localStorage === "undefined" ? undefined : localStorage);
  const [error, setError] = useState<string>();

  const refresh = useCallback(async () => {
    try {
      // Status first and on its own: it is quick, and screens act on it (a closed stopped put-back must vanish at once).
      setStatus(await api.status());
      setVehicle(await api.vehicle());
      setVehicleAt(Date.now());
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the car.");
    }
  }, [api]);
  useEffect(() => void refresh(), [refresh]);
  // Another Pro window can take or give back the car at any time, so the lock line is checked on its own.
  // Faster while armed or stopped, so the strip never shows "armed" after the app has turned writing off.
  const pollMs = safeModeStrip(status?.safeMode).pollMs;
  useEffect(() => {
    const t = setInterval(() => void api.status().then(setStatus, () => undefined), Math.min(4000, pollMs));
    return () => clearInterval(t);
  }, [api, pollMs, setStatus]);
  const lockedOut = status?.carLock && (status.carLock.state === "other" || status.carLock.state === "waiting") ? status.carLock.message : "";

  const go = (n: NavNode) => {
    location.hash = n.href ?? "#/car";
  };
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : "Something went wrong.");

  // An assisted job holds the car: only the Simple screens carry its Stop button, so Expert is not shown until it ends.
  const shownMode: Mode = status?.assistHeld ? "simple" : mode;
  const stopped = <StoppedPutBack api={api} status={status} onChanged={refresh} onError={fail} />;
  if (shownMode === "expert") {
    return (
      <>
        <ExpertApp
          api={api}
          {...(status ? { status } : {})}
          {...(vehicle ? { vehicle } : {})}
          {...(error ? { error } : {})}
          statusAt={statusAt}
          vehicleAt={vehicleAt}
          tree={ex.tree}
          scan={scan}
          rules={rules}
          onConnected={() => {
            setConnects((n) => n + 1);
            void refresh();
          }}
          state={ex.state}
          dispatch={ex.dispatch}
          onChanged={refresh}
          onSimple={(route) => {
            // The palette's route goes through the same door as the switch: not while a job runs.
            if (switchOff(status)) return toast(switchOff(status));
            setMode("simple");
            location.hash = `#/${route ?? "car"}`;
          }}
          notices={
            <>
              {error && <p className="pro-note warn">{error}</p>}
              {lockedOut && <p className="pro-note warn" role="status">{lockedOut}</p>}
              {stopped}
            </>
          }
        />
        <Toaster />
      </>
    );
  }

  return (
    <>
      <Shell
        brand={{ name: "OpenDiag Pro", href: "#/car" }}
        nav={NAV}
        activeId={route === "faults" ? "faults" : route ?? "car"}
        onNavigate={go}
        topRight={
          <>
            <ModeSwitch mode={shownMode} onChange={setMode} off={switchOff(status)} />
            <Status value={error ? "No answer" : status ? (status.stage === "car" ? "Real car" : "Simulator") : "Connecting"} tone={error ? "alert" : status ? (status.stage === "car" ? "ok" : "info") : "neutral"} />
            {status?.realCarMode ? <Badge tone="alert" icon="alert">Real car mode on</Badge> : <Badge tone="warn" icon="flask">{status?.stage === "car" ? "Read only" : "Practice only"}</Badge>}
          </>
        }
        sidebarFooter={<p className="pro-muted">{status?.realCarMode ? "Real car mode is on. Changes go to the car, each one with a saved copy first." : "Writes work on the simulated car. A real car is read only until you switch Real car mode on."}</p>}
      >
        <SafeModeStrip api={api} {...(status ? { safeMode: status.safeMode } : {})} receivedAt={statusAt} onChanged={refresh} onError={fail} />
        {error && <p className="pro-note warn">{error}</p>}
        {lockedOut && <p className="pro-note warn" role="status">{lockedOut}</p>}
        {/* On every page: a stopped put-back blocks every write, so it must never be hidden on the page the owner happens to be on. */}
        {stopped}
        {route === "faults" ? (
          <Faults api={api} vehicle={vehicle} focus={arg ? Number(arg) : undefined} onChanged={refresh} onError={fail} />
        ) : route === "srs" ? (
          <Srs api={api} onError={fail} />
        ) : route === "assist" ? (
          <AssistedJob onChanged={refresh} onError={fail} />
        ) : route === "coding" ? (
          <Coding api={api} status={status} onChanged={refresh} onError={fail} />
        ) : route === "backups" ? (
          <Backups api={api} onError={fail} />
        ) : route === "history" ? (
          <History api={api} onError={fail} />
        ) : route === "logging" ? (
          <Logging api={api} onError={fail} />
        ) : route === "backupfile" ? (
          <BackupFile api={api} onError={fail} />
        ) : route === "settings" ? (
          <>
            <PageHeader title="Settings" description="About this app and updates." icon="gear" />
            <Panel title="Updates" icon="refresh">
              <UpdateCheck api={api} onError={fail} />
            </Panel>
          </>
        ) : (
          <Car api={api} status={status} vehicle={vehicle} onChanged={refresh} onError={fail} />
        )}
      </Shell>
      <Toaster />
    </>
  );
}
