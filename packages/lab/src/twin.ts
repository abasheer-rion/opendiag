import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SimTransport, SimVehicle, WRAPS, asciiBytes, fromHex, simTestKey } from "../../core/src/index.ts";
import type { Backup, Bytes, DiagTransport, Pack, SimEcu } from "../../core/src/index.ts";
import { arm, armRestore } from "../../core/src/pro/index.ts";
import type { GrantSpec } from "../../core/src/pro/index.ts";
import { LabEngine } from "./engine.ts";
import { Journal } from "./journal.ts";
import { consentFor } from "./plan.ts";
import type { LabConfig } from "./plan.ts";

/**
 * Dry run on a copy. Before anything is sent to the car, the exact write the job will do is done to a
 * pretend module built from the verified saved copy: same blocks, same length, same permission. The
 * same engine runs, so the same frames go out, and the pretend module answers them in the standard way.
 * Then the put-back runs on the copy that now holds the new value, and must land on the saved bytes.
 *
 * It proves our own steps (the bytes, the checksum, the permission, the put-back). It does not prove
 * the real module will agree. That is what the one-byte-first write and the read-back are for.
 */

export interface RehearsalInput {
  pack: Pack;
  backup: Backup;
  target: number;
  /** The change to rehearse. Empty means a put-back only, starting from `current`. */
  changes: { id: string; raw: number }[];
  /** What the copy holds before the rehearsal. Missing means the saved copy itself. Used for a put-back. */
  current?: ReadonlyMap<number, Bytes>;
  /** The permission the real job will be armed with. The rehearsal runs under the same one. */
  spec: GrantSpec;
  config?: Partial<LabConfig>;
  now?: () => Date;
  /** Test only: makes the copy misbehave, to show that a bad copy stops the job. */
  tweak?: (ecu: SimEcu) => void;
}

export interface Rehearsal {
  ok: boolean;
  /** Plain words for everything that did not match. Empty when ok. */
  problems: string[];
  /** The state hash the copy's plan says the module will have. The real plan must give the same one. */
  intendedSha256: string;
  /** Frames sent to the copy, the put-back included. Nothing was sent to the car. */
  frames: number;
}

const hexOf = (b: Bytes): string => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

/** The identity values a backup recorded, as the bytes that would read back as that text. */
function identityDids(backup: Backup): Record<number, number[]> {
  const out: Record<number, number[]> = {};
  for (const [key, text] of Object.entries(backup.identity)) {
    const did = Number.parseInt(key.split(":")[1] ?? "", 16);
    if (Number.isInteger(did) && did > 0) out[did] = asciiBytes(text);
  }
  return out;
}

export async function rehearse(i: RehearsalInput): Promise<Rehearsal> {
  const problems: string[] = [];
  const dids: Record<number, number[]> = identityDids(i.backup);
  for (const d of i.backup.dids) dids[d.did] = [...(i.current?.get(d.did) ?? fromHex(d.hex))];
  const vehicle = new SimVehicle().add(i.target, {
    ...(i.backup.vin ? { vin: i.backup.vin } : {}),
    dids,
    pids: { 0x42: [0x36, 0xb0] }, // 14.0 V: the copy has no battery, so this check is not what is being rehearsed
    writableDids: i.backup.dids.map((d) => d.did),
    ...(i.spec.security === "sim-key" ? { securityLevel: 1 } : {}),
  });
  const ecu = vehicle.ecus.get(i.target) as SimEcu;
  i.tweak?.(ecu);

  let frames = 0;
  const sim = new SimTransport(vehicle);
  const counted: DiagTransport & { readonly [WRAPS]: DiagTransport } = {
    name: sim.name,
    [WRAPS]: sim,
    open: () => sim.open(),
    close: () => sim.close(),
    request(t, d) {
      frames++;
      return sim.request(t, d);
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "opendiag-twin-"));
  const journal = new Journal(join(dir, "twin.ndjson"), i.now);
  const config: Partial<LabConfig> = { ...i.config, allowedModules: [i.target], voltsTarget: i.target, ...(i.spec.security === "sim-key" ? { keyProvider: simTestKey } : {}) };
  const quick = { keepAliveMs: false as const, gapMs: 0, sleep: async () => undefined };
  let intendedSha256 = i.backup.sha256;
  let refused = 0;
  /** The write, on the copy, from the permission the real job will have. */
  const writeOnCopy = async (): Promise<void> => {
    const armed = arm(counted, i.spec, quick);
    try {
      const engine = new LabEngine({ transport: armed, pack: i.pack, journal, config, ...(i.now ? { now: i.now } : {}) });
      const req = { target: i.target, backup: i.backup, changes: i.changes };
      const plan = await engine.plan(req);
      intendedSha256 = plan.preview.intendedSha256;
      const out = await engine.apply(req, consentFor(plan.preview, "rehearsal", i.now?.()));
      if (out.state !== "COMMITTED") problems.push(`The copy did not take the change (${out.reason ?? out.state}).`);
      for (const [did, want] of plan.intended) {
        const got = Uint8Array.from((ecu.cfg.dids?.[did] ?? []) as number[]);
        if (hexOf(got) !== hexOf(want)) problems.push(`Block 0x${did.toString(16)} on the copy does not hold the intended bytes after the write.`);
      }
    } finally {
      refused += armed.status().refused;
      armed.end();
    }
  };
  /** The put-back, from the same permission, on the copy as it is now. */
  const putBackOnCopy = async (): Promise<void> => {
    const back = armRestore(counted, i.spec, quick);
    try {
      const engine = new LabEngine({ transport: back, pack: i.pack, journal, config, ...(i.now ? { now: i.now } : {}) });
      await engine.restore(i.backup, i.target);
      for (const d of i.backup.dids) {
        const got = Uint8Array.from((ecu.cfg.dids?.[d.did] ?? []) as number[]);
        if (hexOf(got) !== d.hex.toLowerCase()) problems.push(`The put-back on the copy did not land on the saved bytes for block 0x${d.did.toString(16)}.`);
      }
    } finally {
      refused += back.status().refused;
      back.end();
    }
  };
  try {
    if (i.changes.length > 0) await writeOnCopy();
    await putBackOnCopy();
  } catch (e) {
    problems.push(e instanceof Error ? e.message : String(e));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (refused > 0) problems.push(`The permission refused ${refused} of the frames the job needs, so the job and its permission do not agree.`);
  return { ok: problems.length === 0, problems, intendedSha256, frames };
}
