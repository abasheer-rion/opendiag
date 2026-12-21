// Screens, the sidebar tree and the small status words. Pure: no React, so tests can run it.
import type { NavGroup, NavNode } from "@opendiag/ui";
import type { Caps } from "./data/source.ts";
import type { Backup } from "./data/core.ts";
import type { FaultRow, ModuleRow } from "./data/session.ts";

export type Screen =
  | { name: "connect" }
  | { name: "doctor"; host?: string | undefined }
  | { name: "home" }
  | { name: "vehicle" }
  | { name: "modules" }
  | { name: "faults" }
  | { name: "module"; mod: ModuleRow; from?: "faults" | undefined }
  | { name: "fault"; mod: ModuleRow; fault: FaultRow }
  | { name: "readiness" }
  | { name: "settings"; mod: ModuleRow }
  | { name: "live" }
  | { name: "report" }
  | { name: "backups" }
  | { name: "compare"; a: Backup; b: Backup }
  | { name: "prefs" };

/** "DSC (0x29, low confidence) [safety-critical]" becomes "DSC": the short name for tight places. */
export const shortName = (name: string): string => name.replace(/\s*\[[^\]]*\]/g, "").replace(/\s*\(0x[^)]*\)/gi, "").trim() || name;

export const hex = (address: number): string => address.toString(16).toUpperCase().padStart(2, "0");

/** Modules worth listing on the Faults screen: ones with faults, and ones that would not say. */
export function withFaults<M extends { faultCount: number; faultsUnreadable?: boolean }>(mods: readonly M[]): M[] {
  return mods.filter((m) => m.faultCount > 0 || m.faultsUnreadable === true);
}

export interface NavInput {
  /** Running inside the Mac app (it has the adapter bridge). */
  desktop: boolean;
  /** A connection is open. */
  caps: Caps | undefined;
  mods: readonly ModuleRow[] | undefined;
  /** The adapter is a real ENET link, not a simulator. */
  enet: boolean;
}

/** The sidebar. Areas the connection cannot do are left out, not greyed. */
export function buildNav(i: NavInput): NavGroup[] {
  const groups: NavGroup[] = [];
  if (i.caps) {
    const total = i.mods?.reduce((n, m) => n + m.faultCount, 0);
    const bad = i.mods ? withFaults(i.mods) : [];
    const items: NavNode[] = [
      { id: "car", label: "Car", icon: "car" },
      {
        id: "faults",
        label: "Faults",
        icon: "alert",
        ...(total ? { badge: String(total) } : {}),
        ...(bad.length ? { children: bad.map((m) => ({ id: `faults:${hex(m.address)}`, label: shortName(m.name) })) } : {}),
      },
    ];
    if (i.caps.live) items.push({ id: "live", label: "Live", icon: "gauge" });
    items.push({ id: "modules", label: "Modules", icon: "module" }, { id: "vehicle", label: "Vehicle", icon: "catalog" });
    if (i.caps.readiness) items.push({ id: "readiness", label: "Ready", icon: "checkCircle" });
    items.push({ id: "report", label: "Report", icon: "report" });
    if (i.caps.backups) items.push({ id: "backups", label: "Backups", icon: "backup", badge: "Simulator" });
    groups.push({ id: "car", items });
  }
  const app: NavNode[] = [];
  if (i.desktop && !i.caps) app.push({ id: "connect", label: "Connect", icon: "ethernet" });
  if (i.desktop) app.push({ id: "doctor", label: "Doctor", icon: "pulse" });
  app.push({ id: "prefs", label: "Settings", icon: "gear" });
  groups.push({ id: "app", label: "App", items: app });
  return groups;
}

/** The screen a sidebar id opens. */
export function screenForNav(id: string, mods: readonly ModuleRow[] | undefined): Screen | undefined {
  if (id.startsWith("faults:")) {
    const mod = mods?.find((m) => `faults:${hex(m.address)}` === id);
    return mod ? { name: "module", mod, from: "faults" } : undefined;
  }
  const simple: Record<string, Screen> = {
    car: { name: "home" },
    faults: { name: "faults" },
    live: { name: "live" },
    modules: { name: "modules" },
    vehicle: { name: "vehicle" },
    readiness: { name: "readiness" },
    report: { name: "report" },
    backups: { name: "backups" },
    connect: { name: "connect" },
    doctor: { name: "doctor" },
    prefs: { name: "prefs" },
  };
  return simple[id];
}

/** Which sidebar item is lit for a screen. */
export function navIdFor(s: Screen): string {
  switch (s.name) {
    case "home": return "car";
    case "module": return s.from === "faults" ? `faults:${hex(s.mod.address)}` : "modules";
    case "fault": return `faults:${hex(s.mod.address)}`;
    case "settings": return "modules";
    case "compare": return "backups";
    default: return s.name;
  }
}

export type Tone = "ok" | "warn" | "alert" | "info" | "neutral";

/** The word in the top bar. Always a word, so colour is never the only signal. */
export function adapterStatus(kind: "browser-sim" | "bridge-sim" | "enet" | undefined, link: { word: string; tone: "ok" | "bad" } | null): { word: string; tone: Tone } {
  if (!kind) return { word: "Not connected", tone: "neutral" };
  if (kind !== "enet") return { word: "SIMULATED", tone: "info" };
  if (!link) return { word: "Connected", tone: "ok" };
  return { word: link.word, tone: link.tone === "ok" ? "ok" : link.word === "Lost" ? "alert" : "warn" };
}

/** What a module's fault count says, as a word and a tone. */
export function moduleState(m: Pick<ModuleRow, "faultCount" | "faultsUnreadable" | "skipped">): { word: string; tone: Tone } {
  if (m.skipped) return { word: "Not read", tone: "neutral" };
  if (m.faultsUnreadable) return { word: "Unreadable", tone: "alert" };
  if (m.faultCount > 0) return { word: m.faultCount === 1 ? "1 fault" : `${m.faultCount} faults`, tone: "warn" };
  return { word: "OK", tone: "ok" };
}
