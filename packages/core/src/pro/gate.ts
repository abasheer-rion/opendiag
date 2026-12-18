import { describeModule } from "../module-names.ts";
import type { ModuleRow } from "../vehicles.ts";

/**
 * The write gate. The simulator may always be written to. A real car (grade "car") may be written
 * to or cleared only while the owner has switched Real car mode on for this session. Every job that
 * changes anything calls assertWritesEnabled first. The switch starts off, and goes off again on
 * every new connection.
 */
export type ProAdapterId = "sim" | "enet";
export type WriteGrade = "simulator" | "car" | "none";

export interface ProAdapter {
  id: ProAdapterId;
  label: string;
  grade: WriteGrade;
  note: string;
}

export const STAGE_MESSAGE = "Real car mode is off, so nothing is written to a real car.";

/** The exact sentence the owner agrees to before an unverified entry may touch a real car. */
export const REAL_CAR_ACK = "I will test this on my car";

/** The per-session owner switch. Off by default. */
export interface WriteMode {
  realCar: boolean;
}
export const SIM_ONLY: WriteMode = Object.freeze({ realCar: false });

export const PRO_ADAPTERS: readonly ProAdapter[] = Object.freeze([
  { id: "sim", label: "Simulated BMW F30", grade: "simulator", note: "A pretend car. Nothing leaves this computer." },
  { id: "enet", label: "ENET cable", grade: "car", note: "A real car. Reading is always on. Writing needs Real car mode." },
]);

export function adapterById(id: string): ProAdapter | undefined {
  return PRO_ADAPTERS.find((a) => a.id === id);
}

export class WritesNotEnabled extends Error {
  constructor() {
    super(STAGE_MESSAGE);
    this.name = "WritesNotEnabled";
  }
}

/** The simulator always passes. A real car passes only with Real car mode on. Anything else is refused. */
export function assertWritesEnabled(a: Pick<ProAdapter, "grade">, mode: WriteMode = SIM_ONLY): void {
  if (a.grade === "simulator") return;
  if (a.grade === "car" && mode.realCar === true) return;
  throw new WritesNotEnabled();
}

export interface Protection {
  name: string;
  /** True when this module is read-only for Pro. */
  protected: boolean;
  /** Plain reason, shown behind the info button. */
  reason?: string;
}

/**
 * Safety-critical modules (airbag, brakes and stability, steering, driver assistance, and the
 * front electronics that also hold car access) are never cleared or written in this stage. The flag
 * comes from our sourced module table; an address in `simulated` is a made-up module for tests.
 */
/**
 * One owner-approved exception (18 Dec 2026): the F-series body module (FEM) may be coded for
 * lighting features only. It also holds car access, so clearing it and every non-lighting feature
 * stay refused. Nothing else is excepted.
 */
export const LIGHTING_ONLY_MODULES: readonly string[] = Object.freeze(["FEM"]);

export type ProtectionUse = { kind: "clear" } | { kind: "code"; category: string };

export function protectionOf(
  address: number,
  rows: readonly ModuleRow[],
  simulated: ReadonlySet<number> = new Set(),
  use: ProtectionUse = { kind: "clear" },
): Protection {
  if (simulated.has(address)) return { name: "Simulated module", protected: false };
  const d = describeModule(address, rows, "F");
  const name = d.candidates.length === 1 ? (d.candidates[0]?.short ?? d.address) : d.address;
  if (d.safetyCritical && use.kind === "code" && use.category === "lighting" && d.candidates.length === 1 && LIGHTING_ONLY_MODULES.includes(d.candidates[0]?.short ?? "")) {
    return { name, protected: false, reason: "Body module. Lighting features only: it also holds car access, so nothing else on it is changed or cleared." };
  }
  if (d.safetyCritical) {
    return { name, protected: true, reason: "Safety system. Read only for now: OpenDiag does not clear or change airbag, brake, steering, driver-assist or car-access modules." };
  }
  if (d.candidates.length === 0) {
    return { name, protected: true, reason: "Not in our module list, so we do not know what it does. Read only." };
  }
  return { name, protected: false };
}
