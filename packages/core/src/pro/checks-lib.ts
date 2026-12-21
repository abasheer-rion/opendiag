import { DiagClient } from "../client.ts";
import { readField, verifyIntegrity } from "../pack.ts";
import type { CodingOption } from "../pack.ts";
import { NegativeResponse, expectPositive } from "../uds.ts";
import { TimeoutError } from "../util.ts";
import { MIN_VOLTS, obdPid, readChecks } from "./checks.ts";
import type { CheckTile } from "./checks.ts";
import { fail, outcomeOfError, pass, unknown, warn } from "./checklist.ts";
import type { Check, Env, Outcome, Phase } from "./checklist.ts";
import { readModuleFaults } from "./faults.ts";
import type { Dependency } from "./features.ts";
import type { LinkStats } from "./nrc.ts";
import type { GuardedReadLink } from "./safe-link.ts";
import { nrcPolicy } from "./nrc.ts";
import type { Vault } from "./vault.ts";

/** Numbers behind the checks. Written down in docs/design/pro-checks.md. */
export const LIMITS = {
  /** Battery must stay at or above this at every sample (volts). */
  minVolts: MIN_VOLTS,
  /** A battery that drops more than this when the bus gets busy is weak (volts). */
  sagVolts: 0.5,
  /** Readings that wander more than this are a warning (volts). */
  wanderVolts: 0.3,
  /** At or above this a charger or supply seems to be holding the voltage (volts). */
  chargerVolts: 13.2,
  /** Link: share of requests lost or garbled. Any loss warns, more than this stops. */
  lossStop: 0.15,
  /** Link: average and worst reply time (ms). */
  latencyWarnMs: 250,
  latencyStopMs: 1200,
  /** The module drops back to its default session after this much silence (ms). The usual figure is 5000. */
  s3Ms: 5000,
  /** We ask the module "still here" this often while a job runs (ms). Half of S3 or less. */
  keepaliveMs: 2000,
  /** Saved copies need at least this much free disk (bytes). Below the second figure it warns. */
  minFreeBytes: 20 * 1024 * 1024,
  warnFreeBytes: 100 * 1024 * 1024,
  /** Wall clock and steady clock may differ by this much between two looks (ms). */
  clockSlackMs: 2000,
  /** Saved copies dated later than the clock by more than this mean the clock went back (ms). */
  clockBehindMs: 120_000,
  /** After a write the module may reset. We look again this many times, waiting longer each time. */
  answerTries: 4,
  answerWaitMs: 250,
} as const;

export type Risk = "low" | "medium" | "high";

/** Things the checks carry from one list to the next. One per job. */
export interface Facts {
  wall0?: number;
  mono0?: number;
  fingerprint?: string;
  linkMark?: LinkStats;
  volts?: number;
  /** Codes stored in each module before the write. */
  faultsBefore: Map<number, string[]>;
  /** Software and hardware version before the write. */
  versions: Map<number, { sw: string; hw: string }>;
  /** The permanent emissions codes seen before a clear. */
  permanentBefore: Map<number, string[]>;
}

export const newFacts = (): Facts => ({ faultsBefore: new Map(), versions: new Map(), permanentBefore: new Map() });

export interface CarCtx {
  reader: DiagClient;
  /** The guarded read-only link, for loss and timing counts. It cannot write, by its type. Missing in tests of a bare transport. */
  link?: GuardedReadLink | undefined;
  engine: number;
  vin: string;
  /** Every module worth asking for the car's number, engine first. */
  addresses: readonly number[];
  /** The module a coding job changes. Missing for a clear. */
  target?: number | undefined;
  risk: Risk;
  /** A real car, not the simulator. */
  realCar: boolean;
  vault: Vault;
  facts: Facts;
  mono: () => number;
  wall: () => number;
  sleep: (ms: number) => Promise<void>;
  /** Names the adapter and the connection. A different value mid-job means the adapter was swapped. */
  fingerprint: () => string;
  minVolts?: number;
  s3Ms?: number;
  keepaliveMs?: number;
}

const volts = (c: CarCtx) => c.minVolts ?? LIMITS.minVolts;
const readVolts = async (c: CarCtx): Promise<number> => {
  const [a = 0, b = 0] = await obdPid(c.reader, c.engine, 0x42);
  return (a * 256 + b) / 1000;
};
const tiles = (c: CarCtx, env: Env): Promise<CheckTile[]> => env.memo("tiles", () => readChecks(c.reader, c.engine, volts(c)));
const fixed = (v: number) => v.toFixed(1);

const sfx = (p: Phase) => (p === "pre" ? "" : `-${p}`);
const when = (p: Phase) => (p === "pre" ? "" : p === "in" ? " (again, just before writing)" : " (after the write)");

/* ------------------------------------------------------------------ car state */

function tileCheck(p: Phase, id: CheckTile["id"], title: string, protects: string): Check<CarCtx> {
  return {
    id: `${id}${sfx(p)}`,
    phase: p,
    title: title + when(p),
    protects,
    blocking: p !== "post",
    async run(c, env): Promise<Outcome> {
      const t = (await tiles(c, env)).find((x) => x.id === id);
      if (!t) return unknown("Could not read it.");
      if (t.ok) return pass(t.detail);
      return t.detail.startsWith("Could not") ? unknown(t.detail) : fail(t.detail);
    },
  };
}

/** Ignition on, engine off, car standing still, battery at its floor. Read fresh each time. */
export function stateChecks(p: Phase): Check<CarCtx>[] {
  return [
    tileCheck(p, "ignition", "Ignition is on", "Modules go quiet with the ignition off, so a write could be lost half way."),
    tileCheck(p, "engine", "Engine is off", "A running engine changes the voltage and the bus load while we write."),
    tileCheck(p, "parked", "Car is parked", "Nothing may be changed while the car could move."),
    tileCheck(p, "battery", "Battery is strong enough", "Low voltage is the usual cause of a module breaking during a write."),
  ];
}

/** Voltage read several times while the bus is made busy. A weak battery sags under load. */
export function batterySteady(p: Phase): Check<CarCtx> {
  return {
    id: `battery-steady${sfx(p)}`,
    phase: p,
    title: "Battery holds steady under load" + when(p),
    protects: "A battery that dips when the modules wake up can drop out in the middle of a write.",
    blocking: p !== "post",
    requires: [`battery${sfx(p)}`],
    async run(c): Promise<Outcome> {
      const samples: number[] = [];
      for (let i = 0; i < 5; i++) {
        samples.push(await readVolts(c));
        // Load: ask a few modules something, so the bus and the modules are busy between samples.
        for (const a of c.addresses.slice(0, 4)) await c.reader.readVinUds(a).catch(() => "");
        if (i < 4) await c.sleep(100);
      }
      const min = Math.min(...samples);
      const max = Math.max(...samples);
      const sag = (samples[0] ?? min) - min;
      const data = { samples, min, max };
      if (min < volts(c)) return { ...fail(`Dropped to ${fixed(min)} V under load. Needs ${volts(c)} V. Connect a charger.`), data };
      if (sag > LIMITS.sagVolts) return { ...fail(`Sagged ${fixed(sag)} V when the bus got busy. The battery is weak. Connect a charger.`), data };
      if (max - min > LIMITS.wanderVolts) return { ...warn(`Wandered between ${fixed(min)} and ${fixed(max)} V.`), data };
      c.facts.volts = min;
      return pass(`${fixed(min)} to ${fixed(max)} V over ${samples.length} readings`, data);
    },
  };
}

/** A charger or supply is holding the voltage. Required for high-risk jobs, advised for the rest on a real car. */
export function chargerPresent(p: Phase, risk: Risk, realCar: boolean): Check<CarCtx> {
  return {
    id: `charger${sfx(p)}`,
    phase: p,
    title: "Charger is connected" + when(p),
    protects: "A charger keeps the voltage up for the whole job, whatever the battery does.",
    blocking: risk === "high" && p !== "post",
    requires: [`battery${sfx(p)}`],
    async run(c): Promise<Outcome> {
      const v = await readVolts(c);
      if (v >= LIMITS.chargerVolts) return pass(`${fixed(v)} V. A charger or supply seems to be holding the voltage.`);
      if (risk === "high") return fail(`${fixed(v)} V. This job needs a charger or supply holding the voltage at ${LIMITS.chargerVolts} V or more.`);
      if (realCar && risk === "medium") return warn(`${fixed(v)} V. No charger seen. A short job is fine on a good battery, but a charger is safer.`);
      return pass(`${fixed(v)} V. Not needed for a short job on a good battery.`);
    },
  };
}

/** A short burst of reads to see whether frames get lost, garbled or slow. */
export function linkStable(p: Phase): Check<CarCtx> {
  return {
    id: `link${sfx(p)}`,
    phase: p,
    title: "Link to the car is steady" + when(p),
    protects: "A link that drops frames can lose a write or its answer.",
    blocking: p !== "post",
    requires: [`ignition${sfx(p)}`],
    async run(c): Promise<Outcome> {
      const probes = 8;
      const before = c.link?.snapshot();
      const t0 = c.mono();
      let direct = 0;
      for (let i = 0; i < probes; i++) {
        try {
          await readVolts(c);
        } catch {
          direct++;
        }
      }
      const avg = (c.mono() - t0) / probes;
      let lost = direct;
      let sent = probes;
      let worst = 0;
      if (c.link && before) {
        const a = c.link.snapshot();
        lost = a.timeouts - before.timeouts + (a.mismatches - before.mismatches);
        sent = Math.max(1, a.sent - before.sent);
        worst = a.worstMs;
      }
      const loss = lost / sent;
      const data = { sent, lost, avgMs: Math.round(avg), worstMs: Math.round(worst) };
      if (loss > LIMITS.lossStop) return { ...fail(`Lost ${lost} of ${sent} frames. The link is too unreliable to write over.`), data };
      if (avg > LIMITS.latencyStopMs || worst > LIMITS.latencyStopMs * 2) return { ...fail(`Answers take ${Math.round(avg)} ms. The link is too slow to write over.`), data };
      if (lost > 0) return { ...warn(`Lost ${lost} of ${sent} frames. It recovered, but check the cable.`), data };
      if (avg > LIMITS.latencyWarnMs) return { ...warn(`Answers are slow (${Math.round(avg)} ms).`), data };
      return pass(`${sent} frames, none lost, ${Math.round(avg)} ms each`, data);
    },
  };
}

/** The whole job's link record so far: any frame lost since the first look. */
export function linkSinceStart(p: Phase): Check<CarCtx> {
  return {
    id: `link-run${sfx(p)}`,
    phase: p,
    title: p === "post" ? "No frames lost during the write" : "No frames lost since the first look",
    protects: "Lost frames during a job mean the car and the tool may disagree about what happened.",
    blocking: false,
    async run(c): Promise<Outcome> {
      if (!c.link || !c.facts.linkMark) return pass("Not measured.");
      const a = c.link.snapshot();
      const m = c.facts.linkMark;
      const lost = a.timeouts - m.timeouts + (a.mismatches - m.mismatches);
      const sent = Math.max(1, a.sent - m.sent);
      if (lost === 0) return pass(`${sent} frames, none lost`);
      return warn(`${lost} of ${sent} frames were lost or garbled. The reads were asked again; nothing that changes the car was.`);
    },
  };
}

/** TesterPresent works, so the module keeps the session we opened instead of falling back. */
export function keepaliveWorks(p: Phase): Check<CarCtx> {
  return {
    id: `keepalive${sfx(p)}`,
    phase: p,
    title: "Module answers \"still here\"" + when(p),
    protects: "Without it the module drops back to its default session and refuses the write.",
    blocking: p !== "post",
    requires: [`ignition${sfx(p)}`],
    async run(c): Promise<Outcome> {
      const targets = [...new Set([c.engine, ...(c.target === undefined ? [] : [c.target])])];
      let unsupported = 0;
      for (const t of targets) {
        const r = await c.reader.transport.request(t, Uint8Array.of(0x3e, 0x00), 600);
        try {
          expectPositive(0x3e, r);
        } catch (e) {
          if (e instanceof NegativeResponse && (e.nrc === 0x11 || e.nrc === 0x12)) {
            unsupported++;
            continue;
          }
          throw e;
        }
      }
      if (unsupported === targets.length) return warn("The modules do not offer \"still here\". The session may time out between steps.");
      return pass(`${targets.length} module${targets.length === 1 ? "" : "s"} answered`);
    },
  };
}

/** How long the module keeps a session with no traffic, against how often we ask. */
export function sessionMargin(p: Phase): Check<CarCtx> {
  return {
    id: `session${sfx(p)}`,
    phase: p,
    title: "Session will not time out" + when(p),
    protects: "A module falls back to its default session after a few seconds of silence and forgets any unlock.",
    blocking: p !== "post",
    // Runs before the "still here" check, which would refresh the age we want to look at.
    requires: [`ignition${sfx(p)}`],
    async run(c): Promise<Outcome> {
      const s3 = c.s3Ms ?? LIMITS.s3Ms;
      const every = c.keepaliveMs ?? LIMITS.keepaliveMs;
      if (every * 2 > s3) return fail(`We would ask every ${every / 1000} s but the module forgets after ${s3 / 1000} s. Too little margin.`);
      const addr = c.target ?? c.engine;
      const last = c.link?.lastSeen.get(addr);
      const age = last === undefined || !c.link ? 0 : c.link.clock() - last;
      if (age > s3 - 1000) return warn(`The module was last heard ${Math.round(age / 1000)} s ago. It may have fallen back to its default session. Asked again just now.`, { data: { ageMs: Math.round(age) } });
      return pass(`Asked every ${every / 1000} s against ${s3 / 1000} s of patience`, { ageMs: Math.round(age) });
    },
  };
}

/* ------------------------------------------------------------------ identity */

/** Several modules give the same car number. Any that differ stop the job. */
export function vinAgreement(p: Phase): Check<CarCtx> {
  return {
    id: `vin${sfx(p)}`,
    phase: p,
    title: "Every module agrees on the car's number" + when(p),
    protects: "Stops a job on the wrong car, or on a car with a swapped module.",
    blocking: p !== "post",
    requires: [`ignition${sfx(p)}`],
    async run(c): Promise<Outcome> {
      const wrong = new Error("The car's number does not match from two modules. Stopping.");
      if (!c.vin) return fail(wrong.message);
      const engine = await c.reader.readVinUds(c.engine).catch(() => "");
      if (engine !== c.vin) return fail(wrong.message);
      let agree = 0;
      for (const a of c.addresses.filter((x) => x !== c.engine).slice(0, 10)) {
        const v = await c.reader.readVinUds(a).catch(() => "");
        if (v === "") continue;
        if (v !== c.vin) return fail(wrong.message, { data: { module: a } });
        agree++;
      }
      if (agree === 0) return fail(wrong.message);
      return pass(`Engine computer and ${agree} other module${agree === 1 ? "" : "s"} agree`, { modules: agree + 1 });
    },
  };
}

/** The adapter and connection are the ones this job started on. */
export function adapterSame(p: Phase): Check<CarCtx> {
  return {
    id: `adapter${sfx(p)}`,
    phase: p,
    title: "Same adapter and connection" + when(p),
    protects: "A swapped adapter or a reconnect means the earlier checks were about a different car.",
    blocking: p !== "post",
    run(c): Outcome {
      const now = c.fingerprint();
      if (c.facts.fingerprint === undefined) {
        c.facts.fingerprint = now;
        return pass("Noted");
      }
      if (now !== c.facts.fingerprint) return fail("The adapter or the connection changed during the job. Nothing was changed. Start again.");
      return pass("Unchanged");
    },
  };
}

/** Software and hardware version of the module are read. For a tested entry the software must be on its list. */
export function versionKnown(p: Phase, address: number, tested: readonly string[], needsTested: boolean): Check<CarCtx> {
  return {
    id: `version${sfx(p)}`,
    phase: p,
    title: (needsTested ? "Software version is one we tested" : "Software version is read and shown") + when(p),
    protects: "A layout tested on one software version can be wrong for another.",
    blocking: true,
    requires: [`ignition${sfx(p)}`],
    async run(c): Promise<Outcome> {
      const text = async (did: number) => {
        const raw = await c.reader.readDataByIdentifier(address, did).catch(() => undefined);
        return raw ? new TextDecoder().decode(raw).replace(/\0+$/, "").trim() : "";
      };
      const sw = await text(0xf195);
      const hw = await text(0xf191);
      const data = { sw, hw };
      if (p === "pre") c.facts.versions.set(address, { sw, hw });
      if (p === "post") {
        const was = c.facts.versions.get(address);
        if (was && (was.sw !== sw || was.hw !== hw)) return { ...fail(`The module's version changed during the write (${was.sw || "?"} to ${sw || "?"}).`), data };
        return pass(`${sw || "unknown"}, unchanged`, data);
      }
      if (!sw) return { ...fail("Could not read the module's software version, so we stop."), data };
      if (needsTested) {
        if (!tested.includes(sw)) return { ...fail(`Software ${sw} is not on the tested list. No tested entry, no write.`), data };
        return pass(hw ? `${sw}, hardware ${hw}` : `${sw}, hardware version not readable`, data);
      }
      return { ...pass(`${sw} (not on any tested list)`), data: { ...data, hwKnown: hw !== "" } };
    },
  };
}

/* ------------------------------------------------------------------ coding block */

export interface CodingCtx {
  option: CodingOption;
  address: number;
  raw: number;
  /** Rules between this setting and others. */
  dependencies: readonly Dependency[];
}

/** The block has the length the layout says and its checksum is right. */
export function blockValid(p: Phase, k: CodingCtx): Check<CarCtx> {
  return {
    id: `block${sfx(p)}`,
    phase: p,
    title: "Coding block has the right length and checksum" + when(p),
    protects: "A block that does not match its layout means the layout is wrong for this module. Writing would corrupt it.",
    blocking: true,
    requires: [`ignition${sfx(p)}`],
    async run(c): Promise<Outcome> {
      let block: Uint8Array;
      try {
        block = await c.reader.readDataByIdentifier(k.address, k.option.block.did);
      } catch (e) {
        if (e instanceof NegativeResponse && nrcPolicy(e.nrc).class === "range") return fail("The module does not have this block. The layout may be wrong for this car.");
        throw e;
      }
      if (block.length !== k.option.block.length) return fail(`The block is ${block.length} bytes, the layout says ${k.option.block.length}. Wrong variant, so we stop.`, { data: { length: block.length } });
      const i = verifyIntegrity(k.option, block);
      if (i && !i.ok) return fail("The block's checksum does not match its contents. It may already be damaged, so we stop.");
      return pass(`${block.length} bytes${i ? ", checksum good" : ", no checksum in this layout"}`);
    },
  };
}

/** The wanted value is one of the values the layout offers. */
export function valueOffered(p: Phase, k: CodingCtx): Check<CarCtx> {
  return {
    id: `offered${sfx(p)}`,
    phase: p,
    title: "Value is one of the offered options",
    protects: "A value nobody defined can do anything.",
    blocking: true,
    run(): Outcome {
      const v = k.option.values;
      if (!v || v.length === 0) return unknown("The layout lists no values, so we cannot tell what is allowed.");
      if (!v.some((x) => x.raw === k.raw)) return fail(`Value ${k.raw} is not offered. Choose one of: ${v.map((x) => x.label).join(", ")}.`);
      return pass(v.find((x) => x.raw === k.raw)?.label ?? String(k.raw));
    },
  };
}

/** Other settings this one needs, or cannot sit next to. */
export function optionDependencies(p: Phase, k: CodingCtx): Check<CarCtx> {
  return {
    id: `dependencies${sfx(p)}`,
    phase: p,
    title: "No clash with other settings",
    protects: "Some settings only work together, or break each other.",
    blocking: true,
    requires: [`block${sfx(p)}`],
    async run(c): Promise<Outcome> {
      const rules = k.dependencies.filter((d) => d.when === undefined || d.when === k.raw);
      if (rules.length === 0) return pass("No known dependencies for this option");
      for (const d of rules) {
        const block = await c.reader.readDataByIdentifier(k.address, d.did);
        const now = readField(block, d.field);
        if (d.kind === "requires" && now !== d.raw) return fail(`Needs another setting first: ${d.why}`);
        if (d.kind === "conflicts" && now === d.raw) return fail(`Clashes with another setting: ${d.why}`);
      }
      return pass(`${rules.length} rule${rules.length === 1 ? "" : "s"} checked`);
    },
  };
}

/* ------------------------------------------------------------------ vault and clock */

/** The folder for saved copies is readable, undamaged, writable and has room. */
export function vaultReady(p: Phase): Check<CarCtx> {
  return {
    id: `vault${sfx(p)}`,
    phase: p,
    title: "Backup folder is ready" + when(p),
    protects: "The saved copy is the way back. If it cannot be saved, nothing may be changed.",
    blocking: p !== "post",
    async run(c): Promise<Outcome> {
      const h = await c.vault.health();
      if (h.damaged > 0) return fail("The backup folder has a damaged file, so no new copy can be trusted. Move it out and try again.");
      if (!h.writable) return fail("The backup folder cannot be written to (read-only or missing).");
      if (h.freeBytes !== undefined) {
        const mb = Math.floor(h.freeBytes / 1048576);
        if (h.freeBytes < LIMITS.minFreeBytes) return fail(`Only ${mb} MB free on the disk. Free some space first.`);
        if (h.freeBytes < LIMITS.warnFreeBytes) return warn(`${mb} MB free on the disk. Getting low.`);
        return pass(`${mb} MB free, no damaged files`);
      }
      return pass("No damaged files. Free space not known.");
    },
  };
}

/** The clock moves like a clock: not behind the newest saved copy, and steady against the computer's own timer. */
export function clockSane(p: Phase): Check<CarCtx> {
  return {
    id: `clock${sfx(p)}`,
    phase: p,
    title: "Computer clock is steady" + when(p),
    protects: "Saved copies and the journal are ordered by time. A jumping clock makes the record misleading.",
    blocking: p !== "post",
    async run(c): Promise<Outcome> {
      const wall = c.wall();
      const mono = c.mono();
      if (c.facts.wall0 === undefined || c.facts.mono0 === undefined) {
        c.facts.wall0 = wall;
        c.facts.mono0 = mono;
        const h = await c.vault.health();
        if (h.newest && Date.parse(h.newest) - wall > LIMITS.clockBehindMs) return fail("The computer's clock is behind the newest saved copy. Fix the clock first, or the record will be out of order.");
        return pass("Noted");
      }
      const drift = wall - c.facts.wall0 - (mono - c.facts.mono0);
      if (Math.abs(drift) > LIMITS.clockSlackMs) return fail(`The computer's clock jumped by ${Math.round(Math.abs(drift) / 1000)} s during the job.`);
      return pass("Steady");
    },
  };
}

/* ------------------------------------------------------------------ before and after a change */

export const codesOf = (m: { faults: { code: string }[] }): string[] => m.faults.map((f) => f.code).sort();

/** Reads the module's codes now and keeps them for the comparison after the write. */
export function dtcSnapshot(addresses: readonly number[], name: (a: number) => string): Check<CarCtx> {
  return {
    id: "dtc-before",
    phase: "pre",
    title: "Fault codes noted before the change",
    protects: "Lets us tell codes that were already there from codes the change caused.",
    blocking: true,
    requires: ["ignition"],
    async run(c): Promise<Outcome> {
      const data: Record<string, string[]> = {};
      for (const a of addresses) {
        const m = await readModuleFaults(c.reader, a);
        if (!m.answered) return fail(`${name(a)} did not answer, so its codes cannot be noted.`);
        c.facts.faultsBefore.set(a, codesOf(m));
        c.facts.permanentBefore.set(a, m.faults.filter((f) => f.permanent).map((f) => f.code).sort());
        data[`0x${a.toString(16)}`] = codesOf(m);
      }
      const n = [...c.facts.faultsBefore.values()].reduce((s, x) => s + x.length, 0);
      return pass(`${n} code${n === 1 ? "" : "s"} noted`, data);
    },
  };
}

/** After the change: codes in the changed module are a fail (put the copy back), codes elsewhere are a warning with an offer. */
export function dtcCompare(changed: readonly number[], others: readonly number[], name: (a: number) => string, o: { clearing?: boolean } = {}): Check<CarCtx> {
  return {
    id: "dtc-after",
    phase: "post",
    title: "No new fault codes after the change",
    protects: "A new code right after a change is the earliest sign something went wrong.",
    blocking: true,
    requires: ["answering"],
    async run(c): Promise<Outcome> {
      const added: string[] = [];
      const gone: string[] = [];
      for (const a of changed) {
        const m = await readModuleFaults(c.reader, a);
        if (!m.answered) return fail(`${name(a)} did not answer after the write.`);
        const was = c.facts.faultsBefore.get(a) ?? [];
        const now = codesOf(m);
        added.push(...now.filter((x) => !was.includes(x)).map((x) => `${x} in ${name(a)}`));
        gone.push(...was.filter((x) => !now.includes(x)));
      }
      if (o.clearing) return added.length > 0 ? warn(`New code after the clear: ${added.join(", ")}.`, { data: { added } }) : pass("No new codes");
      if (added.length > 0) return fail(`New fault code after the write: ${added.join(", ")}.`, { offerRollback: true, data: { added } });
      const elsewhere: string[] = [];
      for (const a of others) {
        const was = c.facts.faultsBefore.get(a);
        if (!was) continue;
        const m = await readModuleFaults(c.reader, a);
        if (!m.answered) continue;
        elsewhere.push(...codesOf(m).filter((x) => !was.includes(x)).map((x) => `${x} in ${name(a)}`));
      }
      if (elsewhere.length > 0) return warn(`New code in another module: ${elsewhere.join(", ")}. It may be unrelated. The saved copy can be put back.`, { offerRollback: true, data: { elsewhere } });
      if (gone.length > 0) return warn(`${gone.join(", ")} no longer stored. Check that is what you expect.`, { data: { gone } });
      return pass("No new codes");
    },
  };
}

/** The module answers again after the write. A module may reset, so it is asked a few times with growing waits. */
export function answeringAfter(address: number, name: string, blocking: boolean): Check<CarCtx> {
  return {
    id: "answering",
    phase: "post",
    title: `${name} still answers`,
    protects: "A module that stops answering after a change may be stuck. Nothing else is checked until it answers.",
    blocking,
    async run(c): Promise<Outcome> {
      let wait: number = LIMITS.answerWaitMs;
      for (let i = 0; i < LIMITS.answerTries; i++) {
        try {
          const r = await c.reader.transport.request(address, Uint8Array.of(0x3e, 0x00), 600);
          expectPositive(0x3e, r);
          return pass(i === 0 ? "Answered at once" : `Answered after ${i + 1} tries (it probably reset)`);
        } catch (e) {
          if (!(e instanceof TimeoutError || e instanceof NegativeResponse)) throw e;
          if (e instanceof NegativeResponse && (e.nrc === 0x11 || e.nrc === 0x12)) return pass("Answered (does not offer \"still here\")");
          if (i < LIMITS.answerTries - 1) {
            await c.sleep(wait);
            wait *= 2;
          }
        }
      }
      return fail(`${name} did not answer after ${LIMITS.answerTries} tries. Stopped, not guessing.`);
    },
  };
}

/** The car's number is the same after the write as before. */
export function vinUnchanged(): Check<CarCtx> {
  return {
    id: "vin-after",
    phase: "post",
    title: "Car's number unchanged",
    protects: "A write must never touch the car's identity.",
    blocking: true,
    requires: ["answering"],
    async run(c): Promise<Outcome> {
      const v = await c.reader.readVinUds(c.engine);
      return v === c.vin ? pass("Same") : fail("The car's number is different after the write.");
    },
  };
}

/** Battery after the job. A warning only: the change is already done. */
export function batteryAfter(): Check<CarCtx> {
  return {
    id: "battery-after",
    phase: "post",
    title: "Battery still good after the change",
    protects: "A battery that fell during the job may have damaged a write.",
    blocking: false,
    async run(c): Promise<Outcome> {
      const v = await readVolts(c);
      if (v < volts(c)) return warn(`${fixed(v)} V after the job. Charge the battery.`);
      return pass(`${fixed(v)} V`);
    },
  };
}

/** After a clear: the permanent emissions codes are still listed. They are never hidden. */
export function emissionsKept(addresses: readonly number[], name: (a: number) => string): Check<CarCtx> {
  return {
    id: "emissions-kept",
    phase: "post",
    title: "Permanent emissions codes still listed",
    protects: "Emissions codes are never hidden. The car removes them itself.",
    blocking: false,
    async run(c): Promise<Outcome> {
      const lost: string[] = [];
      for (const a of addresses) {
        const was = c.facts.permanentBefore.get(a) ?? [];
        if (was.length === 0) continue;
        const m = await readModuleFaults(c.reader, a);
        if (!m.answered) return unknown(`${name(a)} did not answer, so we cannot say.`);
        for (const code of was) if (!m.faults.some((f) => f.code === code)) lost.push(code);
      }
      return lost.length === 0 ? pass("All still listed") : warn(`${lost.join(", ")} is no longer listed. The car should keep permanent codes. Check it.`);
    },
  };
}

export { outcomeOfError };
