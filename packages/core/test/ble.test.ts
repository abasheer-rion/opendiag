// Fake BLE link only. No radio, no car. Real-device behaviour is untested (see docs/research/sprint/rd12-ble-obdlink.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BleTransport,
  DiagClient,
  LinkLostError,
  SimElm,
  TimeoutError,
  WriteBlockedError,
  chunkForMtu,
  demoVehicle,
  readOnly,
  resolveBleDevice,
} from "../src/index.ts";
import type { BleDevice, BleLink, Bytes } from "../src/index.ts";

const VIN = "WBA00000000000001";

/** Fake adapter: an ELM emulator behind a BLE-shaped link that enforces the vendor's rules. */
class FakeLink implements BleLink {
  mtu: number;
  /** Replies are cut into notifications of this many bytes. */
  notifySize: number;
  devices: BleDevice[];
  writes: Bytes[] = [];
  inFlight = 0;
  violations: string[] = [];
  silent = false;
  failWritesAfter = Infinity;
  connected = false;
  private elm = new SimElm(demoVehicle());
  private notifyCb: (b: Bytes) => void = () => {};
  private discCb: () => void = () => {};

  constructor(opts: { mtu?: number; notifySize?: number; devices?: BleDevice[] } = {}) {
    this.mtu = opts.mtu ?? 23;
    this.notifySize = opts.notifySize ?? 20;
    this.devices = opts.devices ?? [{ id: "AA:BB:CC:DD:EE:01", name: "OBDLink CX", address: "AA:BB:CC:DD:EE:01", rssi: -60 }];
    this.elm.onData((s) => {
      if (this.silent) return;
      const b = Uint8Array.from(s, (c) => c.charCodeAt(0));
      for (let o = 0; o < b.length; o += this.notifySize) {
        const piece = b.slice(o, o + this.notifySize);
        setImmediate(() => this.notifyCb(piece));
      }
    });
  }
  async scan(): Promise<BleDevice[]> {
    return this.devices;
  }
  async connect(): Promise<{ mtu: number }> {
    this.connected = true;
    return { mtu: this.mtu };
  }
  async write(chunk: Bytes): Promise<void> {
    if (++this.inFlight > 1) this.violations.push("queued write");
    if (chunk.length > this.mtu - 3) this.violations.push(`chunk ${chunk.length} > ${this.mtu - 3}`);
    this.writes.push(chunk);
    await new Promise((r) => setImmediate(r));
    this.inFlight--;
    if (this.writes.length > this.failWritesAfter) throw new Error("GATT error");
    this.elm.write(String.fromCharCode(...chunk));
  }
  onNotify(cb: (b: Bytes) => void): void {
    this.notifyCb = cb;
  }
  onDisconnect(cb: () => void): void {
    this.discCb = cb;
  }
  async disconnect(): Promise<void> {
    this.connected = false;
  }
  drop(): void {
    this.connected = false;
    this.discCb();
  }
}

const VIN_REQ = Uint8Array.from([0x09, 0x02]);

test("chunkForMtu: 20 bytes at the default MTU, whole at 247", () => {
  const data = new Uint8Array(45).map((_, i) => i);
  assert.deepEqual(chunkForMtu(data, 23).map((c) => c.length), [20, 20, 5]);
  assert.deepEqual(chunkForMtu(data, 247).map((c) => c.length), [45]);
  assert.deepEqual(chunkForMtu(new Uint8Array(0), 23), []);
  assert.equal(chunkForMtu(new Uint8Array(3), 1).length, 3);
  assert.deepEqual(chunkForMtu(new Uint8Array(500), 512).map((c) => c.length), [244, 244, 12]);
  assert.deepEqual(Buffer.concat(chunkForMtu(data, 23)), Buffer.from(data));
});

test("BLE: init, multi-line VIN and DTCs through 7-byte notification fragments", async () => {
  const link = new FakeLink({ notifySize: 7 });
  const t = new BleTransport({ link, device: "OBDLink" });
  await t.open();
  assert.match(t.banner, /ELM327/);
  const c = new DiagClient(t);
  assert.equal(await c.readVinObd(0x7e0), VIN);
  assert.deepEqual((await c.readObdDtcs(0x7e0)).stored, ["P0301", "P0171"]);
  assert.deepEqual(link.violations, []);
  await t.close();
  assert.equal(link.connected, false);
});

test("BLE: one-byte notifications still reassemble, prompt split from its reply", async () => {
  const link = new FakeLink({ notifySize: 1 });
  const t = new BleTransport({ link, device: "AA:BB:CC:DD:EE:01" });
  await t.open();
  assert.equal(await new DiagClient(t).readVinObd(0x7e0), VIN);
  await t.close();
});

test("BLE: writes stay in order, within the MTU, one in flight", async () => {
  const link = new FakeLink({ mtu: 23 });
  const t = new BleTransport({ link, device: "OBDLink" });
  await t.open();
  const before = link.writes.length;
  await t.request(0x7e0, VIN_REQ);
  assert.ok(link.writes.slice(before).every((w) => w.length <= 20));
  assert.ok(Buffer.concat(link.writes).toString("latin1").endsWith("0902\r"));
  assert.deepEqual(link.violations, []);
  await t.close();
});

test("BLE: a tiny MTU splits every command into many writes", async () => {
  const link = new FakeLink({ mtu: 8 }); // 5 usable bytes
  const t = new BleTransport({ link, device: "OBDLink" });
  await t.open();
  assert.equal(await new DiagClient(t).readVinObd(0x7e0), VIN);
  assert.ok(link.writes.length > 10);
  assert.ok(link.writes.every((w) => w.length <= 5));
  assert.deepEqual(link.violations, []);
  await t.close();
});

test("BLE: adapter that never answers times out", async () => {
  const link = new FakeLink();
  const t = new BleTransport({ link, device: "OBDLink" });
  await t.open();
  await t.request(0x7e0, VIN_REQ); // sets the header so only the request itself can time out
  link.silent = true;
  await assert.rejects(() => t.request(0x7e0, VIN_REQ, 50), TimeoutError);
  await t.close();
});

test("BLE: NO DATA from the car is a timeout, not a lost link", async () => {
  const t = new BleTransport({ link: new FakeLink(), device: "OBDLink" });
  await t.open();
  await assert.rejects(() => t.request(0x7e1, VIN_REQ), TimeoutError);
  await t.close();
});

test("BLE: disconnect mid-request gives LinkLostError, and later requests fail at once", async () => {
  const link = new FakeLink();
  const t = new BleTransport({ link, device: "OBDLink" });
  await t.open();
  link.silent = true;
  const p = t.request(0x7e0, VIN_REQ, 5000);
  setTimeout(() => link.drop(), 10);
  await assert.rejects(() => p, LinkLostError);
  const start = Date.now();
  await assert.rejects(() => t.request(0x7e0, VIN_REQ, 5000), LinkLostError);
  assert.ok(Date.now() - start < 500);
});

test("BLE: a failed write is a lost link", async () => {
  const link = new FakeLink();
  const t = new BleTransport({ link, device: "OBDLink" });
  await t.open();
  link.failWritesAfter = link.writes.length;
  await assert.rejects(() => t.request(0x7e0, VIN_REQ, 5000), LinkLostError);
});

test("BLE: read-only guard still blocks writes before anything is sent", async () => {
  const link = new FakeLink();
  const t = readOnly(new BleTransport({ link, device: "OBDLink" }));
  await t.open();
  const n = link.writes.length;
  assert.throws(() => t.request(0x7e0, Uint8Array.from([0x14, 0xff, 0xff, 0xff])), WriteBlockedError);
  assert.throws(() => t.request(0x7e0, Uint8Array.from([0x04])), WriteBlockedError);
  assert.equal(link.writes.length, n);
  await t.close();
});

test("BLE: no matching device, and ambiguous names, are refused before connecting", async () => {
  const none = new FakeLink({ devices: [] });
  await assert.rejects(() => new BleTransport({ link: none, device: "OBDLink" }).open(), /no BLE device matching/);
  assert.equal(none.connected, false);
  const two = new FakeLink({ devices: [{ id: "a", name: "OBDLink CX" }, { id: "b", name: "OBDLink MX" }] });
  await assert.rejects(() => new BleTransport({ link: two, device: "OBDLink" }).open(), /matches 2 devices/);
  assert.equal(two.connected, false);
});

test("resolveBleDevice: address in any case or separator, exact name, unique fragment", () => {
  const d: BleDevice[] = [
    { id: "11111111-2222-3333-4444-555555555555", name: "OBDLink CX" },
    { id: "aa:bb:cc:dd:ee:02", name: "Speaker", address: "aa:bb:cc:dd:ee:02" },
  ];
  assert.equal(resolveBleDevice(d, "AA-BB-CC-DD-EE-02").name, "Speaker");
  assert.equal(resolveBleDevice(d, "obdlink cx").name, "OBDLink CX");
  assert.equal(resolveBleDevice(d, "11111111-2222-3333-4444-555555555555").name, "OBDLink CX");
  assert.equal(resolveBleDevice(d, "speak").id, "aa:bb:cc:dd:ee:02");
  assert.throws(() => resolveBleDevice(d, ""), /no BLE device/);
});
