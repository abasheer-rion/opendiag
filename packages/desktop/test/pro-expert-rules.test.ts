// Expert slice 8: the command palette, the F-key footer, the Rules screen and a scripted keyboard walk. Rules are view
// filters (hide, rule A) and read-skip rules only. They never reach the checks, Simple, a snapshot, a report or an export,
// and never emissions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRO_ALLOWED, PRO_CHANNELS, PRO_FORBIDDEN_WORDS, IpcRejected, parseRulesSave } from "../src/pro/contract.ts";
import { createProDispatcher } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { buildTree, findNode } from "../pro-ui/src/expert/model.ts";
import type { TNode } from "../pro-ui/src/expert/model.ts";
import { initial, moduleAddresses, paletteList, reduce } from "../pro-ui/src/expert/state.ts";
import type { Action, ExState } from "../pro-ui/src/expert/state.ts";
import { HELP_KEYS, mapKey } from "../pro-ui/src/expert/keys.ts";
import { FKEYS, MAX_CANDIDATES, SIMPLE_ROUTE, VERBS, asAddress, asCode, asDid, candidates, paneHints } from "../pro-ui/src/expert/palette-rules.ts";
import { MAX_RULES, Subjects, checkRule, checkRules, exportText, hiddenModules, hidesDid, hidesFault, isEmissionsModule, ruleWords, sanitise, skippedModules, skipsDid } from "../pro-ui/src/expert/rules-rules.ts";
import type { Rule } from "../pro-ui/src/expert/rules-rules.ts";
import { exportText as consoleExport } from "../pro-ui/src/expert/console-rules.ts";
import { buildScanRows } from "../pro-ui/src/expert/scan-rules.ts";
import type { Vehicle } from "../pro-ui/src/bridge.ts";

const ui = join(import.meta.dirname, "..", "pro-ui", "src");
const src = (f: string) => readFileSync(join(ui, f), "utf8");
const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pro-rules-"));
  dirs.push(d);
  return d;
};
const mod = (address: number, o: Partial<Vehicle["modules"][number]> = {}): Vehicle["modules"][number] => ({ address, hex: `0x${address.toString(16).toUpperCase().padStart(2, "0")}`, name: `M${address}`, function: `function ${address}`, answered: true, faultCount: 0, activeCount: 0, permanentCount: 0, protected: false, ...o });
const vehicle = (): Vehicle => ({ vin: "WBA00000000000001", model: "BMW F30 (simulated)", adapter: { id: "sim", label: "Simulated BMW F30", grade: "simulator", note: "" }, battery: "12.8 V", modules: [mod(0x12), mod(0x40), mod(0x63, { protected: true, reason: "airbag" })] });
const tree = (hidden?: ReadonlySet<number>): TNode[] => buildTree(vehicle(), undefined, hidden);
const key = (k: string, o: Partial<Parameters<typeof mapKey>[0]> = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });

/* ----------------------------------------------------------------- rules: only hide and skip, never emissions */

test("rules: only two kinds exist, a rule is one small object, and nothing else is accepted", () => {
  assert.deepEqual(checkRule({ kind: "hide", what: "module", module: 0x40 }), { ok: true, rule: { kind: "hide", what: "module", module: 0x40 } });
  assert.equal(checkRule({ kind: "skip", what: "module", module: 0x40 }).ok, true);
  for (const bad of [null, 5, [], {}, { kind: "delete", what: "module", module: 0x40 }, { kind: "hide", what: "frame", module: 1 }, { kind: "hide", what: "module" }, { kind: "hide", what: "module", module: 256 }, { kind: "hide", what: "module", module: 0x40, extra: 1 }, { kind: "hide", what: "module", module: 0x40, did: 1 }, { kind: "hide", what: "module", module: 0x40, note: "a\nb" }, { kind: "hide", what: "did", did: 0x10000 }, { kind: "hide", what: "did", did: 1, code: "480A01" }]) {
    assert.equal(checkRule(bad).ok, false, JSON.stringify(bad));
  }
  assert.equal(checkRule({ kind: "skip", what: "fault", module: 0x40, code: "480A01" }).ok, false, "a fault code cannot be skipped");
  assert.equal(checkRule({ kind: "hide", what: "fault", module: 0x40, code: "480a01" }).ok && true, true);
  assert.deepEqual((checkRule({ kind: "hide", what: "fault", module: 0x40, code: "480a01" }) as { rule: Rule }).rule.code, "480A01");
  assert.equal(checkRule({ kind: "hide", what: "fault", code: "480A01" }).ok, false, "a code is hidden for one module");
});

test("rules: emissions are refused whatever the kind, the module or the code letter", () => {
  for (const m of [0x12, 0x7e0, 0x7e8, 0x7ef, 0x7df]) {
    assert.equal(isEmissionsModule(m), true);
  }
  for (const m of [0x12, 0x7df]) {
    for (const kind of ["hide", "skip"]) for (const what of [{ what: "module" }, { what: "did", did: 0xf190 }]) {
      assert.equal(checkRule({ kind, ...what, module: m }).ok, false, `${kind} ${JSON.stringify(what)} ${m}`);
    }
    assert.equal(checkRule({ kind: "hide", what: "fault", module: m, code: "480A01" }).ok, false);
  }
  assert.equal(checkRule({ kind: "hide", what: "module", module: 0x7e8 }).ok, false);
  for (const letter of ["P0420", "U0100", "C0035", "B1000"]) assert.equal(checkRule({ kind: "hide", what: "fault", module: 0x40, code: letter }).ok, false, letter);
  assert.equal(isEmissionsModule(0x40), false);
});

test("rules: the matchers answer no for an emissions module even when a hand-edited file holds a rule for it", () => {
  const forged = [{ kind: "hide", what: "module", module: 0x12 }, { kind: "skip", what: "module", module: 0x12 }, { kind: "hide", what: "fault", module: 0x12, code: "480A01" }, { kind: "skip", what: "did", module: 0x12, did: 0xf190 }, { kind: "hide", what: "did", module: 0x12, did: 0xf190 }] as Rule[];
  assert.equal(hiddenModules(forged).size, 0);
  assert.equal(skippedModules(forged).size, 0);
  assert.equal(hidesFault(forged, 0x12, "480A01"), false);
  assert.equal(skipsDid(forged, 0x12, 0xf190), false);
  assert.equal(hidesDid(forged, 0x12, 0xf190), false);
  assert.deepEqual(sanitise(forged), { rules: [], dropped: 5 });
  // And one that is hidden for another module is hidden there only, never for the permanent kind.
  const r: Rule[] = [{ kind: "hide", what: "fault", module: 0x40, code: "480A01" }];
  assert.equal(hidesFault(r, 0x40, "48 0A 01"), true);
  assert.equal(hidesFault(r, 0x41, "480A01"), false);
  assert.equal(hidesFault(r, 0x40, "480A01", true), false, "an emissions row is never hidden");
});

test("rules: matchers, duplicate and size limits, words and the export text", () => {
  const rules: Rule[] = [
    { kind: "hide", what: "module", module: 0x40, note: "bench" },
    { kind: "skip", what: "module", module: 0x41 },
    { kind: "skip", what: "did", did: 0xf190 },
    { kind: "hide", what: "did", module: 0x40, did: 0x5000 },
  ];
  assert.deepEqual([...hiddenModules(rules)], [0x40]);
  assert.deepEqual([...skippedModules(rules)], [0x41]);
  assert.equal(skipsDid(rules, 0x63, 0xf190), true);
  assert.equal(skipsDid(rules, 0x63, 0xf191), false);
  assert.equal(hidesDid(rules, 0x40, 0x5000), true);
  assert.equal(hidesDid(rules, 0x41, 0x5000), false);
  assert.match(ruleWords(rules[0]!), /hide module 0x40/);
  assert.match(ruleWords(rules[2]!), /skip reading identifier F190 of every module/);
  assert.equal(checkRules([rules[0], rules[0]]).ok, false);
  assert.equal(checkRules(Array.from({ length: MAX_RULES + 1 }, (_, i) => ({ kind: "hide", what: "module", module: i + 0x20 }))).ok, false);
  assert.equal(checkRules(Array.from({ length: MAX_RULES }, (_, i) => ({ kind: "hide", what: "module", module: i + 0x20 }))).ok, true);
  const text = exportText(rules, "WBA00000000000001");
  assert.match(text, /car WBA00000000000001/);
  assert.equal(text.split("\n").length, 2 + rules.length);
  assert.match(text, /# bench/);
});

test("rules: what each rule matches now comes from what the window has seen, and clears with the car", () => {
  const s = new Subjects();
  const r: Rule = { kind: "hide", what: "fault", module: 0x40, code: "480A01" };
  assert.deepEqual(s.count(r), { matches: 0, seen: 0 });
  s.noteModules([0x40, 0x41]);
  s.noteFaults(0x40, ["48 0A 01", "9C4A02"]);
  s.noteDids(0x40, [0x5000, 0xf190]);
  s.noteDids(0x41, [0xf190]);
  assert.deepEqual(s.count(r), { matches: 1, seen: 2 });
  assert.deepEqual(s.count({ kind: "skip", what: "did", did: 0xf190 }), { matches: 2, seen: 3 });
  assert.deepEqual(s.count({ kind: "skip", what: "did", module: 0x41, did: 0xf190 }), { matches: 1, seen: 3 });
  assert.deepEqual(s.count({ kind: "hide", what: "module", module: 0x41 }), { matches: 1, seen: 2 });
  s.noteFaults(0x40, []);
  assert.equal(s.count(r).matches, 0);
  s.clear();
  assert.deepEqual(s.count({ kind: "hide", what: "module", module: 0x41 }), { matches: 0, seen: 0 });
});

/* ----------------------------------------------------------------- the tree and the scan table */

test("tree: a hide rule leaves a module out of the tree and says how many; the other modules stay", () => {
  const all = tree();
  const less = tree(new Set([0x40]));
  assert.ok(findNode(all, "mod:40"));
  assert.equal(findNode(less, "mod:40"), undefined);
  assert.ok(findNode(less, "mod:63"));
  assert.match(findNode(less, "modules")!.note ?? "", /1 hidden by rules/);
  assert.equal(findNode(all, "modules")!.note, undefined);
  const w = findNode(all, "work:rules")!;
  assert.equal(w.built, true);
  assert.equal(w.de, "Ignorieren");
  assert.equal(w.risk, "R");
});

test("scan table: a read-skip module is a SKIP row drawn from the rule, not from a silent answer", () => {
  const known = [{ address: 0x40, short: "FEM", long: "Body", safety: "", confidence: "high", protected: false }] as never;
  const rows = buildScanRows(known, [], [], { readSkip: new Set([0x40]) });
  const r = rows.find((x) => x.address === 0x40)!;
  assert.equal(r.status, "SKIP");
  assert.equal(r.skippedBy, "rule");
});

/* ----------------------------------------------------------------- the palette parser */

const facts = { modules: [0x12, 0x40, 0x63], chosen: 0x40 as number | undefined };

test("palette: an address, an identifier and a fault code each go to the pane that shows them", () => {
  assert.equal(asAddress("40"), 0x40);
  assert.equal(asAddress("0x4"), 4);
  assert.equal(asAddress("123"), undefined);
  assert.equal(asDid("f190"), 0xf190);
  assert.equal(asDid("F19"), undefined);
  assert.equal(asCode("480a01"), "480A01");
  assert.equal(asCode("P0420"), "P0420");
  assert.equal(asCode("F190"), undefined);
  const m = candidates("40", facts)[0]!;
  assert.deepEqual(m.cmd, { c: "module", address: 0x40 });
  assert.equal(m.why, "");
  assert.match(candidates("99", facts)[0]!.why, /no module 0x99/);
  const d = candidates("F190", facts)[0]!;
  assert.deepEqual(d.cmd, { c: "sub", sub: "live", did: 0xf190 });
  const c = candidates("P0420", facts)[0]!;
  assert.deepEqual(c.cmd, { c: "sub", sub: "faults", code: "P0420" });
  assert.match(candidates("F190", { ...facts, chosen: undefined })[0]!.why, /choose a module first/);
  assert.ok(candidates("zzz", facts)[0]!.text.startsWith("nothing matches"));
  assert.ok(candidates("", facts).length > 0 && candidates("", facts).length <= MAX_CANDIDATES);
});

test("palette: the verbs go to screens of this window; four of them only open the Simple screen of the same name", () => {
  assert.deepEqual(candidates("connect", facts)[0]!.cmd, { c: "fn", n: 2 });
  assert.deepEqual(candidates("scan", facts)[0]!.cmd, { c: "fn", n: 3 });
  assert.deepEqual(candidates("open 63", facts)[0]!.cmd, { c: "module", address: 0x63 });
  assert.deepEqual(candidates("read F190", facts)[0]!.cmd, { c: "sub", sub: "live", did: 0xf190 });
  assert.deepEqual(candidates("read 480A01", facts)[0]!.cmd, { c: "sub", sub: "faults", code: "480A01" });
  assert.deepEqual(candidates("diff", facts)[0]!.cmd, { c: "sub", sub: "coding" });
  assert.deepEqual(candidates("export", facts)[0]!.cmd, { c: "sub", sub: "raw" });
  assert.deepEqual(candidates("filter fem", facts)[0]!.cmd, { c: "filter", text: "fem" });
  for (const [verb, route] of [["backup", "backups"], ["restore", "backups"], ["clear", "faults"], ["code", "coding"]] as const) {
    const c = candidates(verb, facts)[0]!;
    assert.deepEqual(c.cmd, { c: "simple", route }, verb);
    assert.equal(SIMPLE_ROUTE[verb], route);
    assert.match(c.text, /does not/);
  }
  // Every command any phrase can produce is one of these kinds. None of them is a request to the car.
  const allowed = new Set(["module", "node", "sub", "fn", "filter", "simple", "rule", "none"]);
  const phrases = [...VERBS.flatMap((v) => [v, `${v} 40`, `${v} F190`, `${v} 480A01`, `${v} code 480A01`, `${v} did F190`]), "40", "F190", "480A01", "P0420", "x", ""];
  for (const p of phrases) for (const c of candidates(p, facts)) assert.ok(allowed.has(c.cmd.c), `${p}: ${c.cmd.c}`);
});

test("palette: ignore makes a hide rule (A) only, never a skip rule, and never one for emissions", () => {
  const made = (p: string, f = facts) => candidates(p, f).map((c) => c.cmd).filter((c) => c.c === "rule") as { c: "rule"; rule: Rule }[];
  assert.deepEqual(made("ignore")[0]!.rule, { kind: "hide", what: "module", module: 0x40 });
  assert.deepEqual(made("ignore 63")[0]!.rule, { kind: "hide", what: "module", module: 0x63 });
  assert.deepEqual(made("ignore code 480a01")[0]!.rule, { kind: "hide", what: "fault", module: 0x40, code: "480A01" });
  assert.deepEqual(made("ignore did f190")[0]!.rule, { kind: "hide", what: "did", module: 0x40, did: 0xf190 });
  assert.deepEqual(made("ignore did f190", { ...facts, chosen: undefined })[0]!.rule, { kind: "hide", what: "did", did: 0xf190 });
  // Emissions and bad input: a candidate that says why, and no rule.
  assert.equal(made("ignore 12").length, 0);
  assert.match(candidates("ignore 12", facts)[0]!.why, /emissions/);
  assert.equal(made("ignore", { ...facts, chosen: 0x12 }).length, 0);
  assert.equal(made("ignore code P0420").length, 0);
  assert.equal(made("ignore code zz").length, 0);
  assert.equal(made("ignore did 12").length, 0);
  assert.equal(made("ignore code 480A01", { ...facts, chosen: undefined }).length, 0);
  // Whatever the phrase, a rule from the palette is always kind hide.
  for (const p of ["ignore skip 40", "ignore skip", "ignore code 480A01 skip", "skip 40", "ignore did F190 skip"]) for (const c of made(p)) assert.equal(c.rule.kind, "hide");
  assert.doesNotMatch(src("expert/palette-rules.ts"), /kind:\s*"skip"/);
});

test("function keys stay bound (not drawn): ten keys in order, the ones that need a module are marked, every pane has a hint", () => {
  assert.deepEqual(FKEYS.map((k) => k.key), ["F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10"]);
  assert.deepEqual(FKEYS.filter((k) => k.needsModule).map((k) => k.key), ["F4", "F5", "F6", "F9"]);
  assert.deepEqual(FKEYS.map((k) => k.word), ["help", "link", "scan", "faults", "live", "coding", "log", "rules", "raw", "palette"]);
  for (const id of [undefined, "modules:scan", "work:rules", "mod:40:faults", "mod:40:live", "mod:40:coding", "mod:40:raw", "mod:40:identity"]) assert.ok(paneHints(id).length > 0 && paneHints(id).length < 80, String(id));
  assert.ok(HELP_KEYS.some(([k]) => k.includes("F8")) && HELP_KEYS.some(([k]) => k.includes("Ctrl+K")));
});

/* ----------------------------------------------------------------- the keys, and a scripted walk */

const press = (s: ExState, t: ExState["input"] | undefined, k: string, o: Partial<Parameters<typeof mapKey>[0]> = {}): ExState => {
  const a = mapKey(key(k, o), s.input);
  void t;
  return a ? reduce(s, a, tree()) : s;
};
const keys = (s: ExState, ...ks: string[]): ExState => ks.reduce((x, k) => press(x, undefined, k), s);
const typed = (s: ExState, text: string): ExState => [...text].reduce((x, ch) => press(x, undefined, ch), s);

test("keys: F6 F8 F9 F10, Ctrl+K and the colon are bound; a letter is still a letter while the palette is open", () => {
  const none = { kind: "none" } as const;
  assert.deepEqual(mapKey(key("F6"), none), { t: "fn", n: 6 });
  assert.deepEqual(mapKey(key("F8"), none), { t: "fn", n: 8 });
  assert.deepEqual(mapKey(key("F9"), none), { t: "fn", n: 9 });
  assert.deepEqual(mapKey(key("F10"), none), { t: "fn", n: 10 });
  assert.deepEqual(mapKey(key("k", { ctrlKey: true }), none), { t: "palette" });
  assert.deepEqual(mapKey(key(":", { shiftKey: true }), none), { t: "palette" });
  const pal = { kind: "palette", buf: "", sel: 0 } as const;
  assert.deepEqual(mapKey(key("g"), pal), { t: "char", ch: "g" });
  assert.deepEqual(mapKey(key("ArrowDown"), pal), { t: "palDown" });
  assert.deepEqual(mapKey(key("ArrowUp"), pal), { t: "palUp" });
  assert.deepEqual(mapKey(key("Tab"), pal), { t: "palTab" });
  assert.deepEqual(mapKey(key("Enter"), pal), { t: "commit" });
  assert.deepEqual(mapKey(key("Escape"), pal), { t: "escape" });
  assert.equal(mapKey(key("Tab"), none), undefined);
  assert.equal(mapKey(key("k", { ctrlKey: true }), pal), undefined);
});

test("keyboard walk: jump, panes by F key, palette, rules screen, help, escape, with the state checked after every step", () => {
  let s = initial();
  s = keys(s, "g", "4", "0");
  assert.equal(s.sel, "mod:40");
  assert.equal(s.input.kind, "none");
  s = keys(s, "F4");
  assert.deepEqual([s.tabs, s.sel], [["mod:40:faults"], "mod:40:faults"]);
  s = keys(s, "F5", "F6", "F9");
  assert.deepEqual(s.tabs, ["mod:40:faults", "mod:40:live", "mod:40:coding", "mod:40:raw"]);
  assert.equal(s.tabs[s.active], "mod:40:raw");
  s = keys(s, "F8");
  assert.equal(s.tabs[s.active], "work:rules");
  // Palette by Ctrl+K: type a data identifier, run it. The live pane opens for the chosen module with the identifier as a hint.
  s = press(s, undefined, "k", { ctrlKey: true });
  assert.equal(s.input.kind, "palette");
  s = typed(s, "read F190");
  assert.equal((s.input as { buf: string }).buf, "read F190");
  s = keys(s, "Enter");
  assert.equal(s.input.kind, "palette", "it cannot run, so it stays open and says why");
  assert.match(s.msg, /choose a module first/);
  assert.equal(s.tabs[s.active], "work:rules", "no module is chosen after F8: the live pane needs one");
  s = keys(s, "Escape", "g", "4", "0");
  s = keys(s, ":");
  s = typed(s, "read F190");
  s = keys(s, "Enter");
  assert.equal(s.tabs[s.active], "mod:40:live");
  assert.equal(s.hint?.did, 0xf190);
  assert.equal(s.input.kind, "none");
  const n1 = s.hint!.n;
  s = keys(s, "F10");
  s = typed(s, "read F190");
  s = keys(s, "Enter");
  assert.equal(s.hint!.n, n1 + 1, "the same hint twice still lands");
  // Tab completes, Down and Up move, Esc closes without running.
  s = keys(s, "F10");
  s = typed(s, "sc");
  s = keys(s, "Tab");
  assert.equal((s.input as { buf: string }).buf, "scan");
  s = keys(s, "Escape");
  assert.equal(s.input.kind, "none");
  assert.equal(s.tabs[s.active], "mod:40:live");
  s = keys(s, "F10");
  s = typed(s, "scan");
  s = keys(s, "Enter");
  assert.equal(s.tabs[s.active], "modules:scan");
  // Help swallows keys; Escape closes it.
  s = keys(s, "?");
  assert.equal(s.help, true);
  s = keys(s, "F4", "g");
  assert.equal(s.help, true);
  s = keys(s, "Escape");
  assert.equal(s.help, false);
  s = keys(s, "F7");
  assert.equal(s.log, false);
});

test("palette in the reducer: Enter on a candidate that cannot run says why and stays open; Down is clamped; Backspace edits", () => {
  let s = keys(initial(), "g", "4", "0", ":");
  s = typed(s, "open 99");
  s = keys(s, "Enter");
  assert.equal(s.input.kind, "palette");
  assert.match(s.msg, /no module 0x99/);
  s = keys(s, "Backspace", "Backspace");
  assert.equal((s.input as { buf: string }).buf, "open ");
  s = keys(s, "ArrowDown", "ArrowDown", "ArrowDown");
  assert.ok((s.input as { sel: number }).sel <= candidates("open ", facts).length);
  s = keys(s, "ArrowUp", "ArrowUp", "ArrowUp");
  assert.equal((s.input as { sel: number }).sel, 0);
  const list = paletteList(s, tree(), "40");
  assert.deepEqual(list[0]!.cmd, { c: "module", address: 0x40 });
  assert.deepEqual(moduleAddresses(tree()), [0x12, 0x40, 0x63]);
});

test("palette in the reducer: simple routes and hide rules become effects the window carries out; nothing else changes", () => {
  let s = keys(initial(), "g", "4", "0", ":");
  s = typed(s, "backup");
  s = keys(s, "Enter");
  assert.deepEqual(s.effect, { t: "simple", route: "backups" });
  assert.equal(s.input.kind, "none");
  assert.deepEqual(reduce(s, { t: "effectDone" }, tree()).effect, undefined);
  s = reduce(s, { t: "effectDone" }, tree());
  s = keys(s, ":");
  s = typed(s, "ignore code 480a01");
  s = keys(s, "Enter");
  assert.deepEqual(s.effect, { t: "rule", rule: { kind: "hide", what: "fault", module: 0x40, code: "480A01" } });
  s = reduce(s, { t: "effectDone" }, tree());
  s = keys(s, ":");
  s = typed(s, "clear");
  s = keys(s, "Enter");
  assert.deepEqual(s.effect, { t: "simple", route: "faults" });
});

test("palette: it is a plain div in the window, not a text field, so the one key listener keeps working; no style attribute", () => {
  const app = src("expert/ExpertApp.tsx");
  assert.match(app, /className="ex-pal"/);
  const pal = app.slice(app.indexOf('className="ex-pal"'), app.indexOf("</div>", app.indexOf('className="ex-pal"')));
  assert.doesNotMatch(pal, /<input|<textarea/);
  assert.doesNotMatch(app, /style=\{/);
  assert.doesNotMatch(src("expert/rules-pane.tsx"), /style=\{/);
  assert.doesNotMatch(src("expert/palette-rules.ts"), /\bapi\b|fetch\(|opendiagPro/);
  assert.doesNotMatch(src("expert/rules-rules.ts"), /\bapi\b|fetch\(|opendiagPro|^import /m);
});

/* ----------------------------------------------------------------- main: the store and where rules apply */

test("channels: two new names, no forbidden word, exact arguments, emissions refused on the way in", async () => {
  assert.equal(PRO_CHANNELS.rulesRead, "pro:rules-read");
  assert.equal(PRO_CHANNELS.rulesSave, "pro:rules-save");
  for (const c of ["pro:rules-read", "pro:rules-save"]) {
    assert.ok(PRO_ALLOWED.includes(c));
    assert.doesNotMatch(c, PRO_FORBIDDEN_WORDS);
  }
  assert.deepEqual(parseRulesSave({ rules: [] }), { rules: [] });
  assert.deepEqual(parseRulesSave({ rules: [{ kind: "hide", what: "module", module: 0x40 }] }).rules.length, 1);
  for (const bad of [undefined, {}, { rules: "x" }, { rules: [], extra: 1 }, { rules: [{ kind: "hide", what: "module", module: 0x12 }] }, { rules: [{ kind: "skip", what: "fault", module: 0x40, code: "480A01" }] }]) assert.throws(() => parseRulesSave(bad), IpcRejected);
  const d = createProDispatcher(new ProSession(tmp()));
  await assert.rejects(d.invoke("pro:rules-save", { rules: [{ kind: "skip", what: "module", module: 0x7e8 }] }), IpcRejected);
  await assert.rejects(d.invoke("pro:rules-read", { x: 1 }), IpcRejected);
});

test("store: one file for each car, mode 600, written whole; a hand-edited file loses what fails the checks", async () => {
  const dir = tmp();
  const s = new ProSession(dir);
  assert.deepEqual((s.rulesRead()).rules, []);
  const saved = s.rulesSave([{ kind: "hide", what: "module", module: 0x40 }]);
  assert.equal(saved.rules.length, 1);
  const files = readdirSync(dir).filter((f) => f.startsWith("rules-"));
  assert.equal(files.length, 1);
  assert.match(files[0]!, /^rules-[A-Z0-9]{5,17}\.json$/);
  assert.equal(statSync(join(dir, files[0]!)).mode & 0o777, 0o600);
  assert.equal(readdirSync(dir).some((f) => f.endsWith(".tmp")), false);
  // A second session on the same folder reads it back.
  assert.equal(new ProSession(dir).rulesRead().rules.length, 1);
  // Edited by hand: an emissions rule, a bad kind and garbage are dropped, a good one stays.
  writeFileSync(join(dir, files[0]!), JSON.stringify([{ kind: "hide", what: "module", module: 0x40 }, { kind: "skip", what: "module", module: 0x12 }, { kind: "zap", what: "module", module: 1 }, 7]));
  const r = new ProSession(dir).rulesRead();
  assert.equal(r.rules.length, 1);
  assert.equal(r.dropped, 3);
  writeFileSync(join(dir, files[0]!), "not json");
  assert.deepEqual(new ProSession(dir).rulesRead().rules, []);
});

test("apply: the scan does not ask a skipped module, says so, and still asks everything else", async () => {
  const s = new ProSession(tmp());
  const before = await s.scanRead();
  const asked = (r: typeof before) => r.results.map((x) => x.address);
  assert.ok(asked(before).includes(0x40) || asked(before).includes(0x6b));
  const victim = asked(before).find((a) => a !== 0x12 && a !== 0x01 && !isEmissionsModule(a))!;
  s.rulesSave([{ kind: "skip", what: "module", module: victim }]);
  const mark = s.logRead(0).entries.length;
  const after = await s.scanRead();
  assert.equal(asked(after).includes(victim), false);
  assert.deepEqual(after.ruleSkipped, [victim]);
  assert.equal(asked(after).length, asked(before).length - 1);
  const sent = s.logRead(0).entries.slice(mark).filter((e) => e.dir === "tx" && e.target === victim);
  assert.equal(sent.length, 0, "nothing was sent to the skipped module");
  assert.ok(after.known.some((k) => k.address === victim), "the module is still known: it is listed as skipped, not forgotten");
});

test("apply: value reads skip by module and by identifier, the probe and the console and the coding view refuse a skipped module", async () => {
  const s = new ProSession(tmp());
  s.rulesSave([{ kind: "skip", what: "did", did: 0xf190 }, { kind: "skip", what: "module", module: 0x6b }]);
  const v = await s.valueRead(0x40, [0xf190, 0xf187]);
  const byDid = new Map(v.reads.map((r) => [r.did, r]));
  assert.equal(byDid.get(0xf190)!.ok, false);
  assert.equal((byDid.get(0xf190) as { kind: string }).kind, "skipped");
  assert.match((byDid.get(0xf190) as { why: string }).why, /read-skip rule/);
  const w = await s.valueRead(0x6b, [0xf190, 0x5000]);
  assert.ok(w.reads.every((r) => !r.ok && (r as { kind: string }).kind === "skipped"));
  await assert.rejects(s.valueProbe(0x6b, 0xf100, 0xf110), /read-skip rule/);
  await assert.rejects(s.lookFrame(0x6b, "3E 00"), /read-skip rule/);
  await assert.rejects(s.codingView(0x6b), /read-skip rule/);
  // Another module is not touched by the module rule.
  assert.equal((await s.lookFrame(0x40, "3E 00")).kind, "ok");
  const p = await s.valueProbe(0x40, 0xf18e, 0xf192);
  assert.equal(p.reads.find((r) => r.did === 0xf190)!.ok, false);
  // Removing the rules brings the reads back.
  s.rulesSave([]);
  assert.equal((await s.lookFrame(0x6b, "3E 00")).kind, "ok");
  assert.equal((await s.codingView(0x6b)).blocks.length, 1);
});

test("apply: the checks, Simple faults, the vehicle list, the clear plan and the exports are the same with and without rules", async () => {
  const a = new ProSession(tmp());
  const b = new ProSession(tmp());
  b.rulesSave([{ kind: "skip", what: "module", module: 0x6b }, { kind: "hide", what: "module", module: 0x40 }, { kind: "skip", what: "did", did: 0xf190 }, { kind: "hide", what: "fault", module: 0x40, code: "480A01" }]);
  const strip = (x: unknown) => JSON.stringify(x, (k, v) => (k === "at" || k === "id" || k === "ms" || k === "created" || k === "expires" || k === "ts" ? undefined : v));
  assert.equal(strip(await b.checks()), strip(await a.checks()));
  assert.equal(strip(await b.vehicle()), strip(await a.vehicle()));
  const va = await a.vehicle();
  for (const m of va.modules) assert.equal(strip(await b.faults(m.address)), strip(await a.faults(m.address)), `faults ${m.hex}`);
  assert.equal(strip(await b.clearPlan({ kind: "car" })), strip(await a.clearPlan({ kind: "car" })));
  // The console's export is the frame log as it is. Its function takes no rules.
  assert.equal(consoleExport.length, 3);
  assert.doesNotMatch(src("expert/console-rules.ts"), /rules-rules/);
  assert.doesNotMatch(src("expert/coding-rules.ts"), /rules-rules/);
  assert.doesNotMatch(src("expert/fault-rules.ts"), /rules-rules/);
});

test("apply: rules are read in the Expert reads only. The main file names them in six methods and nowhere near a check, a clear, a snapshot or a report", () => {
  const code = readFileSync(join(import.meta.dirname, "..", "src", "pro", "session.ts"), "utf8");
  const sites = [...code.matchAll(/this\.rulesNow\(\)/g)].map((m) => m.index!);
  assert.ok(sites.length >= 5);
  const methods = (at: number) => {
    const head = code.slice(0, at);
    const found = [...head.matchAll(/\n  (?:private )?(?:async )?([a-zA-Z]+)\([^)]*\)[^{;]*\{\n/g)];
    return found[found.length - 1]![1]!;
  };
  assert.deepEqual([...new Set(sites.map(methods))].sort(), ["codingView", "logAllow", "lookFrame", "scanRead", "valueProbe", "valueRead"]);
  // The core's Pro code does not know the word, and neither do the vault, the lock, the reports or the clear.
  const core = join(import.meta.dirname, "..", "..", "core", "src", "pro");
  for (const f of readdirSync(core)) if (f.endsWith(".ts")) assert.doesNotMatch(readFileSync(join(core, f), "utf8"), /rules-rules|hiddenModules|skippedModules|hidesFault|skipsDid/, f);
  for (const f of ["coding.ts", "probe.ts"]) assert.doesNotMatch(readFileSync(join(import.meta.dirname, "..", "src", "pro", f), "utf8"), /rules-rules/, f);
  // In the window, only the three panes that draw a hide read them.
  for (const f of ["scan-rules.ts", "link-rules.ts", "source-rules.ts", "did-rules.ts"]) assert.doesNotMatch(src(`expert/${f}`), /rules-rules/, f);
});

test("keyboard walk by the tab bar keys: Ctrl+1 to Ctrl+7 open the seven tabs, i folds the details, no module means a plain message", () => {
  let s = press(initial(), undefined, "1", { ctrlKey: true });
  assert.deepEqual(s.tabs, [], "faults needs a module");
  assert.match(s.msg, /Faults: choose a module first/);
  s = keys(s, "g", "4", "0");
  for (const [n, id] of [["1", "mod:40:faults"], ["2", "mod:40:live"], ["3", "mod:40:coding"], ["4", "mod:40:raw"], ["5", "modules:scan"], ["6", "link:profile"], ["7", "work:rules"]] as const) {
    s = press(s, undefined, n, { ctrlKey: true });
    assert.equal(s.tabs[s.active], id, `Ctrl+${n}`);
  }
  s = keys(s, "i");
  assert.equal(s.insp, false);
  s = keys(s, "i");
  assert.equal(s.insp, true);
});
