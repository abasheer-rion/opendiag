import { applyChecksum } from "../pack.ts";
import type { Pack } from "../pack.ts";

/**
 * Coding features Pro knows. Every one carries where its data came from and how sure we are.
 * The only one in this build is simulated: its bytes are invented and match no real car.
 */
export type FeatureConfidence = "simulated" | "captured" | "bench-proven" | "car-proven";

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
  /** Software versions this entry was tested on. No match, no write. */
  testedSoftware: string[];
  confidence: FeatureConfidence;
  law: string;
  undo: string;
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
    law: "Daytime and night lighting rules differ by country. Checking yours is your job.",
    undo: "Put the saved copy back. The old value is shown before you confirm.",
  },
]);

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
