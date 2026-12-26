import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ADAPTER_PORTS, LAX_POLICY, PinBook, STRICT_POLICY, adapterKey, addressRefusal, classifyAddress, guessLinkKind, hashIdentity, identityMismatch, impossibleReply,
  parseIdentText, parseVehicleAnnouncement, pickInterface, pinAddress, securityStatus, webLinkRefusal,
} from "../src/index.ts";

const VIN = "WBA00000000000001";

test("[SR-120] address classes: link-local, private and loopback are named, everything else is public or invalid", () => {
  const c: Record<string, string> = {
    "169.254.1.1": "link-local", "169.254.255.254": "link-local", "10.0.0.1": "private", "172.16.0.1": "private", "172.31.255.255": "private", "192.168.0.10": "private", "127.0.0.1": "loopback",
    "172.15.0.1": "public", "172.32.0.1": "public", "192.169.0.1": "public", "8.8.8.8": "public", "169.253.1.1": "public", "100.64.0.1": "public",
    "01.2.3.4": "invalid", "1.2.3": "invalid", "256.1.1.1": "invalid", "1.2.3.4.5": "invalid", "example.com": "invalid", "localhost": "invalid", "": "invalid", "0x7f.0.0.1": "invalid", "2130706433": "invalid",
    "fe80::1": "link-local", "fe80::abcd%en0": "link-local", "febf::1": "link-local", "fec0::1": "public", "fc00::1": "public", "::1": "loopback", "2001:db8::1": "public",
    "::ffff:169.254.1.1": "invalid", "fe80:::1": "invalid", "fe80::g": "invalid", "1:2:3:4:5:6:7:8:9": "invalid",
  };
  for (const [host, want] of Object.entries(c)) assert.equal(classifyAddress(host), want, host);
});

test("[SR-120] ports: an adapter port or nothing, except loopback with the relaxed policy", () => {
  assert.deepEqual([...ADAPTER_PORTS], [6801, 13400]);
  assert.equal(addressRefusal("169.254.1.1", 6801), undefined);
  assert.equal(addressRefusal("192.168.0.10", 13400), undefined);
  assert.match(addressRefusal("169.254.1.1", 22) ?? "", /not one an ENET or DoIP adapter uses/);
  assert.match(addressRefusal("169.254.1.1", 0) ?? "", /port/);
  assert.match(addressRefusal("169.254.1.1", 65536) ?? "", /port/);
  assert.match(addressRefusal("127.0.0.1", 6801) ?? "", /this computer itself/);
  assert.equal(addressRefusal("127.0.0.1", 41234, LAX_POLICY), undefined);
  assert.match(addressRefusal("8.8.8.8", 6801, LAX_POLICY) ?? "", /not on your local network/);
  assert.match(addressRefusal("adapter.local", 6801) ?? "", /number address/);
});

test("[SR-120] pinning: a name is looked up once, every answer must be local, and the number is what is used", async () => {
  let calls = 0;
  const good = async () => (calls++, ["169.254.7.7"]);
  assert.equal(await pinAddress("adapter.test", 6801, STRICT_POLICY, good), "169.254.7.7");
  assert.equal(calls, 1);
  // Rebinding: a name whose answer is public, or whose answers mix local and public, is refused. So is a name with no resolver.
  await assert.rejects(pinAddress("evil.test", 6801, STRICT_POLICY, async () => ["8.8.8.8"]), /Refused/);
  await assert.rejects(pinAddress("evil.test", 6801, STRICT_POLICY, async () => ["169.254.7.7", "93.184.216.34"]), /Refused/);
  await assert.rejects(pinAddress("evil.test", 6801, STRICT_POLICY, async () => []), /did not resolve/);
  await assert.rejects(pinAddress("evil.test", 6801, STRICT_POLICY), /Refused/);
  // A number is used as given and never goes to the resolver.
  let asked = false;
  assert.equal(await pinAddress("192.168.0.10", 6801, STRICT_POLICY, async () => ((asked = true), ["8.8.8.8"])), "192.168.0.10");
  assert.equal(asked, false);
});

test("[SR-120] interface: the connection is tied to the one network the adapter is on, and never guessed", () => {
  const en5 = { name: "en5", address: "169.254.10.2", netmask: "255.255.0.0" };
  const en0 = { name: "en0", address: "192.168.1.5", netmask: "255.255.255.0" };
  const vpn = { name: "utun3", address: "10.8.0.2", netmask: "255.255.255.0" };
  assert.deepEqual(pickInterface("169.254.1.1", [en0, en5, vpn]), { ok: true, local: "169.254.10.2", name: "en5" });
  assert.deepEqual(pickInterface("192.168.1.77", [en0, en5, vpn]), { ok: true, local: "192.168.1.5", name: "en0" });
  assert.deepEqual(pickInterface("127.0.0.1", []), { ok: true });
  const none = pickInterface("192.168.0.10", [en0, en5]);
  assert.equal(none.ok, false);
  const two = pickInterface("169.254.1.1", [en5, { name: "en6", address: "169.254.20.9", netmask: "255.255.0.0" }]);
  assert.equal(two.ok, false);
  assert.match(two.ok ? "" : two.reason, /more than one/);
  assert.deepEqual(pickInterface("169.254.1.1", [en5, { name: "en6", address: "169.254.20.9", netmask: "255.255.0.0" }], "169.254.20.9"), { ok: true, local: "169.254.20.9", name: "en6" });
  assert.equal(pickInterface("169.254.1.1", [en5], "169.254.99.9").ok, false);
  // The computer's own address is never "the adapter".
  assert.equal(pickInterface("169.254.10.2", [en5]).ok, false);
});

test("[SR-121] a DoIP vehicle announcement is read only when it is well formed", () => {
  const ok = (): number[] => [...Buffer.from(VIN), 0x10, 0x01, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 0x00];
  const a = parseVehicleAnnouncement(Uint8Array.from(ok()));
  assert.deepEqual(a, { vin: VIN, logical: 0x1001, eid: "010203040506", gid: "0708090a0b0c" });
  assert.ok(parseVehicleAnnouncement(Uint8Array.from([...ok(), 0x10])));
  const bad = (f: (b: number[]) => number[]): unknown => parseVehicleAnnouncement(Uint8Array.from(f(ok())));
  assert.equal(bad((b) => b.slice(0, 31)), undefined, "short");
  assert.equal(bad((b) => [...b, 1, 2]), undefined, "long");
  assert.equal(bad((b) => ((b[3] = 0x49), b)), undefined, "I is not a VIN letter");
  assert.equal(bad((b) => b.map((x, i) => (i < 17 ? 0x31 : x))), undefined, "one repeated character");
  assert.equal(bad((b) => ((b[17] = 0), (b[18] = 0), b)), undefined, "logical address 0");
  assert.equal(bad((b) => ((b[17] = 0x0e), (b[18] = 0x80), b)), undefined, "logical address of a tester");
  assert.equal(bad((b) => b.map((x, i) => (i >= 19 && i < 25 ? 0 : x))), undefined, "EID all zero");
  assert.equal(bad((b) => b.map((x, i) => (i >= 19 && i < 25 ? 0xff : x))), undefined, "EID all ff");
});

test("[SR-121] an ENET identify answer: gateway address, adapter id and car number, with junk ignored", () => {
  assert.deepEqual(parseIdentText(`DIAGADR10BMWMAC0024F1A1B2C3BMWVIN${VIN}`), { logical: 0x10, eid: "0024f1a1b2c3", vin: VIN });
  assert.deepEqual(parseIdentText("DIAGADR10BMWMAC000000000000BMWVIN11111111111111111"), { logical: 0x10 });
  assert.deepEqual(parseIdentText("hello"), {});
});

test("[SR-121] the adapter and the car must agree on the car number", () => {
  assert.equal(identityMismatch(undefined, VIN), undefined);
  assert.equal(identityMismatch({ eid: "aa" }, VIN), undefined);
  assert.equal(identityMismatch({ vin: VIN.toLowerCase() }, VIN), undefined);
  assert.match(identityMismatch({ vin: "WBA00000000000002" }, VIN) ?? "", /different car number/);
});

test("[SR-121] pins: new, same, changed by field; stored as hashes only; replaced only when told to", () => {
  let text: string | undefined;
  const book = new PinBook({ read: () => text, save: (t) => void (text = t) });
  const key = adapterKey("169.254.1.1", 6801);
  assert.equal(book.check(key, { vin: VIN }).state, "new");
  book.pin(key, { vin: VIN, eid: "0024f1a1b2c3", logical: 0x10 }, "2026-12-25", false);
  assert.equal(book.check(key, { vin: VIN, eid: "0024f1a1b2c3", logical: 0x10 }).state, "same");
  assert.equal(book.check(key, { vin: VIN }).state, "same", "an adapter that does not announce is not a change");
  assert.deepEqual(book.check(key, { vin: "WBA00000000000002" }), { state: "changed", fields: ["car number"] });
  assert.deepEqual(book.check(key, { vin: VIN, eid: "0024f1ffffff" }), { state: "changed", fields: ["adapter id"] });
  assert.deepEqual(book.check(key, { vin: VIN, logical: 0x11 }), { state: "changed", fields: ["gateway address"] });
  assert.equal(book.check(adapterKey("169.254.1.2", 6801), { vin: "WBA00000000000002" }).state, "new", "another address is another entry");
  assert.ok(text && !text.includes(VIN) && !text.includes("169.254") && !text.includes("0024f1"), "no car number, address or adapter id in the clear");
  book.pin(key, { vin: "WBA00000000000002" }, "2026-12-26", true);
  assert.equal(book.check(key, { vin: "WBA00000000000002" }).state, "same");
  assert.equal(JSON.parse(text ?? "{}")[key].since, "2026-12-26");
  assert.deepEqual(hashIdentity({ vin: VIN }), hashIdentity({ vin: VIN.toLowerCase() }));
  // A damaged file is a clean slate, not a crash and not a pass for a changed car.
  text = "{not json";
  assert.equal(book.check(key, { vin: VIN }).state, "new");
});

test("[SR-122] answers that cannot be true", () => {
  const rd = Uint8Array.of(0x22, 0xf1, 0x90);
  const vin = (b: number[]) => Uint8Array.from([0x62, 0xf1, 0x90, ...b]);
  assert.equal(impossibleReply(rd, vin([...Buffer.from(VIN)])), undefined);
  assert.equal(impossibleReply(rd, vin(new Array<number>(17).fill(0xff))), undefined, "unset is allowed");
  assert.match(impossibleReply(rd, vin(new Array<number>(17).fill(0x07))) ?? "", /not text/);
  assert.match(impossibleReply(rd, new Uint8Array(0)) ?? "", /empty/);
  assert.match(impossibleReply(rd, new Uint8Array(5000)) ?? "", /larger/);
  assert.match(impossibleReply(rd, Uint8Array.of(0x7f, 0x22, 0x00)) ?? "", /no code/);
  assert.match(impossibleReply(rd, Uint8Array.of(0x7f, 0x22)) ?? "", /no code/);
  assert.equal(impossibleReply(rd, Uint8Array.of(0x7f, 0x22, 0x31)), undefined);
});

test("[SR-125] the security panel: cable green, shared network yellow with the advice, anything wrong red", () => {
  const base = { stage: "car" as const, host: "169.254.1.1", identity: "pinned" as const, armed: false, listeners: 0 };
  const cable = securityStatus(base);
  assert.equal(cable.overall, "green");
  assert.equal(guessLinkKind("169.254.1.1"), "cable");
  const wifi = securityStatus({ ...base, host: "192.168.0.10" });
  assert.equal(wifi.overall, "yellow");
  assert.match(wifi.items[0]?.text ?? "", /Wi-Fi/);
  assert.match(wifi.items[0]?.text ?? "", /never connect to a car over public or shared Wi-Fi/);
  assert.equal(securityStatus({ ...base, identity: "new" }).overall, "yellow");
  assert.equal(securityStatus({ ...base, identity: "changed" }).overall, "red");
  assert.equal(securityStatus({ ...base, listeners: 1 }).overall, "red");
  assert.equal(securityStatus({ ...base, policyOk: false }).overall, "red");
  const warned = securityStatus({ ...base, anomaly: { plain: "Two different answers arrived for one question.", at: 1 } });
  assert.equal(warned.overall, "red");
  assert.equal(warned.items.find((i) => i.id === "anomaly")?.light, "red");
  assert.equal(securityStatus({ ...base, armed: true }).items.find((i) => i.id === "writing")?.light, "yellow");
  assert.equal(securityStatus({ stage: "none", identity: "none", armed: false, listeners: 0 }).overall, "green");
  // The panel never claims the car is protected.
  for (const it of cable.items) assert.doesNotMatch(it.text, /\b(safe|safely|secure|guarantee|brick)\b/i);
});

test("[SR-123] a web page that talks to an adapter must be on https, act on a click, use the device chooser and never reconnect by itself", () => {
  const ok = { secureContext: true, userGesture: true, chosenByOwner: true };
  assert.equal(webLinkRefusal(ok), undefined);
  assert.ok(webLinkRefusal({ ...ok, secureContext: false }));
  assert.ok(webLinkRefusal({ ...ok, userGesture: false }));
  assert.ok(webLinkRefusal({ ...ok, chosenByOwner: false }));
  assert.ok(webLinkRefusal({ ...ok, autoReconnect: true }));
  assert.equal(webLinkRefusal({ ...ok, url: "ws://192.168.0.10:8080/" }), undefined);
  assert.equal(webLinkRefusal({ ...ok, url: "ws://169.254.1.1/" }), undefined);
  assert.equal(webLinkRefusal({ ...ok, url: "wss://adapter.example/" }), undefined);
  for (const url of ["ws://8.8.8.8/", "ws://adapter.example/", "ws://127.0.0.1/", "ws://[2001:db8::1]/", "http://192.168.0.10/", "ws://user:pw@192.168.0.10/", "nonsense"]) assert.ok(webLinkRefusal({ ...ok, url }), url);
});
