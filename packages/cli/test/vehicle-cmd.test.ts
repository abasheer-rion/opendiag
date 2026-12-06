// Made-up VINs only. No network: --online is tested with an injected fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { vehicleCommand } from "../src/vehicle-cmd.ts";
import type { VehicleOptions } from "../src/vehicle-cmd.ts";

const here = dirname(fileURLToPath(import.meta.url));
const main = join(here, "..", "src", "main.ts");
const fixture = JSON.parse(readFileSync(join(here, "../../core/test/fixtures/vpic/madeup-bmw-no-detail.json"), "utf8")) as unknown;
const VIN = "WBAZZZZZ0LZ123456";

async function run(over: Partial<VehicleOptions>) {
  const events: string[] = [];
  const code = await vehicleCommand({
    vin: VIN,
    online: false,
    json: false,
    fetch: async (url) => {
      events.push(`FETCH ${url}`);
      return { ok: true, status: 200, json: async () => fixture };
    },
    log: (l) => events.push(l),
    note: (l) => events.push(`NOTE ${l}`),
    ...over,
  });
  return { code, events, text: events.join("\n") };
}

test("offline by default: nothing is fetched", async () => {
  const r = await run({});
  assert.equal(r.code, 0);
  assert.ok(!r.events.some((e) => e.startsWith("FETCH")));
  assert.match(r.text, /maker: {7}BMW/);
  assert.match(r.text, /1990 or 2020/);
  assert.match(r.text, /chassis: {5}not something we can read/);
});

test("--online prints exactly what will be sent before sending it", async () => {
  const r = await run({ online: true });
  assert.equal(r.code, 0);
  const said = r.events.findIndex((e) => e.includes("GET https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/WBAZZZZZ*LZ?format=json"));
  const sent = r.events.findIndex((e) => e.startsWith("FETCH"));
  assert.ok(said >= 0 && sent > said);
  assert.equal(r.events[sent], `FETCH ${r.events[said]?.trim().slice(4)}`);
  assert.ok(!(r.events[sent] as string).includes("123456"));
  assert.match(r.text, /NHTSA vPIC says/);
});

test("--online --json keeps the notice off stdout and the output valid JSON", async () => {
  const r = await run({ online: true, json: true });
  const stdout = r.events.filter((e) => !e.startsWith("NOTE") && !e.startsWith("FETCH"));
  assert.equal(stdout.length, 1);
  const j = JSON.parse(stdout[0] as string) as { sent: { sent: string }; online: { vehicle: { make: string } } };
  assert.equal(j.sent.sent, "WBAZZZZZ*LZ");
  assert.equal(j.online.vehicle.make, "BMW");
  assert.ok(r.events.some((e) => e.startsWith("NOTE") && e.includes("GET https://")));
});

test("a failed lookup keeps the offline answer and exits 1; a bad VIN never fetches", async () => {
  const down = await run({ online: true, fetch: async () => Promise.reject(new Error("no network")) });
  assert.equal(down.code, 1);
  assert.match(down.text, /maker: {7}BMW/);
  assert.match(down.text, /online lookup failed: could not reach NHTSA/);
  const bad = await run({ online: true, vin: "NOTAVIN" });
  assert.equal(bad.code, 1);
  assert.match(bad.text, /not a VIN/);
  assert.ok(!bad.events.some((e) => e.startsWith("FETCH")));
});

test("the command line: reads the simulator's VIN, or takes --vin without a car", () => {
  const cli = (...a: string[]) => execFileSync("node", [main, "vehicle", ...a], { encoding: "utf8" });
  assert.match(cli(), /VIN: WBA00000000000001/);
  assert.match(cli(), /model year: {2}not given/);
  // An adapter that cannot exist proves --vin never opens one.
  assert.match(cli("--vin", VIN.toLowerCase(), "--adapter", "nonsense"), /VIN: WBAZZZZZ0LZ123456/);
  assert.equal(spawnSync("node", [main, "vehicle", "--vin", ""]).status, 1);
  assert.match(execFileSync("node", [main, "help"], { encoding: "utf8" }), /vehicle +identify the car/);
});
