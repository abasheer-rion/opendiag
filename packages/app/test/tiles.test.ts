import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TILES, badgeFor, contrast, tilesFor, withFaults } from "../src/tiles.ts";

const caps = { live: true, readiness: true, settings: true, backups: true };

test("tiles: text on every tile colour passes WCAG AA in light and dark", () => {
  for (const t of TILES) {
    assert.ok(contrast(t.light.bg, t.light.fg) >= 4.5, `${t.id} light`);
    assert.ok(contrast(t.dark.bg, t.dark.fg) >= 4.5, `${t.id} dark`);
  }
});

test("tiles: each area has its own colour and a one-word label", () => {
  assert.equal(new Set(TILES.map((t) => t.light.bg)).size, TILES.length);
  assert.equal(new Set(TILES.map((t) => t.dark.bg)).size, TILES.length);
  for (const t of TILES) assert.match(t.label, /^\w+$/);
});

test("tiles: areas the connection cannot do are left out", () => {
  assert.deepEqual(tilesFor(caps).map((t) => t.id), ["faults", "modules", "live", "vehicle", "readiness", "backups", "report"]);
  assert.deepEqual(tilesFor({ ...caps, readiness: false, backups: false }).map((t) => t.id), ["faults", "modules", "live", "vehicle", "report"]);
});

test("tiles: contrast matches known values", () => {
  assert.equal(Math.round(contrast("#000000", "#ffffff")), 21);
  assert.equal(contrast("#777777", "#777777"), 1);
});

test("tiles: faults list keeps modules with faults and modules that would not say", () => {
  const mods = [
    { faultCount: 0 },
    { faultCount: 2 },
    { faultCount: 0, faultsUnreadable: true },
    { faultCount: 0, faultsUnreadable: false },
  ];
  assert.deepEqual(withFaults(mods), [mods[1], mods[2]]);
});

test("tiles: the badge says read only on a real car and simulator otherwise", () => {
  assert.equal(badgeFor("enet"), "Read only");
  assert.equal(badgeFor("browser-sim"), "Simulator");
  assert.equal(badgeFor("bridge-sim"), "Simulator");
});

test("app: the screens offer no clear or write action", () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
  const text = readFileSync(join(src, "App.tsx"), "utf8");
  assert.ok(!/clearFaults|clearDtc|writeDid|\.write\(|onClick=\{[^}]*clear/i.test(text));
  assert.ok(!/<button[^>]*>\s*Clear/i.test(text));
});

test("app: the info button is a real button with a label and a dialog", () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
  const ui = readFileSync(join(src, "ui.tsx"), "utf8");
  assert.match(ui, /<button[^>]*aria-label=\{`Info: /);
  assert.match(ui, /<dialog/);
  assert.match(ui, /showModal\(\)/);
});

test("app: tile colours respect dark mode and reduced motion", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "styles.css"), "utf8");
  assert.match(css, /prefers-color-scheme: dark/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});
