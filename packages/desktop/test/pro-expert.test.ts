import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRO_ALLOWED, PRO_CHANNELS, PRO_FORBIDDEN_WORDS, IpcRejected, parseLogRead } from "../src/pro/contract.ts";
import { createProDispatcher } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { addressOfId, buildTree, findNode, label, labelParts, matches, moduleId, pathTo, tabTitle, visibleRows } from "../pro-ui/src/expert/model.ts";
import type { TNode } from "../pro-ui/src/expert/model.ts";
import { initial, reconcile, reduce, filterOf } from "../pro-ui/src/expert/state.ts";
import type { Action, ExState } from "../pro-ui/src/expert/state.ts";
import { HELP_KEYS, ignoreTarget, mapKey } from "../pro-ui/src/expert/keys.ts";
import { SECTIONS, moduleOfTab, sectionOf } from "../pro-ui/src/expert/sections.ts";
import { ageWord, stripFields, volts, writeWord } from "../pro-ui/src/expert/strip.ts";
import { KEEP, chainLine, clock, join as joinLog, rowTone } from "../pro-ui/src/expert/log.ts";
import { MODE_KEY, readGerman, readMode, writeGerman, writeMode } from "../pro-ui/src/expert/mode.ts";
import type { ScanRow } from "../pro-ui/src/expert/scan-rules.ts";
import { paletteList } from "../pro-ui/src/expert/state.ts";
import { paneHints } from "../pro-ui/src/expert/palette-rules.ts";
import type { LogEntry, SafeMode, Status, Vehicle } from "../pro-ui/src/bridge.ts";

const ui = join(import.meta.dirname, "..", "pro-ui", "src");
const src = (f: string) => readFileSync(join(ui, f), "utf8");
const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const mod = (address: number, o: Partial<Vehicle["modules"][number]> = {}): Vehicle["modules"][number] => ({
  address,
  hex: "0x" + address.toString(16).toUpperCase().padStart(2, "0"),
  name: `MOD${address.toString(16)}`,
  function: `function ${address}`,
  answered: true,
  faultCount: 0,
  activeCount: 0,
  permanentCount: 0,
  protected: false,
  ...o,
});
const vehicle = (): Vehicle => ({ vin: "WBA00000000000001", model: "BMW F30 (simulated)", adapter: { id: "sim", label: "Simulated BMW F30", grade: "simulator", note: "" }, battery: "12.8 V", modules: [mod(0x12), mod(0x40), mod(0x63, { protected: true, reason: "airbag" })] });
const tree = (): TNode[] => buildTree(vehicle());
const run = (s: ExState, ...a: Action[]): ExState => a.reduce((x, y) => reduce(x, y, tree()), s);
const type = (s: ExState, text: string): ExState => [...text].reduce((x, ch) => reduce(x, { t: "char", ch }, tree()), s);

/* ----------------------------------------------------------------- tree */

test("tree: four roots in order, German and English on each, Modules holds one node per module with seven children", () => {
  const t = tree();
  assert.deepEqual(t.map((n) => n.id), ["link", "car", "modules", "work"]);
  assert.deepEqual(t.map((n) => n.de), ["Verbindung", "Fahrzeug", "Steuergeräte", "Arbeit"]);
  const m = findNode(t, "mod:40")!;
  assert.equal(m.hex, "0x40");
  assert.deepEqual(m.children!.map((c) => c.id.split(":")[2]), ["identity", "faults", "live", "actuators", "coding", "services", "raw"]);
});

test("tree: a protected module is [X] all the way down for coding, actuators are never anything but [X], nothing is ever marked as sendable", () => {
  const t = tree();
  assert.equal(findNode(t, "mod:63")!.risk, "X");
  assert.equal(findNode(t, "mod:63:coding")!.risk, "X");
  assert.equal(findNode(t, "mod:40:coding")!.risk, "W");
  for (const m of t[2]!.children!.filter((c) => c.id.startsWith("mod:"))) assert.equal(findNode(t, `${m.id}:actuators`)!.risk, "X");
  assert.equal(findNode(t, "mod:40:raw")!.built, true);
  assert.equal(findNode(t, "mod:40:services")!.built, false);
});

test("tree: before the first scan Modules is empty and says so; there is no module to open", () => {
  const t = buildTree(undefined);
  assert.deepEqual(t[2]!.children!.map((c) => c.id), ["modules:scan"], "only the scan table: no module until one answers");
  assert.equal(t[2]!.note, "no scan yet");
});

test("tree: ids map back to addresses, and rows follow what is open", () => {
  assert.equal(addressOfId("mod:4A:faults"), 0x4a);
  assert.equal(addressOfId("work:jobs"), undefined);
  assert.equal(moduleId(0x5), "mod:05");
  const t = tree();
  assert.deepEqual(visibleRows(t, []).map((r) => r.node.id), ["link", "car", "modules", "work"]);
  assert.equal(visibleRows(t, ["modules", "mod:40"]).filter((r) => r.parent === "mod:40").length, 7);
  assert.deepEqual(pathTo(t, "mod:40:faults"), ["modules", "mod:40", "mod:40:faults"]);
});

test("tree: search matches the German or the English, the address, or the key; a filter shows matches with what is above them", () => {
  const t = tree();
  const f = findNode(t, "mod:40:faults")!;
  for (const q of ["fehler", "FAULTS", "faults", "mod:40:f"]) assert.equal(matches(f, q), true, q);
  assert.equal(matches(findNode(t, "mod:40")!, "0x40"), true);
  const rows = visibleRows(t, [], "fehlerspeicher").map((r) => r.node.id);
  assert.ok(rows.includes("modules") && rows.includes("mod:40") && rows.includes("mod:40:faults"));
  assert.ok(!rows.includes("mod:40:live") && !rows.includes("link"));
});

test("language: both shows German then English, either alone shows that one, and the German is never dropped from search", () => {
  const n = { de: "Fehlerspeicher", en: "Faults" };
  assert.equal(label(n, "both"), "Fehlerspeicher  Faults");
  assert.equal(label(n, "orig"), "Fehlerspeicher");
  assert.equal(label(n, "en"), "Faults");
  assert.equal(label({ de: "Raw", en: "Raw" }, "both"), "Raw");
  assert.equal(tabTitle(tree(), "mod:40:faults", "en"), "0x40 Faults");
  assert.equal(tabTitle(tree(), "mod:40:faults", "orig"), "0x40 Fehlerspeicher");
});

/* ----------------------------------------------------------------- reducers */

test("keys: arrows move, Right opens then steps in, Left closes then steps out", () => {
  let s = initial();
  assert.equal(s.sel, "modules");
  s = run(s, { t: "down" });
  assert.equal(s.sel, "modules:scan", "Modules starts open, the scan table first");
  s = run(s, { t: "down" });
  assert.equal(s.sel, "mod:12");
  s = run(s, { t: "down" }, { t: "down" });
  assert.equal(s.sel, "mod:63");
  s = run(s, { t: "up" }, { t: "right" });
  assert.ok(s.open.includes("mod:40"));
  s = run(s, { t: "right" });
  assert.equal(s.sel, "mod:40:identity");
  s = run(s, { t: "left" });
  assert.equal(s.sel, "mod:40");
  s = run(s, { t: "left" });
  assert.ok(!s.open.includes("mod:40"));
  s = run(s, { t: "left" });
  assert.equal(s.sel, "modules");
  // Stops at the ends.
  assert.equal(run(initial(), { t: "up" }, { t: "up" }, { t: "up" }).sel, "link");
  const last = [...Array(40)].reduce((x: ExState) => run(x, { t: "down" }), initial());
  assert.equal(last.sel, "work");
});

test("keys: Enter opens a node, then steps into it; on a leaf it opens one tab, and again only goes to that tab", () => {
  let s = run(initial(), { t: "down" }, { t: "down" }, { t: "down" }); // mod:40
  assert.equal(s.sel, "mod:40");
  s = run(s, { t: "enter" });
  assert.ok(s.open.includes("mod:40"));
  assert.deepEqual(s.tabs, ["mod:40"], "a module gets its own overview tab");
  s = run(s, { t: "enter" });
  assert.equal(s.sel, "mod:40:identity");
  s = run(s, { t: "down" }, { t: "enter" });
  assert.deepEqual(s.tabs, ["mod:40", "mod:40:faults"]);
  assert.equal(s.active, 1);
  const again = run(s, { t: "tab", n: 1 }, { t: "select", id: "mod:40:faults" });
  assert.deepEqual(again.tabs, ["mod:40", "mod:40:faults"], "no second tab for the same node");
  assert.equal(again.active, 1);
});

test("keys: Esc goes up one level, clears a filter first, and closes help before anything else", () => {
  let s = run(initial(), { t: "down" }, { t: "down" }, { t: "right" });
  s = run(s, { t: "right" });
  assert.equal(s.sel, "mod:12:identity");
  assert.equal(run(s, { t: "escape" }).sel, "mod:12");
  assert.equal(run(s, { t: "escape" }, { t: "escape" }).sel, "modules");
  assert.equal(run(s, { t: "escape" }, { t: "escape" }, { t: "escape" }).sel, "modules", "a root has nowhere higher");
  const h = run(s, { t: "help" }, { t: "down" }, { t: "escape" });
  assert.equal(h.help, false);
  assert.equal(h.sel, "mod:12:identity", "help swallowed the Down key");
});

test("g: two hex digits jump to that module, open it and choose it; no Enter needed", () => {
  let s = run(initial(), { t: "goto" });
  assert.deepEqual(s.input, { kind: "goto", buf: "" });
  s = type(s, "4");
  assert.deepEqual(s.input, { kind: "goto", buf: "4" });
  s = type(s, "0");
  assert.equal(s.input.kind, "none");
  assert.equal(s.sel, "mod:40");
  assert.ok(s.open.includes("modules") && s.open.includes("mod:40"));
  assert.equal(s.msg, "");
});

test("g: one digit then Enter pads, a module that is not there says so, Esc cancels, anything but hex is ignored", () => {
  const t = tree();
  void t;
  const pad = run(type(run(initial(), { t: "goto" }), "9"), { t: "commit" });
  assert.equal(pad.msg, "no module 0x09 on this car");
  assert.equal(pad.sel, "modules");
  const none = type(run(initial(), { t: "goto" }), "zq-");
  assert.deepEqual(none.input, { kind: "goto", buf: "" });
  const esc = run(type(run(initial(), { t: "goto" }), "4"), { t: "escape" });
  assert.equal(esc.input.kind, "none");
  assert.equal(esc.sel, "modules");
  assert.equal(run(type(run(initial(), { t: "goto" }), "99")).msg, "no module 0x99 on this car");
  assert.equal(run(run(initial(), { t: "goto" }), { t: "commit" }).input.kind, "none", "Enter on nothing just leaves");
  // The message clears on the next action.
  assert.equal(run(pad, { t: "down" }).msg, "");
});

test("/: typing filters at once, Enter keeps the filter, Esc drops it, and the chosen row stays on screen", () => {
  let s = run(initial(), { t: "filter" });
  s = type(s, "fehler");
  assert.equal(filterOf(s), "fehler");
  assert.ok(visibleRows(tree(), s.open, filterOf(s)).some((r) => r.node.id === "mod:12:faults"));
  assert.ok(visibleRows(tree(), s.open, filterOf(s)).some((r) => r.node.id === s.sel), "selection was moved onto a visible row");
  s = run(s, { t: "commit" });
  assert.equal(s.input.kind, "none");
  assert.equal(s.filter, "fehler");
  s = run(s, { t: "escape" });
  assert.equal(s.filter, "");
  // Esc while typing drops the half typed filter too.
  const half = run(type(run(initial(), { t: "filter" }), "xyz"), { t: "escape" });
  assert.equal(filterOf(half), "");
  // Backspace edits it.
  assert.equal(filterOf(run(type(run(initial(), { t: "filter" }), "ab"), { t: "backspace" })), "a");
});

test("/: a filter that matches nothing leaves the tree empty and Esc brings it back", () => {
  const s = type(run(initial(), { t: "filter" }), "qqqq");
  assert.equal(visibleRows(tree(), s.open, filterOf(s)).length, 0);
  assert.equal(filterOf(run(s, { t: "escape" })), "");
});

test("tabs: Ctrl+n goes to tab n and shows its node, Ctrl+W closes the open one, the other tabs keep their place", () => {
  const opened = run(initial(), { t: "select", id: "link" }, { t: "select", id: "car" }, { t: "select", id: "work" });
  let s = run(opened, { t: "select", id: "link:profile" }, { t: "select", id: "car:identity" });
  s = run(s, { t: "select", id: "work:jobs" });
  // Selecting a leaf opens its tab.
  assert.deepEqual(s.tabs, ["link:profile", "car:identity", "work:jobs"]);
  assert.equal(s.active, 2);
  s = run(s, { t: "tab", n: 1 });
  assert.equal(s.sel, "link:profile");
  assert.equal(run(s, { t: "tab", n: 9 }).active, 0, "no tab 9: nothing happens");
  s = run(s, { t: "closeTab" });
  assert.deepEqual(s.tabs, ["car:identity", "work:jobs"]);
  assert.equal(s.active, 0);
  const mid = run(s, { t: "closeTab", n: 2 });
  assert.deepEqual(mid.tabs, ["car:identity"]);
  assert.equal(mid.active, 0);
  const left = run(run(opened, { t: "select", id: "link:profile" }, { t: "select", id: "car:identity" }), { t: "closeTab", n: 1 });
  assert.deepEqual([left.tabs, left.active], [["car:identity"], 0]);
  assert.equal(run(left, { t: "closeTab" }, { t: "closeTab" }).active, -1);
});

test("F keys only choose where to look: F4 opens the faults of the chosen module, F3 the module list, F2 the link, F7 the log", () => {
  let s = run(initial(), { t: "fn", n: 4 });
  assert.match(s.msg, /choose a module first/);
  s = type(run(initial(), { t: "goto" }), "40");
  s = run(s, { t: "fn", n: 4 });
  assert.deepEqual(s.tabs, ["mod:40:faults"], "g 40, F4: two keys to the first useful screen");
  assert.equal(s.sel, "mod:40:faults");
  assert.equal(run(s, { t: "fn", n: 4 }).tabs.length, 1);
  assert.deepEqual(run(s, { t: "fn", n: 3 }).tabs.at(-1), "modules:scan", "F3 opens the scan table");
  assert.deepEqual(run(initial(), { t: "fn", n: 2 }).tabs, ["link:profile"]);
  assert.equal(run(initial(), { t: "fn", n: 7 }).log, true, "the log starts folded, F7 opens it");
  assert.equal(run(initial(), { t: "fn", n: 9 }).tabs.length, 0);
});

test("German names: hidden to start with, a setting brings them back, the maker's short module name always shows", () => {
  const s = initial();
  assert.deepEqual([s.lang, s.log], ["en", false]);
  assert.equal(run(s, { t: "german", on: true }).lang, "both");
  assert.equal(run(s, { t: "german", on: true }, { t: "german", on: false }).lang, "en");
  assert.deepEqual(labelParts(findNode(tree(), "mod:40:faults")!, "en"), { main: "Faults", sub: "" });
  assert.deepEqual(labelParts(findNode(tree(), "mod:40")!, "en"), { main: "function 64", sub: "MOD40" });
  const store = new Map<string, string>();
  const kept = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  assert.equal(readGerman(kept), false);
  writeGerman(kept, true);
  assert.equal(readGerman(kept), true);
});

test("search and jump find German words while German names are hidden", () => {
  const rows = visibleRows(tree(), ["modules"], "fehler").map((r) => r.node.id);
  assert.ok(rows.includes("mod:40:faults"));
  // With a module chosen, its screen opens by either name.
  const at = run(initial(), { t: "goto" }, { t: "char", ch: "4" }, { t: "char", ch: "0" });
  for (const q of ["fehler", "codierung", "live val"]) {
    const done = run(type(run(at, { t: "palette" }), q), { t: "commit" });
    assert.equal(done.tabs.length, 1, q);
    assert.match(done.tabs[0]!, /^mod:40:(faults|coding|live)$/, q);
  }
  assert.deepEqual(run(type(run(initial(), { t: "palette" }), "verbindung"), { t: "commit" }).tabs, ["link:profile"], "the Link tab opens by its German name");
  assert.deepEqual(run(type(run(initial(), { t: "palette" }), "sicherung"), { t: "commit" }).tabs, ["work:backups"]);
  const none = run(type(run(initial(), { t: "palette" }), "fehler"), { t: "commit" });
  assert.match(none.msg, /choose a module first/);
  assert.equal(none.tabs.length, 0);
});

test("a silent module never offers another module's screens under its own address", () => {
  const silent: ScanRow = { address: 0x60, hex: "0x60", short: "KOMBI", long: "instrument cluster", status: "SILENT", protected: false } as ScanRow;
  const t = buildTree(vehicle(), [silent]);
  const list = paletteList({ sel: "mod:60" }, t, "fehler");
  assert.deepEqual(list.map((c) => c.cmd.c), ["none"]);
  assert.match(list[0]!.why, /0x60 did not answer/);
});

test("the hint under the scan table names the key the table listens for", () => {
  const key = src("expert/scan-pane.tsx").match(/e\.key !== "(\w)"/)![1];
  assert.match(paneHints("modules:scan"), new RegExp(`^${key}: scan again`));
});

test("language and log keys cycle and toggle", () => {
  assert.deepEqual([1, 2, 3].map((n) => [...Array(n)].reduce((x: ExState) => run(x, { t: "lang" }), initial()).lang), ["both", "orig", "en"]);
  assert.equal(run(initial(), { t: "log" }).log, true);
});

test("a new scan that loses a module closes its tab and moves the choice, and a scan that changes nothing changes nothing", () => {
  let s = type(run(initial(), { t: "goto" }), "40");
  s = run(s, { t: "fn", n: 4 });
  const same = reconcile(s, tree());
  assert.equal(same, s);
  const smaller = buildTree({ ...vehicle(), modules: [mod(0x12)] });
  const r = reconcile(s, smaller);
  assert.deepEqual(r.tabs, []);
  assert.equal(r.active, -1);
  assert.equal(findNode(smaller, r.sel) !== undefined, true);
});

/* ----------------------------------------------------------------- keyboard mapping */

const key = (k: string, o: Partial<Parameters<typeof mapKey>[0]> = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });

test("key map: the minimal set, and nothing else is bound", () => {
  const none = { kind: "none" } as const;
  assert.deepEqual(mapKey(key("ArrowDown"), none), { t: "down" });
  assert.deepEqual(mapKey(key("Enter"), none), { t: "enter" });
  assert.deepEqual(mapKey(key("Escape"), none), { t: "escape" });
  assert.deepEqual(mapKey(key("g"), none), { t: "goto" });
  assert.deepEqual(mapKey(key("/"), none), { t: "filter" });
  assert.deepEqual(mapKey(key("?", { shiftKey: true }), none), { t: "help" });
  assert.deepEqual(mapKey(key("4", { ctrlKey: true }), none), { t: "section", n: 4 });
  assert.equal(mapKey(key("8", { ctrlKey: true }), none), undefined, "seven tabs, so Ctrl+8 is not bound");
  assert.deepEqual(mapKey(key("i"), none), { t: "insp" });
  for (const k of ["a", "x", "d", "s", "Delete", "Tab", "F11", "F12", " "]) assert.equal(mapKey(key(k), none), undefined, k);
});

test("key map: while a prompt is open every letter belongs to the prompt, even g and l and ?", () => {
  const goto = { kind: "goto", buf: "" } as const;
  const filter = { kind: "filter", buf: "" } as const;
  for (const input of [goto, filter]) {
    assert.deepEqual(mapKey(key("g"), input), { t: "char", ch: "g" });
    assert.deepEqual(mapKey(key("?"), input), { t: "char", ch: "?" });
    assert.deepEqual(mapKey(key("Backspace"), input), { t: "backspace" });
    assert.deepEqual(mapKey(key("Enter"), input), { t: "commit" });
    assert.equal(mapKey(key("ArrowDown"), input), undefined);
    assert.equal(mapKey(key("j", { ctrlKey: true }), input), undefined);
  }
});

test("key map: Alt combinations are left alone, so the stop key and the system keep working", () => {
  assert.equal(mapKey(key("s", { altKey: true, shiftKey: true }), { kind: "none" }), undefined);
  assert.equal(mapKey(key("g", { altKey: true }), { kind: "none" }), undefined);
});

test("key map: keys in a text field, a dialog, or on a focused button are not taken", () => {
  assert.equal(ignoreTarget({ tag: "INPUT", editable: false, inDialog: false }, "g"), true);
  assert.equal(ignoreTarget({ tag: "DIV", editable: true, inDialog: false }, "g"), true);
  assert.equal(ignoreTarget({ tag: "DIV", editable: false, inDialog: true }, "ArrowDown"), true);
  assert.equal(ignoreTarget({ tag: "BUTTON", editable: false, inDialog: false }, "Enter"), true);
  assert.equal(ignoreTarget({ tag: "BUTTON", editable: false, inDialog: false }, "ArrowDown"), false);
  assert.equal(ignoreTarget({ tag: "DIV", editable: false, inDialog: false }, "Enter"), false);
  assert.ok(HELP_KEYS.some(([k]) => k === "g 40") && HELP_KEYS.some(([k]) => k.includes("Alt+Shift+S")));
});

/* ----------------------------------------------------------------- status strip */

const safeMode = (o: Partial<SafeMode> = {}): SafeMode => ({ state: "safe", label: "Read-only safe mode", line: "", remainingMs: 0, scope: null, canStop: false, ...o });
const status = (o: Partial<Status> = {}): Status =>
  ({
    stage: "simulator",
    adapter: { id: "sim", label: "Simulated BMW F30", grade: "simulator", note: "" },
    connected: true,
    vin: "WBA00000000000001",
    realCarMode: false,
    realCarAck: "",
    fSeriesAck: "",
    bodyModuleFound: false,
    writesEnabled: true,
    stageMessage: "",
    unfinishedWrites: 0,
    stoppedWrites: [],
    job: null,
    safeMode: safeMode(),
    busy: false,
    carLock: { state: "free", message: "" },
    sim: { volts: 12.8, rpm: 0, speed: 0, ignition: true },
    ...o,
  }) as Status;
const f = (s: Status | undefined, v?: Vehicle, failed = false) => Object.fromEntries(stripFields(s, v, failed).map((x) => [x.key, x]));

test("strip: car, link, battery, KL15, job, mode, real car and lock, in that order, with a word for each", () => {
  assert.deepEqual(stripFields(status(), vehicle()).map((x) => x.key), ["car", "link", "bat", "kl15", "job", "mode", "real", "lock"]);
  const x = f(status(), vehicle());
  assert.equal(x.car!.value, "WBA00000000000001");
  assert.equal(x.link!.value, "SIM");
  assert.equal(x.bat!.value, "12.8V");
  assert.equal(x.kl15!.value, "on");
  assert.equal(x.job!.value, "-");
  assert.equal(x.mode!.value, "RO");
  assert.equal(x.lock!.value, "-");
});

test("strip: the safe-mode state shows as RO, RW or STOP, so armed and stopped are never missed", () => {
  assert.deepEqual(writeWord(undefined), { word: "RO", tone: "neutral" });
  assert.deepEqual(writeWord(safeMode()), { word: "RO", tone: "ok" });
  assert.deepEqual(writeWord(safeMode({ state: "armed" })), { word: "RW", tone: "warn" });
  assert.deepEqual(writeWord(safeMode({ state: "stopped" })), { word: "STOP", tone: "alert" });
  assert.equal(f(status({ safeMode: safeMode({ state: "armed" }) }))["mode"]!.value, "RW");
});

test("strip: what is not known is a question mark, never a guess; a real car's ignition is not claimed", () => {
  const real = f(status({ stage: "car", adapter: { id: "enet", label: "ENET cable", grade: "car", note: "" } as Status["adapter"] }), { ...vehicle(), battery: "Could not read the voltage, so we stop." });
  assert.equal(real.bat!.value, "?");
  assert.equal(real.bat!.tone, "warn");
  assert.equal(real.kl15!.value, "?");
  assert.equal(real.link!.value, "ENET");
  assert.equal(volts("12.8 V"), 12.8);
  assert.equal(volts("11.8 V is too low. Needs 12.4 V. Connect a charger."), 11.8);
  assert.equal(volts("no number"), null);
});

test("strip: a low battery, a running job, real car on and a lock held elsewhere each change colour and word", () => {
  const x = f(status({ sim: { volts: 11.6, rpm: 0, speed: 0, ignition: false }, job: { kind: "write", phase: "writing", cancelling: false, canCancel: true, cancelWarning: "" }, realCarMode: true, carLock: { state: "other", message: "x" } }));
  assert.equal(x.bat!.tone, "alert");
  assert.equal(x.kl15!.value, "off");
  assert.equal(x.job!.value, "write/writing");
  assert.equal(x.real!.value, "on");
  assert.equal(x.real!.tone, "alert");
  assert.equal(x.lock!.value, "other");
  assert.equal(x.lock!.tone, "alert");
});

test("strip: before the first answer it says connecting, and when the app cannot be reached it says no answer", () => {
  assert.deepEqual(stripFields(undefined, undefined).map((x) => x.value), ["connecting"]);
  assert.deepEqual(stripFields(undefined, undefined, true).map((x) => [x.value, x.tone]), [["no answer", "alert"]]);
  assert.equal(f(status({ connected: false, stage: "car" }))["link"]!.value, "none");
});

test("age words: now, seconds, minutes, hours", () => {
  assert.deepEqual([0, 1500, 12_000, 100_000, 3_600_000, 9_000_000].map(ageWord), ["now", "now", "12s", "2m", "60m", "3h"]);
});

/* ----------------------------------------------------------------- log rows */

const entry = (seq: number, o: Partial<LogEntry> = {}): LogEntry => ({ seq, t: 0, dir: "tx", target: 0x40, hex: "22 F1 90", hidden: 0, decode: "read data F190", ms: null, changes: false, hash: "abc", ...o });

test("log rows: new entries join the end once, and only the last KEEP are held", () => {
  const a = [entry(1), entry(2)];
  assert.deepEqual(joinLog(a, [entry(2), entry(3)]).map((e) => e.seq), [1, 2, 3]);
  assert.equal(joinLog(a, [entry(1)]), a, "nothing new: the same array, so nothing redraws");
  const big = Array.from({ length: KEEP }, (_, i) => entry(i + 1));
  const next = joinLog(big, [entry(KEEP + 1), entry(KEEP + 2)]);
  assert.equal(next.length, KEEP);
  assert.equal(next[0]!.seq, 3);
});

test("log rows: time, tone and the chain line", () => {
  assert.match(clock(Date.UTC(2026, 0, 1, 12, 34, 56, 78)), /^\d\d:\d\d:\d\d\.\d{3}$/);
  assert.equal(rowTone(entry(1, { dir: "err" })), "alert");
  assert.equal(rowTone(entry(1, { dir: "rx", decode: "no to read data: requestOutOfRange 0x31" })), "warn");
  assert.equal(rowTone(entry(1, { changes: true })), "warn");
  assert.equal(rowTone(entry(1)), "neutral");
  assert.match(chainLine({ count: 5, cap: 4000, dropped: 0, head: "0123456789ab", chainOk: true }), /^chain ok  5\/4000  head 01234567$/);
  assert.match(chainLine({ count: 5, cap: 4000, dropped: 2, head: "0123456789ab", chainOk: false, badSeq: 3 }), /^chain BROKEN at 3  5\/4000  dropped 2/);
});

/* ----------------------------------------------------------------- mode switch */

test("mode: Simple unless Expert was chosen; a broken store never throws", () => {
  const mem = new Map<string, string>();
  const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  assert.equal(readMode(st), "simple");
  writeMode(st, "expert");
  assert.equal(mem.get(MODE_KEY), "expert");
  assert.equal(readMode(st), "expert");
  mem.set(MODE_KEY, "something else");
  assert.equal(readMode(st), "simple");
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
  assert.equal(readMode(broken), "simple");
  assert.doesNotThrow(() => writeMode(broken, "expert"));
  assert.equal(readMode(undefined), "simple");
});

test("the switch only changes what is shown: it calls no bridge method", () => {
  const app = src("App.tsx");
  const m = /const setMode = useCallback\(([\s\S]*?)\n  \}, \[\]\);/.exec(app)![1]!;
  assert.doesNotMatch(m, /api\./);
  assert.match(app, /shownMode === "expert"/);
  assert.match(app, /<ModeSwitch mode=\{shownMode\} onChange=\{setMode\} off=\{switchOff\(status\)\} \/>/, "the Simple screens carry the switch too");
  assert.match(app, /\{stopped\}/);
  assert.equal((app.match(/<StoppedPutBack /g) ?? []).length, 1, "one definition, drawn in both modes");
  assert.match(app, /notices=\{[\s\S]*\{stopped\}/, "a stopped put-back stays on screen in Expert");
});

/* ----------------------------------------------------------------- the new channel */

test("channel: logRead is on the list, its name passes the word ban, and it takes a position and nothing else", () => {
  assert.equal(PRO_CHANNELS.logRead, "pro:log-read");
  assert.ok(PRO_ALLOWED.includes("pro:log-read"));
  for (const c of PRO_ALLOWED) assert.doesNotMatch(c, PRO_FORBIDDEN_WORDS, c);
  assert.deepEqual(parseLogRead(undefined), { since: 0 });
  assert.deepEqual(parseLogRead({ since: 12 }), { since: 12 });
  for (const bad of [{ since: -1 }, { since: 1.5 }, { since: "1" }, { since: 3e9 }, { bytes: [0x2e] }, { since: 1, filter: "x" }, [], "x", 5]) assert.throws(() => parseLogRead(bad), IpcRejected, JSON.stringify(bad));
});

test("channel: the bridge and the Electron preload name it, and the preload lists it as a plain call", () => {
  assert.match(src("bridge.ts"), /logRead: "pro:log-read"/);
  const pre = readFileSync(join(import.meta.dirname, "..", "src", "pro", "preload.cts"), "utf8");
  assert.match(pre, /logRead: \(a: unknown\) => call\("pro:log-read", a\)/);
});

test("channel: through the dispatcher the log shows the frames of a real read, redacted, with a working chain and a moving position", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pro-expert-"));
  dirs.push(dir);
  const s = new ProSession(dir);
  const d = createProDispatcher(s);
  const first = (await d.invoke(PRO_CHANNELS.logRead, undefined)) as ReturnType<ProSession["logRead"]>;
  assert.equal(first.entries.length, 0);
  assert.equal(first.chainOk, true);
  await d.invoke(PRO_CHANNELS.vehicle, undefined);
  const all = (await d.invoke(PRO_CHANNELS.logRead, {})) as ReturnType<ProSession["logRead"]>;
  assert.ok(all.entries.length > 20, `frames from the scan: ${all.entries.length}`);
  assert.ok(all.entries.some((e) => e.dir === "tx" && e.hex.startsWith("19 ")), "fault memory reads are in it");
  assert.ok(all.entries.some((e) => e.dir === "rx" && e.ms !== null));
  assert.ok(all.entries.every((e) => e.changes === false), "the look-only scan sent nothing that changes the car");
  assert.equal(all.chainOk, true);
  assert.equal(all.last, all.entries[all.entries.length - 1]!.seq);
  assert.equal(all.head.length, 12);
  assert.ok(all.entries.every((e) => e.hash.length === 12), "the renderer gets a short hash, not the chain itself");
  const next = (await d.invoke(PRO_CHANNELS.logRead, { since: all.last })) as ReturnType<ProSession["logRead"]>;
  assert.equal(next.entries.length, 0, "asking after the newest gives nothing new");
  await d.invoke(PRO_CHANNELS.faults, { target: 0x12 });
  const more = (await d.invoke(PRO_CHANNELS.logRead, { since: all.last })) as ReturnType<ProSession["logRead"]>;
  assert.ok(more.entries.length >= 2 && more.entries[0]!.seq === all.last + 1);
  await assert.rejects(d.invoke(PRO_CHANNELS.logRead, { since: 0, bytes: [0x2e] }), /unknown field/);
});

test("channel: a coding job on the pretend car shows its write in the log, marked as changing the car, and the chain still holds", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pro-expert-"));
  dirs.push(dir);
  const s = new ProSession(dir);
  const plan = await s.codingPlan("drl-night-dim", 2);
  assert.ok(plan.proposal);
  const done = await s.codingApply(plan.proposal!.id, "Sim Tester");
  assert.equal(done.job.state, "done");
  const r = s.logRead(0);
  const writes = r.entries.filter((e) => e.dir === "tx" && e.hex.startsWith("2E "));
  assert.ok(writes.length >= 1, "the write went through the one door and was written down");
  assert.ok(writes.every((e) => e.changes));
  assert.equal(r.chainOk, true);
  const unlock = r.entries.filter((e) => /^(27|67) /.test(e.hex));
  assert.ok(unlock.length > 0, "the run did unlock, so the check means something");
  assert.ok(unlock.every((e) => /^(27|67) [0-9A-F]{2}( •+)?$/.test(e.hex)), "no unlock data in any entry");
});

/* ----------------------------------------------------------------- import boundary and repo rules */

const expertFiles = (): string[] => readdirSync(join(ui, "expert")).filter((f) => /\.(ts|tsx)$/.test(f));

function imports(code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?\sfrom\s+["']([^"']+)["']/g)) out.push(m[1]!);
  for (const m of code.matchAll(/(?:^|\n)\s*import\s+["']([^"']+)["']/g)) out.push(m[1]!);
  for (const m of code.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) out.push(m[1]!);
  for (const m of code.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)) out.push(m[1]!);
  return out;
}

test("import boundary: Expert files may reach the car only through the Pro bridge", () => {
  const files = expertFiles();
  assert.ok(files.length >= 8, "the folder is there and has its files");
  const allowedBare = new Set(["react", "@opendiag/ui"]);
  // The bridge, and the pure strip rules that only read the bridge's types. Nothing that touches a link, a job or the vault.
  const allowedUp = new Set(["../bridge.ts", "../safe-mode.ts"]);
  const seen: string[] = [];
  for (const f of files) {
    for (const spec of imports(src(`expert/${f}`))) {
      seen.push(spec);
      const ok = allowedBare.has(spec) || allowedUp.has(spec) || /^\.\/[a-z-]+\.(ts|tsx|css)$/i.test(spec);
      assert.ok(ok, `${f} imports ${spec}`);
      assert.doesNotMatch(spec, /core|desktop\/src|\/link\.ts|jobs|vault|session|contract|handlers|node:/i, `${f} imports ${spec}`);
    }
  }
  assert.ok(seen.includes("../bridge.ts"), "the check sees the real imports");
  // The two helper files it may reach read only types and plain values from the bridge file.
  for (const f of ["safe-mode.ts"]) for (const spec of imports(src(f))) assert.ok(spec === "./bridge.ts", `${f} imports ${spec}`);
  // And the bridge itself is types from core plus fetch to the helper: no runtime import of car code.
  for (const m of src("bridge.ts").matchAll(/(?:^|\n)import\s+(?!type)[^;]*from/g)) assert.fail(`bridge.ts has a runtime import: ${m[0]}`);
});

test("import boundary: the check catches what it should", () => {
  assert.deepEqual(imports(`import { a } from "../../../core/src/pro/jobs.ts";\nimport type { B } from "x";\nexport * from "./y.ts";\nconst z = await import("../vault.ts");\nimport "./c.css";`), ["../../../core/src/pro/jobs.ts", "x", "./y.ts", "./c.css", "../vault.ts"]);
});

test("look only: no Expert file calls anything that changes the car or names a write; connect lives in the Link screen alone", () => {
  const banned = /\.(codingApply|codingPlan|codingUndo|clearRun|clearPlan|realCar|sim|recover|leaveStopped)\s*\(/;
  for (const f of expertFiles()) {
    const code = src(`expert/${f}`);
    assert.doesNotMatch(code, banned, f);
    assert.doesNotMatch(code, /\bfetch\(|XMLHttpRequest|WebSocket|ipcRenderer|opendiagPro/, f);
    // Opening a connection is not a write, but it is the one new action here, so it has one home.
    if (f !== "link-screen.tsx") assert.doesNotMatch(code, /\.connect\s*\(/, f);
  }
  // The calls that act: Stop writing (turns writing off), connect (Link screen only), saving and deleting the owner's own profiles, and the manual update check (network, refused by main while a car or job is active). Everything else reads.
  const calls = new Set<string>();
  for (const f of expertFiles()) for (const m of src(`expert/${f}`).matchAll(/\bapi\.([a-zA-Z]+)\(/g)) calls.add(m[1]!);
  assert.deepEqual([...calls].sort(), ["codingView", "connect", "disarm", "faultRecord", "faults", "findAdapters", "historyView", "linkRead", "logRead", "lookFrame", "profileDrop", "profileList", "profileSave", "rulesRead", "rulesSave", "scanRead", "sourcesRead", "srsRead", "updateCheck", "updateOpen", "valueProbe", "valueRead", "valueStop", "vault"]);
});

test("repo rules: Expert source has no inline style, no hex colour, no 'linear', no animation, and motion only on transform and opacity", () => {
  for (const f of [...expertFiles().filter((x) => x.endsWith(".tsx")).map((x) => `expert/${x}`), "App.tsx"]) assert.doesNotMatch(src(f), /\bstyle=/, `${f} has an inline style`);
  const css = src("expert/expert.css");
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "a hex colour");
  assert.doesNotMatch(css, /linear/i);
  assert.doesNotMatch(css, /animation:|@keyframes/);
  for (const m of css.matchAll(/transition:\s*([^;]+);/g)) assert.match(m[1]!, /^(none|transform|opacity|clip-path)\b/, m[0]);
  for (const m of css.matchAll(/(?:rgb|rgba|hsl)\(/g)) assert.fail(`a colour function outside the tokens: ${m[0]}`);
});

test("repo rules: the words the public site bans are not in the Expert text either way round (safe, brick, guarantee)", () => {
  // The app may say "safe mode" (the merged strip does). The Expert files add none of their own.
  for (const f of expertFiles()) assert.doesNotMatch(src(`expert/${f}`), /\b(safely|brick(ed)?|guarantee[ds]?)\b/i, f);
});

test("every built leaf in the tree has its own pane, and the rest say so in one line", () => {
  const p = src("expert/panes.tsx");
  for (const id of ["link:profile", "link:trace", "modules:scan", "car:identity", "work:jobs", "work:backups", "work:sources"]) assert.match(p, new RegExp(`"${id}"`), id);
  assert.match(p, /sub === "identity"/);
  assert.match(p, /sub === "faults"/);
  assert.match(p, /sub === "live"/);
  // Everything marked as not built goes to the one empty pane, which says so in one line.
  const t = tree();
  const unbuilt: string[] = [];
  const walk = (n: TNode) => { if (!n.built) unbuilt.push(n.id); n.children?.forEach(walk); };
  t.forEach(walk);
  assert.ok(unbuilt.includes("mod:40:services") && unbuilt.includes("work:journal") && !unbuilt.includes("mod:40:raw"));
  assert.ok(pathTo(t, "work:journal").length === 2);
});

/* ----------------------------------------------------------------- the tab bar */

test("tab bar: seven tabs in a fixed order, plain name first, German second, and the F keys still open the same ones", () => {
  assert.deepEqual(SECTIONS.map((x) => x.word), ["Faults", "Live values", "Coding", "Raw frames", "Scan", "Link", "Rules"]);
  assert.deepEqual(SECTIONS.map((x) => x.de), ["Fehlerspeicher", "Istwerte", "Codierung", "Rohdaten", "Verbau", "Verbindung", "Ignorieren"]);
  assert.deepEqual(SECTIONS.filter((x) => x.needsModule).map((x) => x.id), ["faults", "live", "coding", "raw"]);
  assert.deepEqual(SECTIONS.map((x) => x.fn), [4, 5, 6, 9, 3, 2, 8]);
  // Each tab opens exactly what its F key opens, with the same state after.
  let base = type(run(initial(), { t: "goto" }), "40");
  SECTIONS.forEach((sec, i) => assert.deepEqual(run(base, { t: "section", n: i + 1 }), run(base, { t: "fn", n: sec.fn }), sec.id));
  assert.equal(run(base, { t: "section", n: 8 }), base, "no eighth tab");
  base = run(base, { t: "section", n: 1 });
  assert.equal(sectionOf(base.tabs[base.active])?.id, "faults");
  assert.equal(moduleOfTab(base.tabs[base.active]), "mod:40");
  assert.equal(sectionOf("mod:40:identity"), undefined, "identity is not one of the seven: it gets a closable tab of its own");
  assert.equal(sectionOf("work:jobs"), undefined);
  assert.match(run(initial(), { t: "section", n: 3 }).msg, /Coding: choose a module first/);
});

test("details column folds, and plain labels put the English name first", () => {
  assert.equal(initial().insp, true);
  assert.equal(run(initial(), { t: "insp" }).insp, false);
  assert.deepEqual(labelParts({ de: "Fehlerspeicher", en: "Faults" }, "both"), { main: "Faults", sub: "Fehlerspeicher" });
  assert.deepEqual(labelParts({ de: "Fehlerspeicher", en: "Faults" }, "orig"), { main: "Fehlerspeicher", sub: "" });
  assert.deepEqual(labelParts({ de: "Raw", en: "Raw" }, "both"), { main: "Raw", sub: "" });
  assert.equal(ignoreTarget({ tag: "BUTTON", editable: false, inDialog: false, inTablist: true }, "ArrowRight"), true, "Left and Right belong to the tab bar");
  assert.equal(ignoreTarget({ tag: "BUTTON", editable: false, inDialog: false, inTablist: true }, "ArrowDown"), false);
});

test("tab bar source: a real tablist with tabs and a tabpanel, no function key footer", () => {
  const app = src("expert/ExpertApp.tsx");
  assert.match(app, /role="tablist"/);
  assert.match(app, /role="tab"/);
  assert.match(app, /role="tabpanel"/);
  assert.match(app, /aria-selected=/);
  assert.doesNotMatch(app, /Function keys|FKEYS|ex-fkeys/);
});

test("tab bar semantics: close buttons out of tab order, wrappers presentational, Delete closes, tree tooltip, short hint", () => {
  const src = readFileSync(new URL("../pro-ui/src/expert/ExpertApp.tsx", import.meta.url), "utf8");
  assert.match(src, /role="presentation" className=\{`ex-tab ex-tab-x/);
  assert.match(src, /tabIndex=\{-1\} className="ex-x"/);
  assert.ok(src.includes('"Delete"'));
  assert.match(src, /ex-n-l" title=/);
  assert.ok(src.includes("Pick a module on the left, then a tab."));
});
