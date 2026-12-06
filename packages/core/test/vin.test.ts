// Every VIN here is made up, except 5UXWX7C5*BA, the partial sample printed in NHTSA's API documentation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { VpicError, WMI_LIST, decodeVin, lookupVpic, parseVpic, vinCheckDigit, vinModelYear, vpicQuery } from "../src/index.ts";
import type { VpicFetch } from "../src/index.ts";

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/vpic/${name}.json`, import.meta.url), "utf8"));
const MADE_UP = "WBAZZZZZ0LZ123456";
const answer = (body: unknown, status = 200): VpicFetch => async () => ({ ok: status === 200, status, json: async () => body });

test("length and characters are checked; I, O and Q are never allowed", () => {
  for (const bad of ["", "WBA", MADE_UP + "1", "WBAZZZZZ0LZ12345I", "WBAZZZZZ0LZ12345O", "WBAZZZZZ0LZ12345Q", "WBAZZZZZ0LZ 23456"]) {
    assert.equal(decodeVin(bad).ok, false, bad);
  }
  const r = decodeVin("  wbazzzzz0lz123456\0\0");
  assert.ok(r.ok);
  assert.equal(r.vin, MADE_UP);
});

test("check digit follows the 49 CFR 565.15 tables, X included", () => {
  // All ones: the weights add to 89, and 89 mod 11 is 1.
  assert.equal(vinCheckDigit("11111111111111111"), "1");
  // Raising the last character (weight 2) by one adds 2: 91 mod 11 is 3.
  assert.equal(vinCheckDigit("11111111111111112"), "3");
  // Raising position 8 (weight 10) by one instead: 99 mod 11 is 0.
  assert.equal(vinCheckDigit("11111112111111111"), "0");
  // 89 + 9 (position 10, weight 9) = 98, 98 mod 11 is 10, written X.
  assert.equal(vinCheckDigit("11111111121111111"), "X");
  // Letters: A and J count the same as 1.
  assert.equal(vinCheckDigit("AJ111111111111111"), "1");
  assert.throws(() => vinCheckDigit("short"), RangeError);
});

test("a check digit mismatch is reported, never treated as an invalid VIN", () => {
  const good = decodeVin("11111111111111111");
  assert.ok(good.ok && good.checkDigit.matches);
  const other = decodeVin(MADE_UP);
  assert.ok(other.ok);
  assert.equal(other.checkDigit.matches, false);
  assert.match(other.checkDigit.note, /not compulsory in Europe/);
});

test("model year gives both 30-year readings, and position 7 picks under the US rule", () => {
  const letter = vinModelYear("WBAZZZZZ0LZ000000"); // position 7 is a letter
  assert.deepEqual(letter.candidates, [1990, 2020]);
  assert.equal(letter.usRuleYear, 2020);
  assert.match(letter.note, /30 years/);
  assert.equal(vinModelYear("WBAZZZ1Z0LZ000000").usRuleYear, 1990);
  assert.deepEqual(vinModelYear("11111111111111111").candidates, [2001, 2031]);
  assert.deepEqual(vinModelYear("WBAZZZZZ0AZ000000").candidates, [1980, 2010]);
  assert.deepEqual(vinModelYear("WBAZZZZZ0YZ000000").candidates, [2000, 2030]);
  for (const c of "IOQUZ0") assert.deepEqual(vinModelYear(`WBAZZZZZ0${c}Z000000`).candidates, [], c);
});

test("maker comes from the sourced list; an unknown code says nothing", () => {
  const bmw = decodeVin(MADE_UP);
  assert.ok(bmw.ok && bmw.maker?.make === "BMW");
  assert.equal(bmw.descriptor, "ZZZZZ");
  assert.equal(bmw.plantCode, "Z");
  const mini = decodeVin("WMWZZZZZ0LZ000000");
  assert.ok(mini.ok && mini.maker?.make === "MINI");
  const unknown = decodeVin("ZZZZZZZZ0LZ000000");
  assert.ok(unknown.ok);
  assert.equal(unknown.maker, undefined);
});

test("every maker row has a code, a source link, terms and a confidence, once", () => {
  assert.equal(new Set(WMI_LIST.map((w) => w.wmi)).size, WMI_LIST.length);
  for (const w of WMI_LIST) {
    assert.match(w.wmi, /^[A-HJ-NPR-Z0-9]{3}$/);
    assert.equal(w.source, `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeWMI/${w.wmi}?format=json`);
    assert.ok(w.terms && w.confidence, w.wmi);
  }
});

test("only positions 1-8 and 10-11 go out: no serial, no check digit", () => {
  const q = vpicQuery(MADE_UP);
  assert.equal(q.sent, "WBAZZZZZ*LZ");
  assert.equal(q.url, "https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/WBAZZZZZ*LZ?format=json");
  assert.ok(!q.url.includes("123456"));
  // Two cars that differ only in serial number and check digit send the same thing.
  assert.equal(vpicQuery("WBAZZZZZXLZ999999").url, q.url);
  assert.throws(() => vpicQuery("123456"), VpicError);
});

test("the lookup calls the injected fetch once with that address", async () => {
  const calls: string[] = [];
  const r = await lookupVpic(MADE_UP, {
    fetch: async (url, init) => {
      calls.push(url);
      assert.ok(init.signal instanceof AbortSignal);
      return { ok: true, status: 200, json: async () => fixture("madeup-bmw-no-detail") };
    },
  });
  assert.deepEqual(calls, [vpicQuery(MADE_UP).url]);
  assert.equal(r.vehicle.make, "BMW");
  assert.equal(r.vehicle.model, undefined);
  assert.ok(r.notes.some((n) => /No detailed data/.test(n)));
});

test("recorded answers: the documented BMW sample, and a MINI with no detail", () => {
  const x3 = parseVpic(fixture("sample-bmw-x3"));
  assert.deepEqual(
    [x3.vehicle.make, x3.vehicle.model, x3.vehicle.modelYear, x3.vehicle.trim, x3.vehicle.cylinders, x3.vehicle.plantCity],
    ["BMW", "X3", "2011", "xDrive35i", "6", "MUNICH"],
  );
  assert.deepEqual(x3.notes, ["6 - Incomplete VIN"]);
  assert.ok(!JSON.stringify(x3).includes("5UXWX7C5"), "echoes of the request are dropped");
  const mini = parseVpic(fixture("madeup-mini-no-detail"));
  assert.equal(mini.vehicle.make, "MINI");
  assert.equal(mini.vehicle.modelYear, "2020");
});

test("tolerant parsing: missing, empty, numeric and unknown fields are fine; junk is an error", () => {
  const r = parseVpic({ Results: [{ Make: " BMW ", Model: null, Trim: "", EngineCylinders: 6, BusType: "Not Applicable", Newfield: "x", ErrorText: "0 - VIN decoded clean." }] });
  assert.deepEqual(r, { vehicle: { make: "BMW", cylinders: "6" }, notes: [] });
  for (const junk of [null, "x", {}, { Results: [] }, { Results: "no" }, { Results: [null] }]) assert.throws(() => parseVpic(junk), VpicError);
});

test("failures are plain errors: bad status, rate limit, no network, bad JSON", async () => {
  await assert.rejects(lookupVpic(MADE_UP, { fetch: answer({}, 500) }), /HTTP 500/);
  await assert.rejects(lookupVpic(MADE_UP, { fetch: answer({}, 429) }), /limiting requests/);
  await assert.rejects(lookupVpic(MADE_UP, { fetch: async () => Promise.reject(new Error("offline")) }), /could not reach NHTSA: offline/);
  await assert.rejects(lookupVpic(MADE_UP, { fetch: async () => ({ ok: true, status: 200, json: async () => JSON.parse("<html>") }) }), /cannot read/);
});

test("the time limit covers a fetch that never answers and a body that never ends", async () => {
  let signal: AbortSignal | undefined;
  const never = () => new Promise<never>(() => {});
  await assert.rejects(
    lookupVpic(MADE_UP, { timeoutMs: 20, fetch: (_u, init) => ((signal = init.signal), never()) }),
    /did not answer/,
  );
  assert.equal(signal?.aborted, true);
  await assert.rejects(lookupVpic(MADE_UP, { timeoutMs: 20, fetch: async () => ({ ok: true, status: 200, json: never }) }), /did not answer/);
});
