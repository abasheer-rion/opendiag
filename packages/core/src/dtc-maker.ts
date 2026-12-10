import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDtcInput } from "./dtc-detail.ts";

/**
 * A maker's own meaning for a code. Kept apart from the generic table because the same number means
 * different things on different makes. Imported, never tried on a car. See THIRD_PARTY_NOTICES.md.
 */
export interface MakerNote {
  make: "bmw" | "toyota" | "mercedes";
  /** BMW: the 6 hex digit code of one control unit. Others: the letter code, e.g. "P1C80". */
  code: string;
  /** BMW only: the control unit's diagnostic address, two hex digits. */
  address?: string;
  text: string;
  note?: string;
  source: "caruspex" | "bmw-enet-diag";
  /** NHTSA bulletin numbers or addresses the row rests on. */
  ref: string[];
  confidence: "medium" | "low";
  reviewed: boolean;
}

export const DTC_MAKER_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "dtc-maker");

export function loadMakerNotes(dir = DTC_MAKER_DIR): MakerNote[] {
  return readdirSync(dir)
    .filter((n) => n.endsWith(".json"))
    .sort()
    .flatMap((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as MakerNote[]);
}

let cached: MakerNote[] | undefined;

/**
 * Maker lines for a code. BMW rows match the raw 6 hex digits ("101F01"), others the letter code.
 * Give `make` and `address` when they are known, so another make's or module's meaning is never shown.
 */
export function makerNotes(input: string, opts: { make?: MakerNote["make"]; address?: number } = {}): MakerNote[] {
  const raw = input.trim().toUpperCase().replace(/[\s-]/g, "");
  const letter = parseDtcInput(raw)?.code;
  const address = opts.address?.toString(16).toUpperCase().padStart(2, "0");
  cached ??= loadMakerNotes();
  return cached.filter(
    (n) =>
      (opts.make === undefined || n.make === opts.make) &&
      (address === undefined || n.address === undefined || n.address === address) &&
      n.code === (n.make === "bmw" ? raw : letter),
  );
}
