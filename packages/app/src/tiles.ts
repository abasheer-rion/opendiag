// Home screen tiles. One colour per area. Colours live here so a test can check the contrast of every pair.
import type { Caps } from "./data/source.ts";

export type TileId = "faults" | "modules" | "live" | "vehicle" | "readiness" | "backups" | "report";

export interface Pair {
  bg: string;
  fg: string;
}
export interface TileDef {
  id: TileId;
  /** One word. */
  label: string;
  light: Pair;
  dark: Pair;
}

export const TILES: readonly TileDef[] = [
  { id: "faults", label: "Faults", light: { bg: "#fbdcd6", fg: "#5c1a12" }, dark: { bg: "#5a2a24", fg: "#ffdad4" } },
  { id: "modules", label: "Modules", light: { bg: "#d8e6f8", fg: "#14304f" }, dark: { bg: "#25405f", fg: "#d6e6fb" } },
  { id: "live", label: "Live", light: { bg: "#d5eedd", fg: "#11391f" }, dark: { bg: "#234a30", fg: "#d2f0dc" } },
  { id: "vehicle", label: "Vehicle", light: { bg: "#e5dcf5", fg: "#2f1b57" }, dark: { bg: "#43326b", fg: "#e8defa" } },
  { id: "readiness", label: "Ready", light: { bg: "#d3eeee", fg: "#0d3a3a" }, dark: { bg: "#1f4a4a", fg: "#cdeeee" } },
  { id: "backups", label: "Backups", light: { bg: "#fae8c4", fg: "#4a3000" }, dark: { bg: "#5a4313", fg: "#fbe9c2" } },
  { id: "report", label: "Report", light: { bg: "#f6dbe9", fg: "#4d1534" }, dark: { bg: "#58293f", fg: "#fbdcea" } },
];

/** Tiles for what this connection can do. Areas it cannot do are left out, not greyed. */
export function tilesFor(caps: Caps): TileDef[] {
  return TILES.filter((t) => (t.id === "readiness" ? caps.readiness : t.id === "backups" ? caps.backups : t.id === "live" ? caps.live : true));
}

function lum(hex: string): number {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (v[0] as number) + 0.7152 * (v[1] as number) + 0.0722 * (v[2] as number);
}

/** WCAG contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Short badge text for the header. Always shown: this build only reads. */
export function badgeFor(kind: "browser-sim" | "bridge-sim" | "enet" | undefined): string {
  return kind === "enet" ? "Read only" : "Simulator";
}

/** Modules worth listing on the Faults screen: ones with faults, and ones that would not say. */
export function withFaults<M extends { faultCount: number; faultsUnreadable?: boolean }>(mods: readonly M[]): M[] {
  return mods.filter((m) => m.faultCount > 0 || m.faultsUnreadable === true);
}
