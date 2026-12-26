import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EnetLink, SimTransport, STRICT_POLICY, makeAnomaly } from "../../core/src/index.ts";
import type { Anomaly, Bytes } from "../../core/src/index.ts";
import { proCar } from "../../core/src/pro/index.ts";
import { PRO_CHANNELS, parseConnect, IpcRejected } from "../src/pro/contract.ts";
import { ProSession } from "../src/pro/session.ts";
import { readCapped, refusedPlace } from "../src/pro/history-disk.ts";

const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "pro-linksec-"));
  dirs.push(d);
  return d;
};
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const carWith = (vin?: string) => {
  const pc = proCar();
  if (vin) pc.car.ecus.get(0x12)!.cfg.vin = vin;
  return pc;
};
const NO_LOOK = async () => undefined;

test("[SR-120] a public address is turned away by the session and nothing is opened", async () => {
  let opened = 0;
  const s = new ProSession(tmp(), { openCar: () => (opened++, new SimTransport(carWith().car)) });
  for (const host of ["8.8.8.8", "93.184.216.34", "172.32.0.1"]) await assert.rejects(s.connect("enet", host), /not on your local network/);
  await assert.rejects(s.connect("enet", "example.com"), /number address/);
  assert.equal(opened, 0);
  assert.equal(s.status().security?.items.find((i) => i.id === "address")?.light, "red");
});

test("[SR-120] the shipped policy: no loopback, only adapter ports, and the connection is tied to the one matching network", async () => {
  const seen: { host: string; local?: string; policy?: unknown }[] = [];
  const en5 = { name: "en5", address: "169.254.10.2", netmask: "255.255.0.0" };
  const mk = (ifaces = [en5]) => new ProSession(tmp(), { security: { policy: STRICT_POLICY, interfaces: () => ifaces, identify: NO_LOOK }, openCar: (host, _p, o) => (seen.push({ host, ...(o?.localAddress ? { local: o.localAddress } : {}), policy: o?.policy }), new SimTransport(carWith().car)) });
  await assert.rejects(mk().connect("enet", "127.0.0.1"), /this computer itself/);
  await assert.rejects(mk().connect("enet", "169.254.1.1", 6802), /port 6802/);
  await assert.rejects(mk([]).connect("enet", "169.254.1.1"), /none of this Mac's networks/);
  await assert.rejects(mk([en5, { name: "en6", address: "169.254.20.9", netmask: "255.255.0.0" }]).connect("enet", "169.254.1.1"), /more than one/);
  assert.equal(seen.length, 0);
  const ok = mk();
  await ok.connect("enet", "169.254.1.1");
  assert.deepEqual(seen.map((x) => [x.host, x.local, x.policy]), [["169.254.1.1", "169.254.10.2", STRICT_POLICY]]);
  assert.match(ok.status().security?.items.find((i) => i.id === "address")?.text ?? "", /en5/);
  assert.equal(ok.status().security?.items.find((i) => i.id === "link")?.light, "green");
  // A private network address is a yellow warning with the advice, not a refusal.
  const wifi = mk([{ name: "en0", address: "192.168.1.5", netmask: "255.255.255.0" }]);
  await wifi.connect("enet", "192.168.1.77");
  const link = wifi.status().security?.items.find((i) => i.id === "link");
  assert.equal(link?.light, "yellow");
  assert.match(link?.text ?? "", /cable/);
  // The owner may name the network.
  const two = mk([en5, { name: "en6", address: "169.254.20.9", netmask: "255.255.0.0" }]);
  await two.connect("enet", "169.254.1.1", undefined, { iface: "169.254.20.9" });
  assert.equal(seen.at(-1)?.local, "169.254.20.9");
});

test("[SR-120] the connect call takes an own-network address and the owner's yes, nothing else new", () => {
  const ok = { adapter: "enet", host: "169.254.1.1" };
  assert.deepEqual(parseConnect({ ...ok, iface: "169.254.10.2", acceptNewDevice: true }).opts, { iface: "169.254.10.2", acceptNewDevice: true });
  for (const bad of [{ ...ok, iface: "8.8.8.8" }, { ...ok, iface: "example.com" }, { ...ok, iface: 5 }, { ...ok, acceptNewDevice: false }, { ...ok, acceptNewDevice: "yes" }, { ...ok, host: "8.8.8.8" }, { adapter: "sim", acceptNewDevice: true }, { adapter: "sim", iface: "169.254.1.1" }]) {
    assert.throws(() => parseConnect(bad), IpcRejected, JSON.stringify(bad));
  }
  assert.ok(Object.values(PRO_CHANNELS).every((c) => !/identity|pin|trust/i.test(c)), "the owner's yes travels inside connect, so there is no separate channel to call");
});

test("[SR-121] a different car or adapter on a known address is turned away until the owner says yes, and nothing is sent to any module", async () => {
  const dir = tmp();
  let car = carWith();
  let frames = 0;
  const open = () => {
    const t = new SimTransport(car.car);
    return { name: t.name, open: () => t.open(), close: () => t.close(), request: (a: number, d: Bytes) => (frames++, t.request(a, d)) };
  };
  const mk = () => new ProSession(dir, { openCar: open });
  const a = mk();
  await a.connect("enet", "169.254.1.1");
  assert.equal(a.status().security?.items.find((i) => i.id === "identity")?.light, "yellow", "first time on this address");
  // Same car again: fine, and remembered across windows.
  const b = mk();
  await b.connect("enet", "169.254.1.1");
  assert.equal(b.status().security?.items.find((i) => i.id === "identity")?.light, "yellow", "the adapter did not announce itself, so only the car number was checked");
  // Another car on the same address.
  car = carWith("WBA11111111111112");
  frames = 0;
  const c = mk();
  await assert.rejects(c.connect("enet", "169.254.1.1"), /not the same as last time/);
  assert.equal(frames, 1, "only the car number read that tells who it is; no module scan");
  assert.equal(c.status().security?.overall, "red");
  assert.match(c.status().security?.items.find((i) => i.id === "anomaly")?.text ?? "", /not the one we saw before/);
  assert.equal(c.status().stage, "simulator", "no car is connected");
  // The owner says yes: it connects, is remembered, and the next plain connect is fine.
  await c.connect("enet", "169.254.1.1", undefined, { acceptNewDevice: true });
  assert.equal(c.status().stage, "car");
  assert.equal(c.status().security?.items.find((i) => i.id === "anomaly")?.light, "green");
  await mk().connect("enet", "169.254.1.1");
  // The pin file holds hashes only, mode 600.
  const text = readFileSync(join(dir, "link-pins.json"), "utf8");
  assert.ok(!text.includes("WBA") && !text.includes("169.254"));
});

test("[SR-121] the adapter and the car disagreeing about the car number is refused", async () => {
  const s = new ProSession(tmp(), { security: { identify: async () => ({ vin: "WBA99999999999999", eid: "0024f1a1b2c3", logical: 0x10 }) }, openCar: () => new SimTransport(carWith().car) });
  await assert.rejects(s.connect("enet", "169.254.1.1"), /different car number/);
  assert.equal(s.status().security?.overall, "red");
  assert.equal(s.status().stage, "simulator");
});

test("[SR-121] a different car number mid-session closes the link, switches writing off and refuses the job", async () => {
  const pc = carWith();
  const s = new ProSession(tmp(), { openCar: () => new SimTransport(pc.car) });
  await s.connect("enet", "169.254.1.1");
  s.setRealCar(true, true);
  assert.equal(s.status().realCarMode, true);
  pc.car.ecus.get(0x12)!.cfg.vin = "WBA11111111111112"; // the engine computer now says another car
  const f = (s as unknown as { requireFem(): Promise<void> }).requireFem.bind(s);
  await assert.rejects(f(), /changed while connected/);
  assert.equal(s.status().realCarMode, false);
  assert.equal(s.status().security?.items.find((i) => i.id === "anomaly")?.light, "red");
});

/** An ENET link whose wire is the pretend car, so the session sees a real EnetLink and the test can have the link report a warning. */
class PretendEnet extends EnetLink {
  private readonly pretend: SimTransport;
  constructor(pretend: SimTransport) {
    super({ host: "169.254.1.1" });
    this.pretend = pretend;
  }
  override async open(): Promise<void> {}
  override async close(): Promise<void> {}
  override noReconnect() {
    return this.pretend;
  }
  override get state() {
    return "ready" as const;
  }
  warn(a: Anomaly): void {
    (this as unknown as { emit(e: unknown): void }).emit({ type: "anomaly", anomaly: a });
  }
}

test("[SR-122] a warning from the link drops the session to read only: switch off, writing refused, notice red, cleared only by a new connection", async () => {
  let link: PretendEnet | undefined;
  const s = new ProSession(tmp(), { openCar: () => (link = new PretendEnet(new SimTransport(carWith().car))) });
  await s.connect("enet", "169.254.1.1");
  s.setRealCar(true, true);
  assert.equal(s.status().realCarMode, true);
  assert.equal(s.status().security?.items.find((i) => i.id === "anomaly")?.light, "green");
  link!.warn(makeAnomaly("unexpected-source", "a reply from 0x99, never asked", false));
  const sec = s.status().security;
  assert.equal(s.status().realCarMode, false, "Real car mode went off by itself");
  assert.equal(sec?.overall, "red");
  assert.match(sec?.items.find((i) => i.id === "anomaly")?.text ?? "", /Writing is off/);
  assert.throws(() => s.setRealCar(true, true), /Writing is off for this connection/);
  assert.throws(() => (s as unknown as { guard(): void }).guard(), /Writing is off: /, "a job in flight stops at its next step");
  assert.equal(s.status().writesEnabled, false);
  // A second, milder warning does not hide the first.
  link!.warn(makeAnomaly("duplicate-reply", "again", false));
  assert.match(s.status().security?.items.find((i) => i.id === "anomaly")?.text ?? "", /address we never asked/);
  // Reading still works, the log says what happened, and a new connection starts clean.
  assert.ok(Array.isArray(await s.checks()));
  assert.match(JSON.stringify(s.logRead(0)), /security: unexpected-source/);
  await s.connect("enet", "169.254.1.1");
  assert.equal(s.status().security?.items.find((i) => i.id === "anomaly")?.light, "green");
  s.setRealCar(true, true);
  assert.equal(s.status().realCarMode, true);
});

test("[SR-124] a saved file that is a symbolic link is refused, for reading and for writing", () => {
  const d = tmp();
  const real = join(d, "real.odbk");
  writeFileSync(real, "x");
  const link = join(d, "link.odbk");
  symlinkSync(real, link);
  assert.throws(() => readCapped(link), /ELOOP|symbolic|not a file/i);
  assert.match(refusedPlace(link, []) ?? "", /symbolic link/);
  assert.equal(readCapped(real).toString(), "x");
  assert.equal(refusedPlace(join(d, "new.odbk"), []), undefined);
  assert.match(refusedPlace(join(d, "..", "..", "nonexistent-folder-xyz", "a.odbk"), []) ?? "", /does not exist/);
});

test("[SR-121] red team: a blank car number (one repeated character) is refused, never pinned", async () => {
  for (const vin of ["00000000000000000", "11111111111111111", "AAAAAAAAAAAAAAAAA"]) {
    const dir = tmp();
    const s = new ProSession(dir, { openCar: () => new SimTransport(carWith(vin).car) });
    await assert.rejects(s.connect("enet", "169.254.1.1"), /did not give the car's number/, vin);
    assert.equal(s.status().stage, "simulator");
  }
});

test("[SR-120] red team: the question to the adapter 'who are you' goes out on the one network the adapter is on, not on every network", async () => {
  const asked: { host: string; local?: string }[] = [];
  const en5 = { name: "en5", address: "169.254.10.2", netmask: "255.255.0.0" };
  const s = new ProSession(tmp(), { security: { policy: STRICT_POLICY, interfaces: () => [en5], identify: async (host, local) => (asked.push({ host, ...(local === undefined ? {} : { local }) }), undefined) }, openCar: () => new SimTransport(carWith().car) });
  await s.connect("enet", "169.254.1.1");
  assert.deepEqual(asked, [{ host: "169.254.1.1", local: "169.254.10.2" }]);
});
