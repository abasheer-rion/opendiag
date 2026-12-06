import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SIM_ORDER_DID, SIM_ORDER_TEXT, SimTransport, readVehicleOrder } from "../../core/src/index.ts";
import { orderReadCommand, orderTextCommand, saveOrderJson } from "../src/order-cmd.ts";

const main = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "main.ts");
const cli = (...a: string[]) => spawnSync(process.execPath, [main, ...a], { encoding: "utf8" });

test("--text decodes offline and prints plain output", () => {
  const lines: string[] = [];
  const code = orderTextCommand({ text: SIM_ORDER_TEXT, json: false, log: (l) => lines.push(l) });
  const t = lines.join("\n");
  assert.equal(code, 0);
  assert.match(t, /type key:\s+KX99/);
  assert.match(t, /built:\s+04\/2015/);
  assert.match(t, /258\s+run-flat tyres/);
  assert.match(t, /0Q9\s+meaning not known to us/);
  assert.match(t, /not understood \(kept as read\): \?junk/);
  assert.match(t, /F30 .*confidence low/);
  assert.match(t, /UNVERIFIED/);
});

test("--text junk exits 1 and says why", () => {
  const lines: string[] = [];
  assert.equal(orderTextCommand({ text: "hello", json: false, log: (l) => lines.push(l) }), 1);
  assert.match(lines.join("\n"), /problem/);
});

test("order via the CLI: text, json, sim read", () => {
  const a = cli("order", "--text", "#0415 $255 $258");
  assert.equal(a.status, 0);
  assert.match(a.stdout, /255\s+leather steering wheel/);
  const j = JSON.parse(cli("order", "--text", "F30 #0415 $255", "--json").stdout);
  assert.equal(j.order.seriesHint, "F30");
  const s = cli("order", "--adapter", "sim");
  assert.equal(s.status, 0);
  assert.match(s.stdout, /method: unconfirmed/);
  assert.match(s.stdout, /UNCONFIRMED method/);
  assert.match(s.stdout, /Keep it on this computer/);
});

test("order on enet without target and did refuses before connecting", () => {
  const r = cli("order", "--adapter", "enet:127.0.0.1");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /needs --target 0xNN and --did/);
  const bad = cli("order", "--adapter", "elm:127.0.0.1");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /order needs --adapter enet/);
});

test("a refused read prints the reason and exits 1", async () => {
  const r = await readVehicleOrder(new SimTransport(), { target: 0x40, did: 0x1234 });
  const lines: string[] = [];
  assert.equal(orderReadCommand(r, { json: false, log: (l) => lines.push(l) }), 1);
  assert.match(lines.join("\n"), /failed \(not-offered\)/);
});

test("order.json is private and never overwritten", async () => {
  const r = await readVehicleOrder(new SimTransport(), { target: 0x40, did: SIM_ORDER_DID });
  const dir = join(mkdtempSync(join(tmpdir(), "od-order-")), "sub");
  const file = saveOrderJson(dir, r);
  assert.ok(existsSync(file));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).ok, true);
  assert.throws(() => saveOrderJson(dir, r), /already exists/);
});
