import { test } from "node:test";
import assert from "node:assert/strict";
import { withAccountCars } from "../src/coder/account/cars.ts";
import { registerCar, type CarTable } from "../src/coder/account/register.ts";
import type { Vehicle } from "../src/coder/garage/garage.ts";

const car = (id: string, patch: Partial<Vehicle> = {}): Vehicle => ({ id, code: "F30", model: "320i", year: 2017, fuel: "petrol", tune: "stock", vin: "WBA8E9G50HNU00000", ...patch });

/** The database's rules: one VIN once per account, and an account sees only its own rows. */
function database() {
  const rows: (Vehicle & { user: string })[] = [];
  const as = (user: string): CarTable => ({
    async find(vin) {
      const r = rows.find((x) => x.user === user && x.vin === vin);
      if (!r) return { error: null };
      const { user: _, ...mine } = r;
      return { error: null, car: mine };
    },
    async insert(v) {
      if (rows.some((x) => x.id === v.id || (x.user === user && !!v.vin && x.vin === v.vin))) return { error: { code: "23505" } };
      rows.push({ ...v, user });
      return { error: null };
    },
  });
  return { rows, as };
}

test("register: a VIN already on the account opens that car and adds nothing", async () => {
  const db = database();
  assert.deepEqual(await registerCar(db.as("a"), car("1")), { ok: true });
  assert.deepEqual(await registerCar(db.as("a"), car("2", { model: "328i" })), { existing: car("1") });
  assert.equal(db.rows.length, 1);
});

test("register: the unique-index error is read as the existing car", async () => {
  const db = database();
  const table = db.as("a");
  await registerCar(table, car("1"));
  // Another tab saved it between the look and the write.
  let looks = 0;
  const late: CarTable = { ...table, find: async (vin) => (looks++ ? table.find(vin) : { error: null }) };
  assert.deepEqual(await registerCar(late, car("2")), { existing: car("1") });
});

test("register: two tabs at once leave one car", async () => {
  const db = database();
  const both = await Promise.all([registerCar(db.as("a"), car("1")), registerCar(db.as("a"), car("1"))]);
  assert.equal(db.rows.length, 1);
  assert.deepEqual(both.map((r) => Object.keys(r)[0]).sort(), ["existing", "ok"]);
});

test("register: another account gets its own copy and learns nothing", async () => {
  const db = database();
  await registerCar(db.as("a"), car("1"));
  assert.deepEqual(await registerCar(db.as("b"), car("2")), { ok: true });
  assert.equal(db.rows.length, 2);
});

test("register: other failures are said plainly", async () => {
  const table = database().as("a");
  assert.deepEqual(await registerCar({ ...table, insert: async () => ({ error: { message: "car limit reached" } }) }, car("1")), { error: "An account holds 20 cars at most." });
  assert.deepEqual(await registerCar({ ...table, insert: async () => ({ error: { code: "23505" } }) }, car("1")), { error: "Could not save it. Try again." });
});

test("register: signing in never drops a car added by hand", () => {
  const g = withAccountCars({ cars: [car("local")], current: "local" }, [], [car("cloud")], ["F30"]);
  assert.deepEqual(g.cars.map((c) => c.id), ["local", "cloud"]);
});
