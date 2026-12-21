import { applyChecksum } from "../pack.ts";
import type { Pack } from "../pack.ts";
import type { ProAdapter } from "./gate.ts";

/**
 * Coding features Pro knows. Every one carries where its data came from and how sure we are.
 *   simulated   invented bytes for the pretend car. Never written to a real car.
 *   unverified  a candidate layout for a real car that nobody has checked. Needs the owner's
 *               "I will test this on my car" and the full backup, read-back and restore path.
 *   captured, bench-proven, car-proven: higher levels, none exist yet.
 */
export type FeatureConfidence = "simulated" | "unverified" | "captured" | "bench-proven" | "car-proven";

/** Which kind of adapter a feature is offered on. */
export type FeatureScope = "simulator" | "car";

export interface ProFeature {
  id: string;
  /** Option id inside the pack. */
  optionId: string;
  name: string;
  /** Group. "lighting" is the only one allowed on the body module. */
  category: string;
  what: string;
  module: { address: number; role: string };
  risk: "green" | "amber";
  /** Software versions this entry was tested on. Simulated entries need a match. Unverified ones have none, by definition. */
  testedSoftware: string[];
  confidence: FeatureConfidence;
  scope: FeatureScope;
  law: string;
  undo: string;
  /** Other settings in the same block this one needs or cannot sit next to. Empty when none are known. */
  dependencies?: readonly Dependency[];
  /**
   * Set when the change depends on the car's build list (its "order"). The list is read and saved,
   * in the vault and outside it, before anything is written, and a module that will not give it stops the job.
   */
  needsOrder?: { address: number; did: number };
}

/** One rule between coding options. `when` limits it to a new value; without it the rule always applies. */
export interface Dependency {
  kind: "requires" | "conflicts";
  when?: number;
  did: number;
  field: { byte_offset: number; bit_offset: number; bit_length: number };
  /** The other setting's value that is needed (requires) or not allowed (conflicts). */
  raw: number;
  /** Plain words for the owner. */
  why: string;
}

export const SIM_LIGHT_MODULE = 0x6b;
export const DRL_DID = 0x5000;
export const DRL_BLOCK_LEN = 32;
export const SIM_LIGHT_SOFTWARE = "SW-LIGHT-0.1.0";

const DRL_CHECKSUM = { kind: "crc16_ccitt_false", covers: [0, 29], store_at: 30, store_len: 2 } as const;

/** Simulator-only pack for the one worked feature. Offsets and meanings are made up. */
export const PRO_SIM_PACK: Pack = {
  schema_version: 1,
  pack_id: "pro-sim",
  version: "0.0.1",
  simulator_only: true,
  license: "CC0-1.0",
  coding: [
    {
      id: "drl-night-dim",
      label: "Daytime lights at night",
      category: "lighting",
      module: "sim-light",
      block: { did: DRL_DID, length: DRL_BLOCK_LEN },
      field: { byte_offset: 6, bit_offset: 0, bit_length: 2 },
      values: [
        { raw: 0, label: "Full brightness" },
        { raw: 1, label: "Dimmed to 70%" },
        { raw: 2, label: "Dimmed to 50%" },
        { raw: 3, label: "Dimmed to 30%" },
      ],
      default_raw: 0,
      integrity: { checksum: { ...DRL_CHECKSUM, covers: [...DRL_CHECKSUM.covers] } },
      risk_tier: "T2",
      warnings: ["Changes how bright the daytime lights are in the dark. Other drivers see this. Local law may limit it."],
      provenance: { source_type: "simulator", note: "made-up layout for the simulated light module" },
      license: "CC0-1.0",
    },
  ],
};

/**
 * The one real-car candidate. The body module is the F-series FEM (address 0x40 in our sourced table).
 * Nothing about this block is known from a real car: the identifier, the length, the byte and the
 * checksum are a guess to be tested. The write engine refuses to touch a block that does not read back
 * at the right length with a checksum that checks out, so on a car where the guess is wrong the job
 * stops at the backup step having changed nothing.
 */
export const CAR_FEM_ADDRESS = 0x40;
export const CAR_DRL_DID = 0x5a10;
export const CAR_DRL_BLOCK_LEN = 32;
const CAR_DRL_CHECKSUM = { kind: "crc16_ccitt_false", covers: [0, 29], store_at: 30, store_len: 2 } as const;

export const PRO_CAR_PACK: Pack = {
  schema_version: 1,
  pack_id: "pro-car-unverified",
  version: "0.0.1",
  license: "CC0-1.0",
  coding: [
    {
      id: "drl-night-dim-car",
      label: "Daytime lights at night",
      category: "lighting",
      module: "fem",
      block: { did: CAR_DRL_DID, length: CAR_DRL_BLOCK_LEN },
      field: { byte_offset: 9, bit_offset: 0, bit_length: 2 },
      values: [
        { raw: 0, label: "Full brightness" },
        { raw: 1, label: "Dimmed to 70%" },
        { raw: 2, label: "Dimmed to 50%" },
        { raw: 3, label: "Dimmed to 30%" },
      ],
      default_raw: 0,
      integrity: { checksum: { ...CAR_DRL_CHECKSUM, covers: [...CAR_DRL_CHECKSUM.covers] } },
      risk_tier: "T2",
      warnings: [
        "Unverified. This layout is a guess that nobody has checked against a real F30.",
        "Changes how bright the daytime lights are in the dark. Other drivers see this. Local law may limit it.",
      ],
      provenance: { source_type: "unverified-candidate", note: "layout is a guess to be tested on the owner's car; no capture, no bench result" },
      license: "CC0-1.0",
    },
  ],
};

export const FEATURES: readonly ProFeature[] = Object.freeze([
  {
    id: "drl-night-dim",
    optionId: "drl-night-dim",
    name: "Daytime lights at night",
    category: "lighting",
    what: "How bright the daytime running lights are when the car decides it is dark.",
    module: { address: SIM_LIGHT_MODULE, role: "Light module (simulated)" },
    risk: "amber",
    testedSoftware: [SIM_LIGHT_SOFTWARE],
    confidence: "simulated",
    scope: "simulator",
    law: "Daytime and night lighting rules differ by country. Checking yours is your job.",
    undo: "Put the saved copy back. The old value is shown before you confirm.",
  },
  {
    id: "drl-night-dim-car",
    optionId: "drl-night-dim-car",
    name: "Daytime lights at night",
    category: "lighting",
    what: "How bright the daytime running lights are when the car decides it is dark. Real-car candidate, not yet checked on any car.",
    module: { address: CAR_FEM_ADDRESS, role: "Body module (FEM)" },
    risk: "amber",
    testedSoftware: [],
    confidence: "unverified",
    scope: "car",
    law: "Daytime and night lighting rules differ by country. Checking yours is your job.",
    undo: "Put the saved copy back. The old value is shown before you confirm.",
  },
]);

export const CONFIDENCE_WORDS: Record<FeatureConfidence, { word: string; line: string }> = {
  simulated: { word: "Simulated", line: "Invented data for the pretend car. It is never written to a real car." },
  unverified: { word: "Unverified", line: "A candidate layout nobody has checked on a real car. You must agree to test it on your car." },
  captured: { word: "Captured", line: "Read from a real car, not yet written." },
  "bench-proven": { word: "Bench proven", line: "Written and read back on a bench module." },
  "car-proven": { word: "Car proven", line: "Written and read back on a real car." },
};

export const featureNeedsAck = (f: Pick<ProFeature, "confidence">): boolean => f.confidence === "unverified";

/** Which data pack holds this feature's layout. */
export const packFor = (f: Pick<ProFeature, "scope">): Pack => (f.scope === "car" ? PRO_CAR_PACK : PRO_SIM_PACK);

/** The features an adapter may offer: the simulator gets the simulated ones, a car gets the real-car ones. */
export function featuresFor(a: Pick<ProAdapter, "grade">): ProFeature[] {
  return FEATURES.filter((f) => (a.grade === "car" ? f.scope === "car" : f.scope === "simulator"));
}

/**
 * Why this feature may not be used on this adapter, or undefined. A simulated entry never goes to a
 * real car, and a real-car entry never goes to the simulator.
 */
export function featureRefusal(f: Pick<ProFeature, "confidence" | "scope">, a: Pick<ProAdapter, "grade">): string | undefined {
  if (a.grade === "car") {
    if (f.confidence === "simulated" || f.scope !== "car") return "This entry is simulated data. It is never written to a real car.";
    return undefined;
  }
  if (f.scope === "car") return "This entry is for a real car. The simulator has no such module.";
  return undefined;
}

export function featureById(id: string): ProFeature | undefined {
  return FEATURES.find((f) => f.id === id);
}

/** A 32-byte made-up light block with a valid checksum. `level` is 0 to 3. */
export function drlBlock(level = 0): number[] {
  const b = new Uint8Array(DRL_BLOCK_LEN);
  for (let i = 0; i < 30; i++) b[i] = (i * 11 + 3) & 0xff;
  b[6] = ((b[6] ?? 0) & ~0x03) | (level & 3);
  applyChecksum({ ...DRL_CHECKSUM, covers: [...DRL_CHECKSUM.covers] }, b);
  return [...b];
}
