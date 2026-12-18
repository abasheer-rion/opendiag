// Which part of the car an issue belongs to. Pure and import-free, so the build and the tests can both load it.
export const SYSTEMS = [
  ["engine", "Engine, fuel and gearbox"],
  ["brakes", "Brakes, steering and stability"],
  ["airbags", "Airbags and restraints"],
  ["body", "Body, lights and comfort"],
  ["display", "Dashboard, screens and driver assistance"],
  ["network", "Network and electronics"],
  ["other", "Other control units"],
] as const;
export type SystemId = (typeof SYSTEMS)[number][0];
export const systemName = (id: string): string => SYSTEMS.find(([s]) => s === id)?.[1] ?? "Other control units";

/** BMW control unit addresses (hex, as the data files write them) to the system they look after. Addresses not listed are "other". */
const BMW_ADDRESS: Readonly<Record<number, SystemId>> = {
  0x12: "engine", 0x18: "engine", 0x38: "engine",
  0x29: "brakes", 0x30: "brakes",
  0x01: "airbags",
  0x40: "body", 0x56: "body", 0x6d: "body", 0x78: "body",
  0x60: "display", 0x63: "display", 0x64: "display", 0x5d: "display",
};

const RESTRAINT = /airbag|seat.?belt|restraint|pretension|crash/i;

export function systemOf(i: { make: string; code: string; address?: string; text: string }): SystemId {
  if (i.make === "bmw" && i.address) return BMW_ADDRESS[parseInt(i.address, 16)] ?? "other";
  switch (i.code.charAt(0).toUpperCase()) {
    case "P": return "engine";
    case "C": return "brakes";
    case "U": return "network";
    case "B": return RESTRAINT.test(i.text) ? "airbags" : "body";
    default: return "other";
  }
}
