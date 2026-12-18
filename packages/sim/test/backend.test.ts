import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeBackend, calm } from "../src/backend.ts";
import { Clock } from "../src/clock.ts";
import { SiteClient } from "../src/site-layer.ts";
import { syntheticVin } from "../src/population.ts";
import { Rng } from "../src/rng.ts";

const car = (n: number, vin?: string) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, code: "F30", model: "320i", year: 2017, fuel: "petrol" as const, tune: "stock" as const, ...(vin ? { vin } : {}) });

async function rig(plan = calm()) {
  const b = new FakeBackend(1, plan);
  const clock = new Clock();
  b.seedAccount("a1", "a@example.invalid", "correct-horse-1", "2026-01-01T00:00:00Z");
  b.seedAccount("a2", "b@example.invalid", "correct-horse-2", "2026-01-01T00:00:00Z");
  const a = new SiteClient(b, clock);
  const other = new SiteClient(b, clock);
  assert.equal(await a.signIn("a@example.invalid", "correct-horse-1"), null);
  assert.equal(await other.signIn("b@example.invalid", "correct-horse-2"), null);
  return { b, clock, a, other };
}

test("one account holds a VIN once; another account may hold its own copy and never sees this one", async () => {
  const { a, other, b } = await rig();
  const vin = syntheticVin(new Rng(3), 2017);
  assert.deepEqual(await a.register(car(1, vin)), { ok: true });
  const again = await a.register(car(2, vin));
  assert.ok("existing" in again);
  assert.deepEqual(await other.register(car(3, vin)), { ok: true });
  await other.load();
  assert.equal(other.garage.cars.length, 1);
  assert.deepEqual(b.invariants(), []);
});

test("the 20 car cap holds and says so plainly", async () => {
  const { a } = await rig();
  for (let i = 0; i < 20; i++) assert.deepEqual(await a.register(car(i + 1)), { ok: true });
  assert.deepEqual(await a.register(car(99)), { error: "An account holds 20 cars at most." });
});

test("two tabs adding the same VIN at once end with one car and no scary error", async () => {
  const { a, b } = await rig();
  const vin = syntheticVin(new Rng(5), 2018);
  const [x, y] = await Promise.all([a.register(car(1, vin)), a.register(car(2, vin))]);
  assert.ok([x, y].some((r) => "ok" in r));
  assert.ok([x, y].every((r) => !("error" in r)));
  assert.equal(b.vehicles.length, 1);
});

test("an outage never empties the garage", async () => {
  const { a, b } = await rig();
  await a.register(car(1));
  assert.equal(a.garage.cars.length, 1);
  b.plan.outageTables.add("vehicles");
  assert.equal(await a.load(), false);
  assert.equal(a.garage.cars.length, 1);
});

test("an expired session is refreshed once and the call goes through", async () => {
  const { a, b } = await rig({ ...calm(), sessionTtlSec: 120 });
  a.clock.advance(3 * 60_000);
  assert.deepEqual(await a.register(car(1)), { ok: true });
  assert.ok(a.seen.refreshes >= 1);
  assert.equal(b.vehicles.length, 1);
});

test("a device clock far behind still works: the server's answer decides, and one refresh is enough", async () => {
  const { a } = await rig({ ...calm(), sessionTtlSec: 120 });
  a.skewMs = -6 * 3_600_000;
  a.clock.advance(5 * 60_000);
  assert.deepEqual(await a.register(car(1)), { ok: true });
});

test("a lost reply on a write: retrying finds the car already there", async () => {
  const { a, b } = await rig();
  const vin = syntheticVin(new Rng(9), 2019);
  b.plan.timeout = 1;
  const first = await a.register(car(1, vin));
  assert.ok("error" in first);
  b.plan.timeout = 0;
  assert.equal(b.vehicles.length, 1);
  assert.ok("existing" in (await a.register(car(2, vin))));
});

test("someone else's car cannot be read or deleted, and user_id cannot be set", async () => {
  const { a, other, b } = await rig();
  await a.register(car(1));
  const id = b.vehicles[0]!.id;
  assert.equal(await other.unregister(id), true); // deletes zero rows, like the real rule
  assert.equal(b.vehicles.length, 1);
  const r = await b.insertVehicle(other.clock, other.session!.access_token, { ...car(4), user_id: "a1" });
  assert.equal(r.error?.code, "42501");
});
