import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { exportData } from "../src/coder/account/cars.ts";

const read = (p: string) => readFileSync(new URL(`../src/coder/account/${p}`, import.meta.url), "utf8");

test("account data: email, registered cars and this browser's garage, and nothing else", () => {
  const car = { id: "a", code: "F30", model: "320i", year: 2017, fuel: "petrol", tune: "stock" } as const;
  assert.deepEqual(JSON.parse(exportData("a@b.co", [car], [], new Date(0))), { exportedAt: "1970-01-01T00:00:00.000Z", account: { email: "a@b.co" }, registeredCars: [car], thisBrowserGarage: [] });
});

test("account page: cars are never registered from here, only through the connection steps", () => {
  const page = read("AccountPage.tsx");
  assert.doesNotMatch(page, /\.register\(/);
  assert.match(page, /href="#connect"/);
});

test("account page css: tokens only, and short motion on transform and opacity", () => {
  const css = read("account.css");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|\blinear\b|transition:\s*all/i);
  for (const m of css.matchAll(/(\d+)ms/g)) assert.ok(Number(m[1]) <= 300, m[0]);
});
