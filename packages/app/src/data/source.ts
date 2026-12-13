// What the screens talk to. They never know whether the car is the in-page simulator (browser build)
// or a car behind the Mac app's read-only bridge. Every method here only reads.
import type { Sensor } from "./core.ts";
import type { FaultRow, FreezeRow, LiveRow, ModuleRow, OrderSummary, ScanProgress, SimSession, VinFact } from "./session.ts";

export interface Caps {
  /** Live gauges. */
  live: boolean;
  /** Readiness monitors (information only). */
  readiness: boolean;
  /** Reading coding values and saving backups. Demo pack only, so simulator in the browser only. */
  settings: boolean;
  backups: boolean;
}

export type OrderResult = { ok: true; summary: OrderSummary } | { ok: false; reason: string };

export interface DiagSource {
  /** Short name for the adapter in use, for the screen. */
  readonly label: string;
  /** What a scan covers, for the report. */
  readonly scanned: string;
  readonly kind: "browser-sim" | "bridge-sim" | "enet";
  readonly caps: Caps;
  /** Extra simulator-only screens (readiness, settings, backups). Only the in-page simulator has it. */
  readonly sim?: SimSession;
  readVin(): Promise<string>;
  vinFacts(): Promise<VinFact[]>;
  order(): Promise<OrderResult>;
  /** Try every address, then read the faults of each module that answered. */
  scan(onProgress?: (p: ScanProgress) => void): Promise<ModuleRow[]>;
  faults(address: number): Promise<FaultRow[]>;
  /** Where the car is remembered: choose which modules to read, and scan again. Mac app only. */
  choose?: {
    skipped(): Promise<number[]>;
    /** Saves the choice. The next scan() follows it. */
    setSkipped(addresses: number[]): Promise<void>;
  };
  /** Permanent codes of the engine module. Left out where this build does not read them. */
  permanent?(): Promise<FaultRow[]>;
  freezeFrame(address: number, code: string): Promise<FreezeRow[]>;
  /** Every sensor the car says it has. */
  sensors(): Promise<Sensor[]>;
  /** The chosen gauges, or all of them. A gauge the car does not answer is left out. */
  live(pids?: readonly number[]): Promise<LiveRow[]>;
  disconnect(): Promise<void>;
}
