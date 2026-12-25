// The status strip: one line of facts, terse. Plain TypeScript, tested on plain Node.
import type { SafeMode, Status, Vehicle } from "../bridge.ts";

export type Tone = "ok" | "warn" | "alert" | "info" | "neutral";
export interface StripField {
  key: string;
  label: string;
  value: string;
  tone: Tone;
}

/** Volts from the battery check's own words, e.g. "12.8 V". Null when it did not give a number. */
export function volts(detail: string): number | null {
  const m = /(\d{1,2}(?:\.\d+)?)\s*V\b/.exec(detail);
  return m ? Number(m[1]) : null;
}

export function writeWord(sm: SafeMode | undefined): { word: string; tone: Tone } {
  if (!sm) return { word: "RO", tone: "neutral" };
  if (sm.state === "armed") return { word: "RW", tone: "warn" };
  if (sm.state === "stopped") return { word: "STOP", tone: "alert" };
  return { word: "RO", tone: "ok" };
}

const LOCK: Record<string, { word: string; tone: Tone }> = { free: { word: "-", tone: "neutral" }, mine: { word: "mine", tone: "ok" }, other: { word: "other", tone: "alert" }, waiting: { word: "wait", tone: "warn" } };

/** The fields in the order the spec gives: car, link, bat, KL15, job, mode, lock. A fact we do not have is `?`, never a guess. */
export function stripFields(status: Status | undefined, vehicle: Vehicle | undefined, failed = false): StripField[] {
  if (!status) return [{ key: "link", label: "Link", value: failed ? "no answer" : "connecting", tone: failed ? "alert" : "neutral" }];
  const sim = status.stage === "simulator";
  const v = vehicle ? volts(vehicle.battery) : null;
  const bat = sim ? status.sim.volts : v;
  const lock = LOCK[status.carLock.state] ?? LOCK["free"]!;
  const w = writeWord(status.safeMode);
  return [
    { key: "car", label: "Car", value: status.vin || vehicle?.vin || "-", tone: "neutral" },
    { key: "link", label: "Link", value: sim ? "SIM" : status.connected ? status.adapter.id.toUpperCase() : "none", tone: failed ? "alert" : sim ? "info" : status.connected ? "ok" : "alert" },
    { key: "bat", label: "Battery", value: bat === null ? "?" : `${bat.toFixed(1)}V`, tone: bat === null ? "warn" : bat < 12 ? "alert" : bat < 12.4 ? "warn" : "ok" },
    // The ignition is only known for the pretend car. A real car's ignition is read by the checklist, not shown here yet.
    { key: "kl15", label: "Ignition", value: sim ? (status.sim.ignition ? "on" : "off") : "?", tone: sim ? (status.sim.ignition ? "ok" : "warn") : "neutral" },
    { key: "job", label: "Job", value: status.job ? `${status.job.kind}/${status.job.phase}` : "-", tone: status.job ? "warn" : "neutral" },
    { key: "mode", label: "Writing", value: w.word, tone: w.tone },
    { key: "real", label: "Real car", value: status.realCarMode ? "on" : "off", tone: status.realCarMode ? "alert" : "neutral" },
    { key: "lock", label: "Car lock", value: lock.word, tone: lock.tone },
  ];
}

/** "now", "4s", "3m", "2h". How old a value is, as the spec asks every value to show. */
export function ageWord(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 2) return "now";
  if (s < 90) return `${s}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  return `${Math.round(s / 3600)}h`;
}

const WORDS: Record<string, string> = { RO: "off, read only", RW: "armed", STOP: "stopped" };
/** What the strip draws for a field. The short codes stay in the data (and the tests); the screen says them in words. */
export const shownValue = (f: StripField): string => (f.key === "mode" ? (WORDS[f.value] ?? f.value) : f.key === "lock" ? ({ "-": "free", mine: "this window", other: "another window", wait: "waiting" }[f.value] ?? f.value) : f.value);
