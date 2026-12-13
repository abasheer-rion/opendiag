import { Elm327Transport } from "./elm327.ts";
import type { ByteStream } from "./elm327.ts";
import { LinkLostError } from "./scan.ts";
import { TimeoutError } from "./util.ts";
import type { Bytes } from "./util.ts";
import { DEFAULT_TIMEOUT_MS } from "./transport.ts";
import type { DiagTransport } from "./transport.ts";

/**
 * Bluetooth Low Energy transport for the OBDLink CX (and other BLE ELM327/STN adapters that
 * expose a serial-style notify + write pair). The BLE library itself stays behind BleLink so
 * core has no native dependency and tests use a fake.
 *
 * UNTESTED ON REAL HARDWARE. See docs/research/sprint/rd12-ble-obdlink.md.
 */

/** OBDLink's published serial service and its two characteristics (16-bit short forms). */
export const OBDLINK_BLE = { service: "fff0", notify: "fff1", write: "fff2" } as const;

/** ATT overhead on a write: 1 byte opcode + 2 bytes handle. */
export const ATT_WRITE_OVERHEAD = 3;
/** The default ATT MTU before any exchange. Leaves 20 usable bytes. */
export const DEFAULT_ATT_MTU = 23;
/** Longest the adapter's MTU can be, per the vendor. */
export const MAX_ATT_MTU = 247;

export interface BleDevice {
  /** Identifier the link can connect to: a MAC address on Linux/Windows, a UUID on macOS. */
  id: string;
  name?: string;
  /** MAC address when the OS exposes it (macOS does not). */
  address?: string;
  rssi?: number;
}

/** What a platform BLE library must provide. Keep it this small. */
export interface BleLink {
  /** Listen for advertisements for `timeoutMs`, return each device once. */
  scan(timeoutMs: number): Promise<BleDevice[]>;
  /** Connect, find the serial characteristics, subscribe to notifications. Resolves with the ATT MTU. */
  connect(id: string): Promise<{ mtu: number }>;
  /**
   * Write one chunk and resolve when the adapter has acknowledged it (write with response).
   * The adapter does not support queued writes, so the caller never has two in flight.
   */
  write(chunk: Bytes): Promise<void>;
  /** Notifications arrive in pieces of any size. */
  onNotify(cb: (chunk: Bytes) => void): void;
  onDisconnect(cb: () => void): void;
  disconnect(): Promise<void>;
}

/** Split `data` into pieces that fit one write at this MTU. */
export function chunkForMtu(data: Bytes, mtu: number): Bytes[] {
  const size = Math.max(1, Math.min(mtu, MAX_ATT_MTU) - ATT_WRITE_OVERHEAD);
  const out: Bytes[] = [];
  for (let o = 0; o < data.length; o += size) out.push(data.subarray(o, o + size));
  return out;
}

function normAddr(s: string): string {
  return s.toLowerCase().replace(/[^0-9a-f]/g, "");
}

/**
 * Pick one device from a scan by address, exact name, or a unique name fragment.
 * Throws when nothing matches or more than one could.
 */
export function resolveBleDevice(devices: BleDevice[], query: string): BleDevice {
  const q = query.trim();
  if (!q) throw new Error("no BLE device name or address given");
  const qa = normAddr(q);
  const byId = devices.filter((d) => d.id.toLowerCase() === q.toLowerCase() || (qa.length >= 12 && (normAddr(d.id) === qa || normAddr(d.address ?? "") === qa)));
  if (byId.length === 1) return byId[0] as BleDevice;
  const lq = q.toLowerCase();
  const exact = devices.filter((d) => d.name?.toLowerCase() === lq);
  if (exact.length === 1) return exact[0] as BleDevice;
  const hits = exact.length > 1 ? exact : devices.filter((d) => d.name?.toLowerCase().includes(lq));
  if (hits.length === 1) return hits[0] as BleDevice;
  if (hits.length === 0) throw new Error(`no BLE device matching "${q}" was found nearby`);
  throw new Error(`"${q}" matches ${hits.length} devices (${hits.map((d) => d.address ?? d.id).join(", ")}); use the address`);
}

/**
 * ByteStream over a connected BleLink. Outgoing text is cut to MTU-sized chunks and written one
 * at a time, each waiting for the previous acknowledgement. Incoming notifications are passed on
 * as they come; the ELM327 layer joins them up to the ">" prompt.
 */
export class BleStream implements ByteStream {
  private link: BleLink;
  private mtu: number;
  private dataCb: (c: string) => void = () => {};
  private closeCbs: Array<() => void> = [];
  private chain: Promise<void> = Promise.resolve();
  private _lost = false;
  /** Why the link went away, once it has. */
  lostReason = "";

  constructor(link: BleLink, mtu: number) {
    this.link = link;
    this.mtu = mtu;
    link.onNotify((b) => {
      if (!this._lost) this.dataCb(String.fromCharCode(...b));
    });
    link.onDisconnect(() => this.lose("Bluetooth link disconnected"));
  }

  get lost(): boolean {
    return this._lost;
  }

  onData(cb: (chunk: string) => void): void {
    this.dataCb = cb;
  }

  onClose(cb: () => void): void {
    this.closeCbs.push(cb);
  }

  write(data: string): void {
    if (this._lost) return;
    const bytes = Uint8Array.from(data, (c) => c.charCodeAt(0) & 0xff);
    for (const piece of chunkForMtu(bytes, this.mtu)) {
      this.chain = this.chain.then(async () => {
        if (this._lost) return;
        try {
          await this.link.write(piece);
        } catch (e) {
          this.lose(`Bluetooth write failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      });
    }
  }

  close(): void {
    if (this._lost) return;
    this._lost = true;
    this.lostReason = "closed";
    void this.link.disconnect().catch(() => undefined);
  }

  private lose(reason: string): void {
    if (this._lost) return;
    this._lost = true;
    this.lostReason = reason;
    void this.link.disconnect().catch(() => undefined);
    for (const cb of this.closeCbs) cb();
  }
}

export interface BleTransportOptions {
  link: BleLink;
  /** Device name, name fragment, or address. */
  device: string;
  scanMs?: number;
}

/** ELM327/STN over BLE. Same commands and read-only rules as the WiFi adapter. */
export class BleTransport implements DiagTransport {
  readonly name: string;
  private opts: BleTransportOptions;
  private stream: BleStream | undefined;
  private elm: Elm327Transport | undefined;

  constructor(opts: BleTransportOptions) {
    this.opts = opts;
    this.name = `ble:${opts.device}`;
  }

  get banner(): string {
    return this.elm?.banner ?? "";
  }

  async open(): Promise<void> {
    const { link } = this.opts;
    const devices = await link.scan(this.opts.scanMs ?? 5000);
    const dev = resolveBleDevice(devices, this.opts.device);
    const { mtu } = await link.connect(dev.id);
    this.stream = new BleStream(link, mtu);
    this.elm = new Elm327Transport(this.stream);
    try {
      await this.elm.open();
    } catch (e) {
      throw this.wrap(e, () => this.stream?.close());
    }
  }

  async close(): Promise<void> {
    await this.elm?.close();
  }

  async request(target: number, data: Bytes, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Bytes> {
    if (!this.elm || !this.stream) throw new Error("BLE transport is not open");
    if (this.stream.lost && this.stream.lostReason !== "closed") throw new LinkLostError(this.stream.lostReason);
    try {
      return await this.elm.request(target, data, timeoutMs);
    } catch (e) {
      throw this.wrap(e);
    }
  }

  /** A failure while the link is gone is a lost link, whatever the ELM layer called it. */
  private wrap(e: unknown, cleanup?: () => void): unknown {
    cleanup?.();
    const s = this.stream;
    if (s?.lost && s.lostReason !== "closed") return new LinkLostError(s.lostReason);
    return e instanceof TimeoutError || e instanceof Error ? e : new Error(String(e));
  }
}
