import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { adapterStatus, buildNav, moduleState, navIdFor, screenForNav, withFaults } from "../src/screen.ts";
import type { ModuleRow } from "../src/data/session.ts";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "src");
const caps = { live: true, readiness: true, settings: true, backups: true };
const mod = (address: number, faultCount: number, extra: Partial<ModuleRow> = {}): ModuleRow => ({ address, name: `Module ${address}`, safetyCritical: false, faultCount, ...extra });

const ids = (nav: ReturnType<typeof buildNav>) => nav.flatMap((g) => g.items.map((i) => i.id));

test("nav: a simulator in the browser lists every area, then Settings", () => {
  assert.deepEqual(ids(buildNav({ desktop: false, caps, mods: undefined, enet: false })), ["car", "faults", "live", "modules", "vehicle", "readiness", "report", "backups", "prefs"]);
});

test("nav: areas the connection cannot do are left out, not greyed", () => {
  const nav = buildNav({ desktop: false, caps: { ...caps, readiness: false, backups: false, live: false }, mods: undefined, enet: true });
  assert.deepEqual(ids(nav), ["car", "faults", "modules", "vehicle", "report", "prefs"]);
});

test("nav: the Mac app offers Connect and Doctor before a car is open, Doctor after", () => {
  assert.deepEqual(ids(buildNav({ desktop: true, caps: undefined, mods: undefined, enet: false })), ["connect", "doctor", "prefs"]);
  assert.ok(ids(buildNav({ desktop: true, caps, mods: undefined, enet: true })).includes("doctor"));
  assert.ok(!ids(buildNav({ desktop: true, caps, mods: undefined, enet: true })).includes("connect"));
});

test("nav: Faults shows a count and holds the modules that have faults", () => {
  const mods = [mod(0x12, 2), mod(0x00, 0), mod(0x29, 0, { faultsUnreadable: true })];
  const faults = buildNav({ desktop: false, caps, mods, enet: false })[0]!.items.find((i) => i.id === "faults")!;
  assert.equal(faults.badge, "2");
  assert.deepEqual(faults.children?.map((c) => c.id), ["faults:12", "faults:29"]);
});

test("nav: ids open the right screen and the right item is lit", () => {
  const mods = [mod(0x12, 2)];
  assert.deepEqual(screenForNav("faults", mods), { name: "faults" });
  assert.deepEqual(screenForNav("car", mods), { name: "home" });
  assert.equal(screenForNav("nope", mods), undefined);
  const m = screenForNav("faults:12", mods);
  assert.equal(m?.name, "module");
  assert.equal(navIdFor(m!), "faults:12");
  assert.equal(navIdFor({ name: "module", mod: mods[0]! }), "modules");
  assert.equal(navIdFor({ name: "home" }), "car");
  assert.equal(navIdFor({ name: "settings", mod: mods[0]! }), "modules");
});

test("status: the top bar always says a word", () => {
  assert.deepEqual(adapterStatus(undefined, null), { word: "Not connected", tone: "neutral" });
  assert.deepEqual(adapterStatus("browser-sim", null), { word: "Simulator", tone: "info" });
  assert.deepEqual(adapterStatus("bridge-sim", null), { word: "Simulator", tone: "info" });
  assert.deepEqual(adapterStatus("enet", { word: "Linked", tone: "ok" }), { word: "Linked", tone: "ok" });
  assert.deepEqual(adapterStatus("enet", { word: "Lost", tone: "bad" }), { word: "Lost", tone: "alert" });
  assert.deepEqual(adapterStatus("enet", { word: "Weak", tone: "bad" }), { word: "Weak", tone: "warn" });
});

test("status: a module says OK, a count, or that it would not say", () => {
  assert.deepEqual(moduleState({ faultCount: 0 }), { word: "OK", tone: "ok" });
  assert.deepEqual(moduleState({ faultCount: 1 }), { word: "1 fault", tone: "warn" });
  assert.deepEqual(moduleState({ faultCount: 3 }), { word: "3 faults", tone: "warn" });
  assert.deepEqual(moduleState({ faultCount: 0, faultsUnreadable: true }), { word: "Unreadable", tone: "alert" });
});

test("faults: the list keeps modules with faults and modules that would not say", () => {
  const mods = [{ faultCount: 0 }, { faultCount: 2 }, { faultCount: 0, faultsUnreadable: true }, { faultCount: 0, faultsUnreadable: false }];
  assert.deepEqual(withFaults(mods), [mods[1], mods[2]]);
});

function sources(): { file: string; text: string }[] {
  return readdirSync(src).filter((f) => /\.(ts|tsx)$/.test(f)).map((file) => ({ file, text: readFileSync(join(src, file), "utf8") }));
}

test("app: the screens offer no clear or write action", () => {
  for (const { file, text } of sources()) {
    assert.ok(!/clearFaults|clearDtc|writeDid|\.write\(|onClick=\{[^}]*clear/i.test(text), file);
    assert.ok(!/<(Button|button)[^>]*>\s*Clear/i.test(text), file);
  }
});

test("app: the info button is a real button with a label that opens a dialog", () => {
  const bits = readFileSync(join(src, "bits.tsx"), "utf8");
  assert.match(bits, /<button[^>]*aria-label=\{`Info: /);
  assert.match(bits, /aria-haspopup="dialog"/);
  assert.match(bits, /<Dialog/);
  assert.match(bits, /<Tooltip/);
});

test("app: no inline style attributes (the page runs under style-src 'self')", () => {
  for (const { file, text } of sources()) {
    assert.doesNotMatch(text, /\bstyle=\{/, file);
    assert.doesNotMatch(text, /\bstyle="/, file);
  }
});

test("app: builds on the shared library, with no colours or fonts of its own", () => {
  const main = readFileSync(join(src, "main.tsx"), "utf8");
  assert.match(main, /@opendiag\/ui\/styles\.css/);
  const css = readFileSync(join(src, "app.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|font-family|@font-face|box-shadow/i);
  assert.ok(existsSync(join(src, "..", "..", "ui", "src", "fonts", "OFL-Inter.txt")));
});

test("app: no leftover home tiles or old font", () => {
  for (const { file, text } of sources()) assert.doesNotMatch(text, /IBM Plex|tile-label|tilesFor/, file);
});
