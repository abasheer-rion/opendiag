/**
 * What we know about the connected car, held in memory only. Every answer carries its age, and the
 * car is only asked again when the caller says so (refresh).
 *
 * Nothing here touches the disk or the network. `exportSnapshot` hands back plain data for the one
 * case where the owner chooses to save; the VIN is left out unless they ask for it. The VIN lives
 * in a private field, so logging or JSON.stringify on this object cannot show it.
 */
import { decodeVin } from "./vin.ts";
import type { DtcDetail } from "./dtc-detail.ts";
import type { PidValue } from "./obd.ts";
import type { LinkState, LinkStats } from "./link.ts";

/** The only live values this layer asks for: a few plain engine gauges. */
export const LIVE_PIDS: readonly number[] = Object.freeze([0x04, 0x05, 0x0c, 0x0d, 0x0f, 0x11, 0x42]);
/** Samples kept per live value. */
export const LIVE_HISTORY = 120;
/** A refresh sooner than this is answered from memory, so a busy caller cannot flood the bus. */
export const MIN_REFRESH_MS = { modules: 60_000, faults: 10_000, live: 500 } as const;

export interface ConnectionInfo {
  state: LinkState | "unknown";
  stats?: LinkStats;
}

export interface ModuleSeen {
  address: number;
  name: string;
  safetyCritical: boolean;
}

export interface Identity {
  /** True once a VIN was read. The VIN itself is not in this object. */
  vinRead: boolean;
  maker: string | null;
  make: string | null;
  vehicleType: string | null;
  modelYears: number[];
  usRuleYear: number | null;
  checkDigitMatches: boolean | null;
}

export interface Sample {
  at: number;
  value: number;
}

export interface LiveSeries {
  pid: number;
  name: string;
  unit: string;
  samples: Sample[];
}

export interface Aged<T> {
  value: T;
  at: number;
  ageMs: number;
}

/** How the state reads the car on demand. Implementations must be read-only. */
export interface CarReader {
  vin(): Promise<string>;
  modules(): Promise<{ modules: ModuleSeen[]; complete: boolean }>;
  faults(address: number): Promise<DtcDetail[]>;
  live(pids: number[]): Promise<PidValue[]>;
  connection(): ConnectionInfo;
}

export interface SavedSnapshot {
  savedAt: number;
  vin?: string;
  identity: Aged<Identity> | null;
  modules: Aged<{ modules: ModuleSeen[]; complete: boolean }> | null;
  faults: { address: number; at: number; ageMs: number; value: DtcDetail[] }[];
  live: LiveSeries[];
}

function identityOf(vin: string): Identity {
  const d = decodeVin(vin);
  if (!d.ok) return { vinRead: true, maker: null, make: null, vehicleType: null, modelYears: [], usRuleYear: null, checkDigitMatches: null };
  return {
    vinRead: true,
    maker: d.maker?.manufacturer ?? null,
    make: d.maker?.make ?? null,
    vehicleType: d.maker?.vehicleType ?? null,
    modelYears: d.modelYear.candidates,
    usRuleYear: d.modelYear.usRuleYear ?? null,
    checkDigitMatches: d.checkDigit.matches,
  };
}

interface Stamped<T> {
  value: T;
  at: number;
}

export class CarState {
  #vin: string | undefined;
  #identity: Stamped<Identity> | undefined;
  #modules: Stamped<{ modules: ModuleSeen[]; complete: boolean }> | undefined;
  #faults = new Map<number, Stamped<DtcDetail[]>>();
  #live = new Map<number, LiveSeries>();
  #tail: Promise<unknown> = Promise.resolve();
  readonly #reader: CarReader | undefined;
  readonly #clock: () => number;

  constructor(opts: { reader?: CarReader; clock?: () => number } = {}) {
    this.#reader = opts.reader;
    this.#clock = opts.clock ?? Date.now;
  }

  connection(): ConnectionInfo {
    return this.#reader?.connection() ?? { state: "unknown" };
  }

  /** The VIN, for the owner's own screen. Never put it in a log or a tool result. */
  vin(): string | undefined {
    return this.#vin;
  }

  private aged<T>(s: Stamped<T>): Aged<T>;
  private aged<T>(s: Stamped<T> | undefined): Aged<T> | undefined;
  private aged<T>(s: Stamped<T> | undefined): Aged<T> | undefined {
    return s && { value: s.value, at: s.at, ageMs: Math.max(0, this.#clock() - s.at) };
  }

  private fresh(s: Stamped<unknown> | undefined, minMs: number): boolean {
    return s !== undefined && this.#clock() - s.at < minMs;
  }

  /** One read of the car at a time. */
  private read<T>(job: (r: CarReader) => Promise<T>): Promise<T> {
    const reader = this.#reader;
    if (!reader) return Promise.reject(new Error("not connected: nothing to refresh from"));
    const run = this.#tail.then(
      () => job(reader),
      () => job(reader),
    );
    this.#tail = run.catch(() => undefined);
    return run;
  }

  recordVin(vin: string): void {
    // A different VIN is a different car: nothing remembered about the last one still holds.
    if (this.#vin !== undefined && this.#vin !== vin) this.forget();
    this.#vin = vin;
    this.#identity = { value: identityOf(vin), at: this.#clock() };
  }

  /** `range` is the slice that was scanned. Left out means the whole scan. */
  recordModules(found: readonly ModuleSeen[], opts: { range?: readonly [number, number]; complete?: boolean } = {}): void {
    const [lo, hi] = opts.range ?? [0, 0xff];
    const kept = this.#modules?.value.modules.filter((m) => m.address < lo || m.address > hi) ?? [];
    const modules = [...kept, ...found].sort((a, b) => a.address - b.address);
    // The age is that of the oldest slice, so it never makes old data look new.
    const at = lo === 0 || !this.#modules ? this.#clock() : this.#modules.at;
    this.#modules = { value: { modules, complete: opts.complete ?? hi >= 0xef }, at };
  }

  recordFaults(address: number, faults: DtcDetail[]): void {
    this.#faults.set(address, { value: faults, at: this.#clock() });
  }

  recordLive(rows: readonly PidValue[]): void {
    const at = this.#clock();
    for (const r of rows) {
      const s = this.#live.get(r.pid) ?? { pid: r.pid, name: r.name, unit: r.unit, samples: [] };
      s.samples.push({ at, value: r.value });
      if (s.samples.length > LIVE_HISTORY) s.samples.shift();
      this.#live.set(r.pid, s);
    }
  }

  async identity(refresh = false): Promise<Aged<Identity> | undefined> {
    // The VIN does not change while connected, so once read it is never asked for again.
    if (refresh && !this.#identity) this.recordVin(await this.read((r) => r.vin()));
    return this.aged(this.#identity);
  }

  async modules(refresh = false): Promise<Aged<{ modules: ModuleSeen[]; complete: boolean }> | undefined> {
    if (refresh) {
      await this.read(async (r) => {
        if (this.fresh(this.#modules, MIN_REFRESH_MS.modules) && this.#modules?.value.complete) return;
        const out = await r.modules();
        this.#modules = { value: out, at: this.#clock() };
      });
    }
    return this.aged(this.#modules);
  }

  async faults(address: number, refresh = false): Promise<Aged<DtcDetail[]> | undefined> {
    if (refresh) {
      await this.read(async (r) => {
        if (!this.fresh(this.#faults.get(address), MIN_REFRESH_MS.faults)) this.recordFaults(address, await r.faults(address));
      });
    }
    return this.aged(this.#faults.get(address));
  }

  async live(pids: readonly number[], refresh = false): Promise<(Aged<number> & { pid: number; name: string; unit: string })[]> {
    for (const p of pids) if (!LIVE_PIDS.includes(p)) throw new RangeError(`value 0x${p.toString(16)} is not on the allowed list`);
    if (refresh) {
      await this.read(async (r) => {
        const stale = pids.filter((p) => {
          const last = this.#live.get(p)?.samples.at(-1);
          return !last || this.#clock() - last.at >= MIN_REFRESH_MS.live;
        });
        if (stale.length) this.recordLive(await r.live(stale));
      });
    }
    return pids.flatMap((pid) => {
      const s = this.#live.get(pid);
      const last = s?.samples.at(-1);
      return s && last ? [{ pid, name: s.name, unit: s.unit, ...this.aged({ value: last.value, at: last.at }) }] : [];
    });
  }

  history(pid: number): Sample[] {
    return [...(this.#live.get(pid)?.samples ?? [])];
  }

  /** Everything in memory, without asking the car for anything. */
  exportSnapshot(opts: { includeVin?: boolean } = {}): SavedSnapshot {
    return structuredClone({
      savedAt: this.#clock(),
      ...(opts.includeVin && this.#vin !== undefined ? { vin: this.#vin } : {}),
      identity: this.aged(this.#identity) ?? null,
      modules: this.aged(this.#modules) ?? null,
      faults: [...this.#faults].map(([address, s]) => ({ address, ...this.aged(s) })).sort((a, b) => a.address - b.address),
      live: [...this.#live.values()],
    });
  }

  toJSON(): SavedSnapshot {
    return this.exportSnapshot();
  }

  forget(): void {
    this.#vin = undefined;
    this.#identity = undefined;
    this.#modules = undefined;
    this.#faults.clear();
    this.#live.clear();
  }
}
