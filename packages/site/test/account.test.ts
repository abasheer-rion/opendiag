import assert from "node:assert/strict";
import { test } from "node:test";
import { fromRows, toRow, withAccountCars } from "../src/coder/account/cars.ts";
import { readLink } from "../src/coder/account/link.ts";
import type { Vehicle } from "../src/coder/garage/garage.ts";

const car = (id: string, extra: Partial<Vehicle> = {}): Vehicle => ({ id, code: "F30", model: "320i", year: 2017, fuel: "petrol", tune: "stock", ...extra });
const codes = ["F30"];

test("account cars: a row and back, and damaged rows are dropped", () => {
  assert.deepEqual(fromRows([toRow(car("a"))], codes), [car("a")]);
  assert.deepEqual(fromRows([{ ...toRow(car("b")), code: "nope" }, null], codes), []);
});

test("account cars: signing in adds them, signing out takes only them away", () => {
  const mine = { cars: [car("local")], current: "local" };
  const signedIn = withAccountCars(mine, [], [car("cloud")], codes);
  assert.deepEqual(signedIn.cars.map((c) => c.id), ["local", "cloud"]);
  assert.equal(signedIn.current, "local");
  assert.deepEqual(withAccountCars(signedIn, ["cloud"], [], codes).cars.map((c) => c.id), ["local"]);
});

test("account cars: a car registered from this browser is not doubled", () => {
  assert.equal(withAccountCars({ cars: [car("a")], current: "a" }, [], [car("a")], codes).cars.length, 1);
});

test("email links: only a well formed code of a known kind is read", () => {
  assert.deepEqual(readLink("?token_hash=abcdef0123456789&type=recovery"), { token_hash: "abcdef0123456789", type: "recovery" });
  assert.equal(readLink("?token_hash=abcdef0123456789&type=sms"), undefined);
  assert.equal(readLink("?token_hash=<script>&type=email"), undefined);
  assert.equal(readLink(""), undefined);
});
