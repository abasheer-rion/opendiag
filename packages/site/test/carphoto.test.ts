import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DEFAULT_CODE, pickCode, pictureFor, shapeFor, type CarPicture } from "../src/lib/carphoto.ts";
import { shownCar, SIM_VIN } from "../src/coder/vin.ts";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const manifest = JSON.parse(readFileSync(rel("../src/data/car-photos.json"), "utf8")) as Record<string, CarPicture>;
const codes = (JSON.parse(readFileSync(rel("../../core/data/vehicles/bmw-chassis.json"), "utf8")) as { code: string }[]).map((c) => c.code);

test("car photos: every entry has a file, an allowed licence, an author and a Commons source", () => {
  for (const [code, p] of Object.entries(manifest)) {
    assert.ok(codes.includes(code), code);
    assert.equal(p.file, `cars/${code}.webp`);
    assert.ok(existsSync(rel(`../public/${p.file}`)), p.file);
    assert.match(p.license, /^(Public domain|CC0|CC BY(-SA)? \d\.\d( de)?)$/, code);
    if (p.license.startsWith("CC BY")) assert.ok(p.licenseUrl, code);
    assert.ok(p.author.trim() && p.title.trim(), code);
    assert.ok(p.source.startsWith("https://commons.wikimedia.org/wiki/File:"), code);
  }
});

test("car photos: no file is shipped without a credit", () => {
  assert.deepEqual(readdirSync(rel("../public/cars")).sort(), Object.keys(manifest).map((c) => `${c}.webp`).sort());
});

test("car photos: a car with no photo gets an outline", () => {
  assert.ok(pictureFor(manifest, "F30"));
  assert.equal(pictureFor(manifest, "F86"), undefined);
  assert.equal(pictureFor(manifest, "constructor"), undefined);
  assert.equal(shapeFor(["X6 M"]), "suv");
  assert.equal(shapeFor(["M8"]), "coupe");
  assert.equal(shapeFor(["3 Series"]), "sedan");
});

test("car picker: unknown choices fall back to the F30, and only the F30 has a VIN", () => {
  assert.equal(pickCode(null, codes), DEFAULT_CODE);
  assert.equal(pickCode("nope", codes), DEFAULT_CODE);
  assert.equal(pickCode("G20", codes), "G20");
  assert.equal(shownCar("F30", ["3 Series"]).vin, SIM_VIN);
  assert.deepEqual(shownCar("F86", ["X6 M"]), { code: "F86", name: "BMW X6 M (F86)", vin: undefined });
});
