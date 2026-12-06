// Fake noble object and fake link only. Nothing here touches a radio.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bleScanCommand, sortDevices } from "../src/ble-cmd.ts";
import { createNobleLink, loadNoble } from "../src/ble-noble.ts";
import type { Noble, NobleChar, NoblePeripheral } from "../src/ble-noble.ts";
import type { BleLink } from "../../core/src/index.ts";

test("sortDevices: adapter-looking names first, then by signal", () => {
  const s = sortDevices([{ id: "1", rssi: -30 }, { id: "2", name: "TV", rssi: -40 }, { id: "3", name: "OBDLink CX", rssi: -80 }]);
  assert.deepEqual(s.map((d) => d.id), ["3", "2", "1"]);
});

test("ble-scan: lists devices, connects to nothing", async () => {
  let connected = false;
  const link: BleLink = {
    scan: async () => [{ id: "u1", name: "OBDLink CX", rssi: -55 }],
    connect: async () => ((connected = true), { mtu: 23 }),
    write: async () => {},
    onNotify: () => {},
    onDisconnect: () => {},
    disconnect: async () => {},
  };
  const lines: string[] = [];
  assert.equal(await bleScanCommand({ link, json: false, log: (l) => lines.push(l) }), 0);
  assert.match(lines[0] ?? "", /OBDLink CX {2}u1 {2}-55 dBm/);
  assert.equal(connected, false);
  const j: string[] = [];
  await bleScanCommand({ link, json: true, log: (l) => j.push(l) });
  assert.equal((JSON.parse(j.join("")) as unknown[]).length, 1);
});

function fakeNoble() {
  const sent: Buffer[] = [];
  let dataCb: (d: Buffer) => void = () => {};
  let discoverCb: (p: NoblePeripheral) => void = () => {};
  let discCb: () => void = () => {};
  const mk = (uuid: string): NobleChar => ({
    uuid,
    subscribeAsync: async () => {},
    writeAsync: async (d, withoutResponse) => {
      assert.equal(withoutResponse, false);
      sent.push(d);
    },
    on: (_e, cb) => void (dataCb = cb),
  });
  const peripheral: NoblePeripheral = {
    id: "p1",
    address: "aa:bb:cc:dd:ee:ff",
    mtu: 185,
    rssi: -50,
    advertisement: { localName: "OBDLink CX" },
    connectAsync: async () => {},
    disconnectAsync: async () => {},
    discoverSomeServicesAndCharacteristicsAsync: async () => ({ characteristics: [mk("fff1"), mk("0000fff2-0000-1000-8000-00805f9b34fb")] }),
    once: (_e, cb) => void (discCb = cb),
  };
  const noble: Noble = {
    on: (_e, cb) => void (discoverCb = cb),
    removeListener: () => {},
    // Deliver inside the call, not on a timer: a timer races the short scan window when the machine is busy.
    startScanningAsync: async () => discoverCb(peripheral),
    stopScanningAsync: async () => {},
  };
  return { noble, sent, push: (b: Buffer) => dataCb(b), drop: () => discCb() };
}

test("noble binding: scan, connect, write with response, notify, disconnect", async () => {
  const f = fakeNoble();
  const link = createNobleLink(f.noble);
  const devs = await link.scan(5);
  assert.deepEqual(devs, [{ id: "p1", name: "OBDLink CX", address: "aa:bb:cc:dd:ee:ff", rssi: -50 }]);
  assert.deepEqual(await link.connect("p1"), { mtu: 185 });
  const got: number[] = [];
  link.onNotify((b) => got.push(...b));
  f.push(Buffer.from("OK\r>"));
  assert.equal(String.fromCharCode(...got), "OK\r>");
  await link.write(Uint8Array.from([0x41, 0x54]));
  assert.equal(f.sent[0]?.toString(), "AT");
  let lost = false;
  link.onDisconnect(() => (lost = true));
  f.drop();
  assert.equal(lost, true);
});

test("noble binding: refuses a device it did not scan, and a missing library says so", async () => {
  const link = createNobleLink(fakeNoble().noble);
  await assert.rejects(() => link.connect("nope"), /not seen/);
  await assert.rejects(() => loadNoble(async () => Promise.reject(new Error("MODULE_NOT_FOUND"))), /optional package/);
});
