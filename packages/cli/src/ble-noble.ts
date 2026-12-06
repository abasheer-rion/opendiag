// The only file that touches a real BLE library. UNTESTED ON REAL HARDWARE: the tests drive it
// with a fake noble object. @stoprocent/noble is an optional dependency of this package.
import { DEFAULT_ATT_MTU, OBDLINK_BLE } from "../../core/src/index.ts";
import type { BleDevice, BleLink } from "../../core/src/index.ts";

/** The slice of the noble API this binding uses. */
export interface NobleChar {
  uuid: string;
  properties?: string[];
  subscribeAsync(): Promise<void>;
  writeAsync(data: Buffer, withoutResponse: boolean): Promise<void>;
  on(ev: "data", cb: (d: Buffer) => void): void;
}
export interface NoblePeripheral {
  id: string;
  address?: string;
  mtu?: number | null;
  rssi?: number;
  advertisement?: { localName?: string };
  connectAsync(): Promise<void>;
  disconnectAsync(): Promise<void>;
  discoverSomeServicesAndCharacteristicsAsync(services: string[], chars: string[]): Promise<{ characteristics: NobleChar[] }>;
  once(ev: "disconnect", cb: () => void): void;
}
export interface Noble {
  state?: string;
  on(ev: "discover", cb: (p: NoblePeripheral) => void): void;
  removeListener(ev: "discover", cb: (p: NoblePeripheral) => void): void;
  waitForPoweredOnAsync?(timeoutMs?: number): Promise<void>;
  startScanningAsync(services?: string[], allowDuplicates?: boolean): Promise<void>;
  stopScanningAsync(): Promise<void>;
}

const MODULE = "@stoprocent/noble";

/** Load the optional library, with a plain message when it is not installed. */
export async function loadNoble(importer: (name: string) => Promise<unknown> = (n) => import(n)): Promise<Noble> {
  let mod: unknown;
  try {
    mod = await importer(MODULE);
  } catch {
    throw new Error(`Bluetooth needs the optional package ${MODULE}. Install it with: pnpm install (in a checkout) and make sure it built for your platform.`);
  }
  const m = mod as { default?: unknown } & Record<string, unknown>;
  const n = (m.default ?? m) as Noble;
  if (typeof n.startScanningAsync !== "function") throw new Error(`${MODULE} loaded but does not look like noble`);
  return n;
}

export function createNobleLink(noble: Noble): BleLink {
  const found = new Map<string, NoblePeripheral>();
  let conn: NoblePeripheral | undefined;
  let writeChar: NobleChar | undefined;
  let notifyCb: (b: Uint8Array) => void = () => {};
  let discCb: () => void = () => {};

  return {
    async scan(timeoutMs) {
      await (noble.waitForPoweredOnAsync?.(10_000) ?? Promise.resolve());
      const onFound = (p: NoblePeripheral) => void found.set(p.id, p);
      noble.on("discover", onFound);
      try {
        await noble.startScanningAsync([], false);
        await new Promise((r) => setTimeout(r, timeoutMs));
      } finally {
        noble.removeListener("discover", onFound);
        await noble.stopScanningAsync().catch(() => undefined);
      }
      return [...found.values()].map((p): BleDevice => ({
        id: p.id,
        ...(p.advertisement?.localName ? { name: p.advertisement.localName } : {}),
        ...(p.address ? { address: p.address } : {}),
        ...(p.rssi !== undefined ? { rssi: p.rssi } : {}),
      }));
    },

    async connect(id) {
      const p = found.get(id);
      if (!p) throw new Error("device was not seen in the last scan");
      await p.connectAsync();
      conn = p;
      p.once("disconnect", () => discCb());
      const { characteristics } = await p.discoverSomeServicesAndCharacteristicsAsync([OBDLINK_BLE.service], [OBDLINK_BLE.notify, OBDLINK_BLE.write]);
      const norm = (u: string) => u.toLowerCase().replace(/-/g, "").replace(/^0000([0-9a-f]{4})00001000800000805f9b34fb$/, "$1");
      const nc = characteristics.find((c) => norm(c.uuid) === OBDLINK_BLE.notify);
      const wc = characteristics.find((c) => norm(c.uuid) === OBDLINK_BLE.write);
      if (!nc || !wc) {
        await p.disconnectAsync().catch(() => undefined);
        throw new Error("device does not expose the FFF1/FFF2 serial characteristics");
      }
      nc.on("data", (d) => notifyCb(new Uint8Array(d)));
      // Subscribing is also what prompts the OS to pair, per the vendor notes.
      await nc.subscribeAsync();
      writeChar = wc;
      return { mtu: p.mtu && p.mtu > 0 ? p.mtu : DEFAULT_ATT_MTU };
    },

    async write(chunk) {
      if (!writeChar) throw new Error("not connected");
      // With response: the adapter allows one write in flight, and the acknowledgement is the pacing.
      await writeChar.writeAsync(Buffer.from(chunk), false);
    },

    onNotify: (cb) => void (notifyCb = cb),
    onDisconnect: (cb) => void (discCb = cb),
    async disconnect() {
      await conn?.disconnectAsync();
    },
  };
}

export async function nobleLink(): Promise<BleLink> {
  return createNobleLink(await loadNoble());
}
