// What the History and Backup screens say, as plain functions with no React, so the words and tones are tested on plain Node.
// Colour is never the only signal: every state has a word and an icon too. Green is fine, yellow is a note, red is a stop.
import type { CodingMarker, FaultLife, HistoryCheck, MileageNotice, ScanRow } from "../../../core/src/pro/index.ts";
import { MIN_PASSPHRASE, passphraseCheck } from "../../../core/src/pro/passphrase.ts";
import type { ConnectBackup } from "./bridge.ts";

export type Tone = "ok" | "warn" | "alert" | "info" | "neutral";

export const kmText = (n: number | null | undefined): string => (n === null || n === undefined ? "Unknown" : `${n.toLocaleString("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`);
export const whenText = (t: string): string => `${t.slice(0, 16).replace("T", " ")} UTC`;

export const TRIGGER_WORD: Record<ScanRow["trigger"], string> = {
  connect: "On connect",
  scan: "Car page scan",
  manual: "Scan now",
  "before-clear": "Just before a clear",
  "after-clear": "Just after a clear",
  "before-job": "Just before a coding job",
  "after-job": "Just after a coding job",
};

export const FAULT_WORD: Record<FaultLife["state"], { word: string; tone: Tone; icon: string }> = {
  present: { word: "Present", tone: "alert", icon: "alert" },
  "cleared-by-us": { word: "Cleared by OpenDiag", tone: "info", icon: "check" },
  "not-seen-now": { word: "Not in the latest scan", tone: "warn", icon: "info" },
};

/**
 * What a code that is in memory was doing when it was last listed (from the module's status byte). A stored code that is not failing
 * now is a note, not an alarm: it is shown yellow with its own word. Only a check that is failing in the latest scan is red.
 */
export const KIND_WORD: Record<FaultLife["kind"], { word: string; tone: Tone; icon: string }> = {
  active: { word: "Failing now", tone: "alert", icon: "alert" },
  lamp: { word: "Warning lamp requested", tone: "alert", icon: "alert" },
  intermittent: { word: "Failed, not failing right now", tone: "warn", icon: "info" },
  pending: { word: "Pending, not confirmed", tone: "warn", icon: "info" },
  stored: { word: "Stored, not failing now", tone: "warn", icon: "info" },
  unchecked: { word: "Not re-checked yet", tone: "warn", icon: "info" },
  listed: { word: "Listed, status not conclusive", tone: "warn", icon: "info" },
};

export const MARKER_WORD: Record<CodingMarker["state"], { word: string; tone: Tone; icon: string }> = {
  ours: { word: "Coded by OpenDiag", tone: "ok", icon: "check" },
  "ours-unverified": { word: "Coded by OpenDiag, not read back", tone: "warn", icon: "info" },
  elsewhere: { word: "Coded elsewhere or unknown", tone: "warn", icon: "alert" },
  unknown: { word: "Not coded by OpenDiag", tone: "neutral", icon: "info" },
};

export const noticeTone = (n: MileageNotice): Tone => (n.tone === "alert" ? "alert" : "warn");

/** The line at the top of the History screen. A broken chain is red and says it is not repaired. */
export function checkLine(c: HistoryCheck | undefined): { tone: Tone; icon: string; text: string } {
  if (!c) return { tone: "neutral", icon: "info", text: "Connect a car to see its history." };
  if (!c.ok) return { tone: "alert", icon: "alert", text: c.line };
  if (c.full) return { tone: "alert", icon: "alert", text: c.line };
  if (c.nearFull || !c.writable) return { tone: "warn", icon: "info", text: c.line };
  return { tone: "ok", icon: "check", text: c.line };
}

export const backupTone = (b: ConnectBackup): Tone => (b.state === "failed" ? "alert" : b.state === "saved" || b.state === "fresh-exists" ? "ok" : b.state === "nothing-readable" ? "warn" : "neutral");

/** Why the Export button is off, in a few words. Empty when it is ready. */
export function exportWhy(f: { vin: string; pass: string; again: string }): string {
  if (!f.vin) return "Pick a car.";
  const c = passphraseCheck(f.pass);
  if (!c.ok) return c.hint;
  if (f.pass !== f.again) return "The two passphrases are not the same.";
  return "";
}

export const STRENGTH: Record<ReturnType<typeof passphraseCheck>["label"], { tone: Tone; share: number }> = {
  "too short": { tone: "alert", share: 0.15 },
  weak: { tone: "alert", share: 0.35 },
  fair: { tone: "warn", share: 0.65 },
  strong: { tone: "ok", share: 1 },
};

export { MIN_PASSPHRASE, passphraseCheck };

/** Two scans picked to compare: the second pick replaces the oldest of the two, and the pair is always shown older first. */
export function pickScan(picked: readonly number[], seq: number): number[] {
  if (picked.includes(seq)) return picked.filter((x) => x !== seq);
  return [...picked, seq].slice(-2).sort((a, b) => a - b);
}
