import { TimeoutError } from "./util.ts";
import type { DiagClient } from "./client.ts";

/**
 * Module scan: which addresses are pinged, how long it can take, and how it stops.
 * Every ping is UDS TesterPresent (0x3E 0x00), one at a time.
 *
 * ENET/HSFZ addresses are one byte. These are never sent (checked 2026-12-05; the pages are
 * cited for facts only, restated in our words, no code or data copied):
 *
 * - 0xF4, the tester's own address on ENET. Confidence: medium-high (three sources).
 *     https://quantexlab.com/en/develop/elm327_hsfz.html (vendor documentation page)
 *     https://scapy.readthedocs.io/en/latest/api/scapy.contrib.automotive.bmw.hsfz.html (open-source project docs)
 *     https://uholeschak.github.io/ediabaslib/docs/EdiabasLib.config_file.html (GPL-3.0 project docs)
 * - 0xF1, the tester address on the CAN route. Confidence: medium (two community pages).
 *     https://thesecretingredient.neocities.org/bmw (hobbyist page)
 *     https://www.projectgus.com/2022/06/bmw-f-series-gear-selector-part-two-breakthrough/ (blog)
 * - 0xDF, the "all modules" broadcast. Confidence: low to medium. The projectgus.com page above
 *     says it for the CAN route; that HSFZ treats it the same way is our inference.
 * - The rest of 0xF0 to 0xFF. Confidence: low. No page we read assigns each of these. We treat the
 *     whole block as reserved for testers because the only cost is a possibly missed module.
 *
 * Not known: whether any address in 0x00 to 0xEF is also a group address. Nothing we read says so.
 * These are one-byte HSFZ rules only. ELM327 CAN ids and two-byte DoIP addresses are not filtered.
 */
export const ENET_EXCLUDED: ReadonlySet<number> = new Set([0xdf, ...Array.from({ length: 16 }, (_, i) => 0xf0 + i)]);
export const ENET_FULL_RANGE: readonly [number, number] = [0x00, 0xef];
/** The range used before 2026-12-05, and still the default for adapters that are not ENET. */
export const QUICK_RANGE: readonly [number, number] = [0x10, 0x7f];
export const PING_TIMEOUT_MS = 300;

export interface ScanPlan {
  range: [number, number];
  addresses: number[];
  /** Addresses inside the range that will not be sent. */
  skipped: number[];
}

/** "enet" means one-byte HSFZ addressing (the simulator stands in for it). */
export function scanPlan(scheme: "enet" | "other", opts: { range?: readonly [number, number] | undefined; quick?: boolean } = {}): ScanPlan {
  if (opts.range && opts.quick) throw new RangeError("use --range or --quick, not both");
  const [lo, hi] = opts.range ?? (opts.quick || scheme === "other" ? QUICK_RANGE : ENET_FULL_RANGE);
  const max = scheme === "enet" ? 0xff : 0x1fffffff;
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 0 || hi > max || lo > hi || hi - lo > 0xffff) {
    throw new RangeError("bad scan range (give LOW-HIGH, for example 0x10-0x7f)");
  }
  const addresses: number[] = [];
  const skipped: number[] = [];
  for (let a = lo; a <= hi; a++) (scheme === "enet" && ENET_EXCLUDED.has(a) ? skipped : addresses).push(a);
  if (addresses.length === 0) throw new RangeError("every address in that range is excluded");
  return { range: [lo, hi], addresses, skipped };
}

const CHECK_EVERY = 32;
const CHECK_TIMEOUT_MS = 1000;
/** Pings one link check may send before it gives up. */
const CHECK_TRIES = 4;

/**
 * Longest a scan can take and still finish: every address silent, plus every link check waiting
 * out all its tries. A module that keeps answering "response pending" can still stretch it.
 */
export const worstCaseScanMs = (count: number, timeoutMs = PING_TIMEOUT_MS): number =>
  count * timeoutMs + Math.ceil(count / CHECK_EVERY) * CHECK_TRIES * Math.max(timeoutMs, CHECK_TIMEOUT_MS);

export function formatDuration(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

export class LinkLostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinkLostError";
  }
}

export interface ScanOptions {
  timeoutMs?: number;
  /** After this many silent addresses in a row, check that a module which answered still does. */
  checkEvery?: number;
  /** Modules already known to answer, used for the link check before anything has answered here. */
  knownAlive?: readonly number[];
  clock?: () => number;
  /** Return true to end the scan early (time budget). */
  shouldStop?: () => boolean;
  onPing?: (address: number, ms: number, answered: boolean, done: number, total: number) => void;
}

export interface ScanOutcome {
  alive: number[];
  /** False when shouldStop ended the scan before the last address. */
  complete: boolean;
}

/**
 * Ping each address once. A silent address is never a module. If modules that answered earlier go
 * quiet, the link is treated as lost and LinkLostError is thrown. A closed connection throws from
 * the transport. With no module known or seen to answer, a silently dead link just finds nothing.
 */
export async function scanModules(client: DiagClient, addresses: readonly number[], opts: ScanOptions = {}): Promise<ScanOutcome> {
  const timeoutMs = opts.timeoutMs ?? PING_TIMEOUT_MS;
  const checkEvery = opts.checkEvery ?? CHECK_EVERY;
  const clock = opts.clock ?? (() => performance.now());
  const alive: number[] = [];
  let silent = 0;

  const checkLink = async (): Promise<void> => {
    silent = 0;
    const pool = alive.length > 0 ? alive : (opts.knownAlive ?? []);
    if (pool.length === 0) return;
    // The newest responder (tried twice) and the two first ones.
    const newest = pool[pool.length - 1] as number;
    for (const a of [newest, newest, ...pool.slice(0, 2)].slice(0, CHECK_TRIES)) {
      if ((await client.scanUds([a], Math.max(timeoutMs, CHECK_TIMEOUT_MS))).length > 0) return;
    }
    throw new LinkLostError("connection lost: modules that answered before are now silent; scan stopped");
  };

  for (let i = 0; i < addresses.length; i++) {
    if (opts.shouldStop?.()) return { alive, complete: false };
    const a = addresses[i] as number;
    const t0 = clock();
    const answered = (await client.scanUds([a], timeoutMs)).length > 0;
    opts.onPing?.(a, Math.round(clock() - t0), answered, i + 1, addresses.length);
    if (answered) {
      alive.push(a);
      silent = 0;
    } else if (++silent >= checkEvery) await checkLink();
  }
  if (silent > 0) await checkLink();
  return { alive, complete: true };
}
