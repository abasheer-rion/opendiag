// The Mac app's side of DiagSource: every call goes through window.opendiag, one of a few fixed
// read-only calls. Nothing here can clear, write or change anything: there is no such call to make.
import type { AdapterInfo, ConnectArgs, DoctorResult, FoundAdapter, LinkStatus, OpenDiagApi } from "./bridge.ts";
import { plainError } from "./errors.ts";
import { faultRowFromDetail, liveText, orderFromText, summarizeOrder, vinFactsOf } from "./session.ts";
import type { FaultRow, FreezeRow, LiveRow, ModuleRow, ScanProgress, VinFact } from "./session.ts";
import type { Caps, DiagSource, OrderResult } from "./source.ts";

/** The gauges shown first, the same as the in-page simulator. */
export const LIVE_PIDS = [0x0c, 0x0d, 0x05, 0x42, 0x04, 0x11, 0x0f] as const;
/** How many addresses are asked per request, so the screen can show progress. */
export const SCAN_CHUNK = 16;
const SCAN_LAST = 0xef;

/** Thrown to the screens: the message is already one plain sentence. */
export class PlainError extends Error {}

async function plain<T>(p: Promise<T>, ctx: "connect" | "read" = "read"): Promise<T> {
  try {
    return await p;
  } catch (e) {
    throw new PlainError(plainError(e, ctx));
  }
}

export function listAdapters(api: OpenDiagApi): Promise<AdapterInfo[]> {
  return plain(api.listAdapters());
}

export function findAdapters(api: OpenDiagApi): Promise<FoundAdapter[]> {
  return plain(api.findAdapters());
}

export function runDoctor(api: OpenDiagApi, host?: string): Promise<DoctorResult> {
  return plain(api.runDoctor(host ? { host } : {}), "connect");
}

/** The one word and tone for the header. Null when there is nothing to show. */
export function linkWord(s: LinkStatus): { word: string; tone: "ok" | "bad" } | null {
  if (!s.connected || s.adapter !== "enet") return null;
  if (s.state === "ready") return { word: "Linked", tone: "ok" };
  if (s.state === "degraded") return { word: "Weak", tone: "bad" };
  if (s.state === "connecting" || s.state === "finding") return { word: "Joining", tone: "bad" };
  return { word: "Lost", tone: "bad" };
}

export async function connectDesktop(api: OpenDiagApi, args: ConnectArgs): Promise<DesktopSource> {
  const info = await plain(api.connect(args), "connect");
  const label =
    args.adapter === "enet"
      ? `ENET ${args.host ?? ""}${args.port ? ":" + args.port : ""}`
      : args.adapter === "demo"
        ? "Simulator: demo car"
        : "Simulator: basic";
  return new DesktopSource(api, label, args.adapter === "enet" ? "enet" : "bridge-sim", info.orderHint);
}

export class DesktopSource implements DiagSource {
  readonly label: string;
  private cutShort = false;
  get scanned(): string {
    return `addresses 0x00 to 0xEF were tried${this.cutShort ? ", but the scan ran out of time on some, so modules may be missing" : ""}`;
  }
  readonly kind: "bridge-sim" | "enet";
  /** Only the in-page simulator has the extra simulator screens. */
  readonly sim = undefined;
  readonly caps: Caps = { live: true, readiness: false, settings: false, backups: false };
  private readonly api: OpenDiagApi;
  private readonly hint: { target: number; did: number } | null;
  private vinCache: ReturnType<OpenDiagApi["vehicleInfo"]> | undefined;
  private orderCache: Promise<OrderResult> | undefined;
  private scanCache: Promise<ModuleRow[]> | undefined;
  private lastProgress: ScanProgress | undefined;
  /** Set when the person leaves the car. A scan still running must stop, not carry on into the next connection. */
  private closed = false;
  private readonly listeners = new Set<(p: ScanProgress) => void>();

  constructor(api: OpenDiagApi, label: string, kind: "bridge-sim" | "enet", hint: { target: number; did: number } | null) {
    this.api = api;
    this.label = label;
    this.kind = kind;
    this.hint = hint;
  }

  private info() {
    this.vinCache ??= plain(this.api.vehicleInfo());
    this.vinCache.catch(() => (this.vinCache = undefined));
    return this.vinCache;
  }

  async readVin(): Promise<string> {
    return (await this.info()).vin;
  }

  async vinFacts(): Promise<VinFact[]> {
    const d = (await this.info()).decoded;
    if (!d.ok) return vinFactsOf(d, undefined);
    const o = await this.order();
    return vinFactsOf(d, o.ok ? o.summary.chassis[0] : undefined);
  }

  order(): Promise<OrderResult> {
    this.orderCache ??= this.readOrder();
    return this.orderCache;
  }

  private async readOrder(): Promise<OrderResult> {
    if (!this.hint) {
      return { ok: false, reason: "Not read. How to ask a real car for its vehicle order is not confirmed yet, so this build does not guess." };
    }
    const r = await plain(this.api.vehicleOrder(this.hint));
    if (!r.ok) return { ok: false, reason: r.error.message };
    const vin = r.moduleVin ?? (await this.readVin());
    const { order, chassis } = orderFromText(r.text, vin);
    return { ok: true, summary: summarizeOrder(order, chassis, "Made-up order from the simulator. The real read method is unconfirmed.") };
  }

  scan(onProgress?: (p: ScanProgress) => void): Promise<ModuleRow[]> {
    if (onProgress) {
      this.listeners.add(onProgress);
      if (this.lastProgress) onProgress(this.lastProgress);
    }
    this.scanCache ??= this.runScan().catch((e: unknown) => {
      this.scanCache = undefined;
      this.lastProgress = undefined;
      throw e;
    });
    return this.scanCache;
  }

  private stopIfClosed(): void {
    if (this.closed) throw new PlainError("Disconnected. Connect again to keep reading.");
  }

  private emit(p: ScanProgress): void {
    this.lastProgress = p;
    for (const l of this.listeners) l(p);
  }

  private async runScan(): Promise<ModuleRow[]> {
    const found: { address: number; label: string; safetyCritical: boolean }[] = [];
    const total = SCAN_LAST + 1;
    this.emit({ phase: "addresses", done: 0, total, found: 0 });
    for (let lo = 0; lo <= SCAN_LAST; lo += SCAN_CHUNK) {
      this.stopIfClosed();
      const hi = Math.min(lo + SCAN_CHUNK - 1, SCAN_LAST);
      const r = await plain(this.api.scan({ range: [lo, hi] }));
      this.stopIfClosed();
      if (!r.complete) this.cutShort = true;
      for (const m of r.modules) found.push({ address: parseInt(m.address, 16), label: m.name.label, safetyCritical: m.name.safetyCritical });
      this.emit({ phase: "addresses", done: hi + 1, total, found: found.length });
    }
    const rows: ModuleRow[] = [];
    this.emit({ phase: "faults", done: 0, total: found.length, found: found.length });
    for (const m of found) {
      this.stopIfClosed();
      const row: ModuleRow = { address: m.address, name: m.label, safetyCritical: m.safetyCritical, faultCount: 0 };
      try {
        row.faultCount = (await this.api.readFaults({ target: m.address })).faults.length;
      } catch (e) {
        // A module that will not list its faults is shown as such. A lost link stops the whole scan.
        const text = plainError(e);
        if (/^Link lost|^Adapter not found|^Not connected/.test(text)) throw new PlainError(text);
        row.faultsUnreadable = true;
      }
      rows.push(row);
      this.emit({ phase: "faults", done: rows.length, total: found.length, found: found.length });
    }
    return rows;
  }

  async faults(address: number): Promise<FaultRow[]> {
    const r = await plain(this.api.readFaults({ target: address }));
    return r.faults.map((f) => faultRowFromDetail(address, f.detail));
  }

  /** The Mac app does not offer freeze frames yet. */
  async freezeFrame(): Promise<FreezeRow[]> {
    return [];
  }

  sensors() {
    return plain(this.api.listSensors());
  }

  async live(pids: readonly number[] = LIVE_PIDS): Promise<LiveRow[]> {
    const rows = await plain(this.api.readLive({ pids: [...pids] }));
    return rows.map((v) => ({ pid: v.pid, name: v.name, value: liveText(v.pid, v.value, v.unit), number: v.value }));
  }

  async disconnect(): Promise<void> {
    this.closed = true;
    this.listeners.clear();
    await this.api.disconnect().catch(() => undefined);
  }
}
