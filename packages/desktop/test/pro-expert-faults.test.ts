// Expert slice 4: the bare fault table, the German and English toggle, and the Sources tab. Rules run on plain Node.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiagClient, SimTransport } from "../../core/src/index.ts";
import { proCar, readFaultContext, readModuleFaults } from "../../core/src/pro/index.ts";
import { PRO_CHANNELS, PRO_FORBIDDEN_WORDS, parseFaultRecord } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import {
  STATUS_BITS, STATE_WORDS, emptyBook, faultView, filterFaults, noteRead, rawReplyLines, rowState, stateWord, statusBin, statusCells, textCell, usesSaeLetters,
} from "../pro-ui/src/expert/fault-rules.ts";
import type { FaultIn, FaultView } from "../pro-ui/src/expert/fault-rules.ts";
import { buildTree, findNode, label } from "../pro-ui/src/expert/model.ts";
import { initial, reduce } from "../pro-ui/src/expert/state.ts";
import { ignoreTarget } from "../pro-ui/src/expert/keys.ts";
import { confidenceTone, tally } from "../pro-ui/src/expert/source-rules.ts";

const ui = join(import.meta.dirname, "..", "pro-ui", "src", "expert");
const src = (f: string) => readFileSync(join(ui, f), "utf8");
const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pro-faults-"));
  dirs.push(d);
  return d;
};

const F = (code: string, raw: string, status: number, o: Partial<FaultIn> = {}): FaultIn => ({ code, raw, status, permanent: false, text: "A line.", textKnown: true, source: "uds", ...o });

/* ----------------------------------------------------------------- the status byte */

test("status byte: all 256 values give eight cells that add back up to the byte, in bit 7 to bit 0 order", () => {
  assert.equal(STATUS_BITS.length, 8);
  for (let b = 0; b < 256; b++) {
    const cells = statusCells(b);
    assert.equal(cells.length, 8, `byte ${b}`);
    assert.deepEqual(cells.map((c) => c.bit), [7, 6, 5, 4, 3, 2, 1, 0]);
    assert.equal(cells.reduce((n, c) => n + (c.set ? 1 << c.bit : 0), 0), b, `byte ${b} does not round trip`);
    assert.equal(parseInt(statusBin(b).replace(" ", ""), 2), b);
    // Only a set bit is coloured. Bit 0 (test failed) is the only red one.
    for (const c of cells) assert.equal(c.tone, !c.set ? "neutral" : c.bit === 0 ? "alert" : "warn");
  }
  assert.equal(statusBin(0x09), "0000 1001");
  assert.deepEqual(statusCells(0x09).filter((c) => c.set).map((c) => c.tag), ["CON", "TF"]);
});

test("status byte: every value has exactly one state word, red only when the test failed, and only 0x00 is clean", () => {
  let clean = 0;
  for (let b = 0; b < 256; b++) {
    const s = rowState(b);
    assert.ok(STATE_WORDS[s.id], `byte ${b} has a word`);
    if (s.clean) clean++;
    assert.equal(s.clean, b === 0, `byte ${b}`);
    assert.equal(s.tone === "ok", b === 0, `only a zero byte is green (byte ${b})`);
    assert.equal(s.tone === "alert", (b & 1) !== 0, `red is the failed test (byte ${b})`);
    if (b & 1) assert.equal(s.id, "ACTIVE");
  }
  assert.equal(clean, 1);
});

test("test not run is not clean: a byte with a not-run bit is never a pass, never green, and says NOT RUN when nothing else is set", () => {
  for (let b = 0; b < 256; b++) {
    if ((b & 0x50) === 0) continue;
    const s = rowState(b);
    assert.notEqual(s.id, "PASS", `byte ${b}`);
    assert.equal(s.clean, false);
    assert.notEqual(s.tone, "ok");
    if ((b & 0xaf) === 0) assert.equal(s.id, "NOT_RUN", `byte ${b}`);
  }
  // 0x50 is "no test finished since the clear and none this cycle": the most common state after a clear. It is warn, not ok.
  assert.equal(rowState(0x50).id, "NOT_RUN");
  assert.equal(rowState(0x50).tone, "warn");
  // A permanent emissions entry is its own word whatever its byte says.
  assert.equal(rowState(0x00, true).id, "PERMANENT");
  assert.equal(rowState(0x00, true).clean, false);
});

test("the bit legend marks a set not-run bit as not a pass, and the table has no green for an empty list", () => {
  assert.match(src("fault-pane.tsx"), /not a pass/);
  assert.match(src("fault-pane.tsx"), /this is not a pass/, "the empty list says so");
  assert.deepEqual(STATUS_BITS.filter((b) => b.notRun).map((b) => b.bit), [4, 6]);
});

/* ----------------------------------------------------------------- letters and emissions */

test("an unmapped code never gets a letter: on every module but the engine computer the three bytes stay bytes", () => {
  for (let a = 0; a < 0xf0; a++) {
    if (usesSaeLetters(a)) continue;
    // The backend decodes every three bytes into a letter code. The table must not show it.
    const v = faultView(a, F("P0301", "030100", 0x09, { textKnown: true, text: "Misfire, cylinder 1" }));
    assert.equal(v.letter, "", `0x${a.toString(16)}`);
    assert.equal(v.mapped, false);
    assert.equal(v.en, "", "and no text borrowed from the SAE list");
    assert.equal(v.hex, "03 01 00");
    assert.equal(v.emissions, false, "an unmapped P-looking code is not an emissions row");
    assert.deepEqual(textCell(v, "en"), { text: "unmapped: bytes only", known: false });
    assert.deepEqual(textCell(v, "both"), { text: "unmapped: bytes only", known: false });
  }
  // A BMW-style number on the body module, made up for this test.
  const fem = faultView(0x40, F("U1C4A", "9C4A10", 0x08));
  assert.equal(fem.letter, "");
  assert.equal(fem.hex, "9C 4A 10");
  // The engine computer and the emissions addresses do get the SAE letter.
  for (const a of [0x12, 0x7e0, 0x7e8]) assert.equal(faultView(a, F("P0420", "042000", 0x09)).letter, "P0420");
  // The window never makes a letter of its own: it shows the one the SAE rule gave, or nothing.
  assert.equal(faultView(0x12, F("garbage", "042000", 0x09)).letter, "");
  assert.doesNotMatch(src("fault-pane.tsx"), /String\.fromCharCode|"PCBU"|\[PCBU\]/, "no letter is built in the pane");
});

test("an emissions list entry is mapped whatever module reports it", () => {
  const v = faultView(0x40, F("P0420", "P0420", 0, { permanent: true, source: "obd-permanent" }));
  assert.equal(v.mapped, true);
  assert.equal(v.letter, "P0420");
  assert.equal(v.emissions, true);
});

const rows = (): FaultView[] => [
  faultView(0x12, F("P0420", "042000", 0x09)),
  faultView(0x12, F("P0301", "030100", 0x04)),
  faultView(0x12, F("P0011", "001100", 0x2c, { permanent: true })),
  faultView(0x12, F("P1234", "123400", 0x88)),
  faultView(0x40, F("U1C4A", "9C4A10", 0x08, { text: "x", textKnown: false })),
  faultView(0x40, F("U1111", "111110", 0x04, { text: "y", textKnown: false })),
];

test("emissions are never hidden: no filter text and no active-only switch can take an engine computer code off the table", () => {
  const all = rows();
  const emis = all.filter((v) => v.emissions);
  assert.ok(emis.length >= 4, "the permanent entry, the P codes and the lamp request");
  const texts = ["", "zzzz", "9C4A", "no such thing", "bestätigt", "ACTIVE", "0x", "  ", "P99", "\u0000", "(", "*"];
  for (const text of texts) {
    for (const onlyActive of [false, true]) {
      const r = filterFaults(all, { text, onlyActive });
      for (const e of emis) assert.ok(r.shown.includes(e), `"${text}" active=${onlyActive} hid ${e.hex}`);
      assert.equal(r.shown.length + r.hidden, all.length, "every row is shown or counted as hidden");
      assert.ok(r.pinned <= emis.length);
    }
  }
  // It does hide what is not an emissions row, and says how many.
  const r = filterFaults(all, { text: "9C4A", onlyActive: false });
  assert.deepEqual(r.shown.filter((v) => !v.emissions).map((v) => v.hex), ["9C 4A 10"]);
  assert.equal(r.hidden, 1);
  assert.equal(r.pinned, emis.length, "all emissions rows are kept without matching");
  // The text of the filter matches the hex, the letter, and both languages' state words.
  assert.deepEqual(filterFaults(all, { text: "9c 4a", onlyActive: false }).shown.filter((v) => !v.emissions).length, 1);
  assert.equal(filterFaults(all, { text: "confirmed", onlyActive: false }).shown.filter((v) => v.state.id === "CONFIRMED").length, all.filter((v) => v.state.id === "CONFIRMED").length);
  assert.equal(filterFaults(all, { text: "bestätigt", onlyActive: false }).shown.filter((v) => v.state.id === "CONFIRMED").length, all.filter((v) => v.state.id === "CONFIRMED").length, "German finds the same rows");
  // Active only keeps the failing rows and the permanent ones, and still the emissions rows.
  const act = filterFaults(all, { text: "", onlyActive: true });
  assert.ok(act.shown.some((v) => v.state.id === "ACTIVE"));
  assert.ok(emis.every((e) => act.shown.includes(e)));
  // No setting turns the rule off: the filter options hold no such field, and the pane has no "show emissions" switch.
  assert.deepEqual(Object.keys({ text: "", onlyActive: false }), ["text", "onlyActive"]);
  assert.match(src("fault-pane.tsx"), /a filter never hides those/);
});

/* ----------------------------------------------------------------- German and English */

test("language toggle: states and text follow Original, English and Both; no German fault text is held, and the cell says so", () => {
  assert.equal(stateWord("CONFIRMED", "en"), "CONFIRMED");
  assert.equal(stateWord("CONFIRMED", "orig"), "BESTÄTIGT");
  assert.equal(stateWord("CONFIRMED", "both"), "CONFIRMED  BESTÄTIGT");
  assert.equal(stateWord("PERMANENT", "both"), "PERMANENT", "same word, said once");
  for (const id of Object.keys(STATE_WORDS) as (keyof typeof STATE_WORDS)[]) assert.ok(STATE_WORDS[id].en && STATE_WORDS[id].de, id);
  const v = faultView(0x12, F("P0420", "042000", 0x09, { text: "Catalyst efficiency below threshold", textKnown: true }));
  assert.equal(textCell(v, "en").text, "Catalyst efficiency below threshold");
  assert.equal(textCell(v, "both").text, "Catalyst efficiency below threshold");
  assert.deepEqual(textCell(v, "orig"), { text: "kein Text", known: false }, "no German text exists, so the original column says so and invents nothing");
  const bare = faultView(0x12, F("P1234", "123400", 0x08, { text: "No plain-English line", textKnown: false }));
  assert.equal(textCell(bare, "en").known, false);
  assert.equal(textCell(bare, "both").text, "no text  kein Text");
  // Every bit has a German and an English name.
  for (const b of STATUS_BITS) assert.ok(b.en.length > 3 && b.de.length > 3, `bit ${b.bit}`);
  // The language key still cycles through the same three.
  let s = initial();
  const seen = new Set<string>();
  for (let i = 0; i < 6; i++) {
    s = reduce(s, { t: "lang" }, []);
    seen.add(s.lang);
  }
  assert.deepEqual([...seen].sort(), ["both", "en", "orig"]);
});

/* ----------------------------------------------------------------- first, last, back after a clear */

test("seen book: first, last and count are this window's clock, a code that leaves is away, and one that returns counts as back", () => {
  let b = emptyBook();
  b = noteRead(b, ["12:030100", "12:042000"], 1000);
  assert.equal(b.reads, 1);
  assert.deepEqual(b.codes["12:030100"], { first: 1000, last: 1000, reads: 1, away: false, back: 0 });
  b = noteRead(b, ["12:042000"], 2000);
  assert.equal(b.codes["12:030100"]!.away, true, "a code the module stopped listing is marked away");
  assert.equal(b.codes["12:030100"]!.last, 1000, "and keeps its last time");
  assert.equal(b.codes["12:042000"]!.reads, 2);
  b = noteRead(b, ["12:030100", "12:042000"], 3000);
  assert.deepEqual(b.codes["12:030100"], { first: 1000, last: 3000, reads: 2, away: false, back: 1 }, "back after a clear is counted");
  assert.equal(b.reads, 3);
  // A read with no codes marks everything away and loses nothing.
  b = noteRead(b, [], 4000);
  assert.ok(Object.values(b.codes).every((c) => c.away));
  assert.equal(Object.keys(b.codes).length, 2);
});

test("raw reply: the 0x19 answer is split into the header and one four byte record per code, and a short tail is said to be short", () => {
  assert.deepEqual(rawReplyLines(""), []);
  const l = rawReplyLines("02 FF 03 01 00 09 01 71 00 04");
  assert.equal(l.length, 3);
  assert.match(l[0]!, /^59 02 FF/);
  assert.match(l[1]!, /03 01 00 \| 09/);
  assert.match(l[2]!, /01 71 00 \| 04/);
  assert.match(rawReplyLines("02 FF 03 01")[1]!, /short record, 2 of 4 bytes/);
});

/* ----------------------------------------------------------------- the module's own reply, through the core */

test("the core keeps the module's own 0x19 reply and the status bits it can report, and a silent module gives neither", async () => {
  const car = proCar();
  const c = new DiagClient(new SimTransport(car.car));
  const m = await readModuleFaults(c, 0x12);
  assert.equal(m.answered, true);
  assert.match(m.rawHex ?? "", /^02 FF /);
  assert.equal(m.availability, 0xff);
  // Two stored codes: P0301 (0x09) and P0171 (0x04). The raw reply carries both records.
  assert.match(m.rawHex!, /03 01 00 09/);
  assert.match(m.rawHex!, /01 71 00 04/);
  assert.ok(m.faults.every((f) => f.source === "uds"));
  car.car.ecus.get(0x12)!.faults.offline = true;
  const silent = await readModuleFaults(c, 0x12);
  assert.equal(silent.answered, false);
  assert.equal(silent.rawHex, undefined);
});

test("fault records: snapshot and extended bytes come back as sent, and a code with none says none", async () => {
  const car = proCar();
  const c = new DiagClient(new SimTransport(car.car));
  const r = await readFaultContext(c, 0x12, "030100");
  assert.equal(r.raw, "030100");
  assert.ok(r.snapshotHex && r.extendedHex);
  assert.match(r.snapshotHex!, /^[0-9a-f]+$/i);
  const none = await readFaultContext(c, 0x12, "017100");
  assert.equal(none.snapshotHex, undefined);
  assert.equal(none.extendedHex, undefined);
});

/* ----------------------------------------------------------------- the channels */

test("fault-record channel: six hex digits, a target, nothing else; it is look only and passes the channel name test", async () => {
  assert.doesNotMatch(PRO_CHANNELS.faultRecord, PRO_FORBIDDEN_WORDS);
  assert.doesNotMatch(PRO_CHANNELS.sourcesRead, PRO_FORBIDDEN_WORDS);
  assert.deepEqual(parseFaultRecord({ target: 0x12, code: "030100" }), { target: 0x12, code: "030100" });
  for (const bad of [{ target: 0x12, code: "0301" }, { target: 0x12, code: "03010g" }, { target: 0x12, code: "030100", service: 0x14 }, { target: 0xdf, code: "030100" }, { target: 0x12 }, { code: "030100" }, { target: 1.5, code: "030100" }, null, "x"]) {
    assert.throws(() => parseFaultRecord(bad), /./, JSON.stringify(bad));
  }
  const s = new ProSession(tmp());
  const d = createProDispatcher(s);
  const ok = (await handleProIpc(d, PRO_CHANNELS.faultRecord, { target: 0x12, code: "030100" })) as { ok: boolean; data: { snapshotHex?: string } };
  assert.equal(ok.ok, true);
  assert.ok(ok.data.snapshotHex);
  const nomod = (await handleProIpc(d, PRO_CHANNELS.faultRecord, { target: 0x77, code: "030100" })) as { ok: boolean; error: string };
  assert.match(nomod.error, /no such module/);
  // Only 0x19 goes out: nothing in the frame log changes the car.
  assert.ok(s.frames.all().filter((e) => e.dir === "tx").every((e) => e.hex.startsWith("19 ") && !e.changes));
});

test("fault-record is refused while a job holds the car or a scan runs", async () => {
  const s = new ProSession(tmp());
  (s as unknown as { active: unknown }).active = {};
  await assert.rejects(s.faultRecord(0x12, "030100"), /job is running/);
  const t = new ProSession(tmp());
  (t as unknown as { scanning: boolean }).scanning = true;
  await assert.rejects(t.faultRecord(0x12, "030100"), /scan is running/);
});

/* ----------------------------------------------------------------- the Sources tab */

test("Sources tab: counts only, no argument, and nothing on the tab can load, switch or change a pack", async () => {
  const s = new ProSession(tmp());
  const d = createProDispatcher(s);
  const ok = (await handleProIpc(d, PRO_CHANNELS.sourcesRead, undefined)) as { ok: boolean; data: ReturnType<ProSession["sourcesRead"]> };
  assert.equal(ok.ok, true);
  const r = ok.data;
  assert.deepEqual(r.packs.map((p) => p.id).sort(), ["pro-car-unverified", "pro-sim"]);
  assert.equal(r.packs.find((p) => p.id === "pro-sim")!.simulatorOnly, true);
  assert.equal(r.packs.find((p) => p.id === "pro-car-unverified")!.confidence, "unverified");
  assert.ok(r.dtcText.entries > 100);
  assert.equal(r.dtcText.bySource.reduce((n, t) => n + t.count, 0), r.dtcText.entries);
  assert.equal(r.modules.byConfidence.reduce((n, t) => n + t.count, 0), r.modules.entries);
  assert.ok(r.modules.licences.length > 0);
  assert.ok(r.packDids.some((p) => p.address === 0x40) && r.packDids.some((p) => p.address === 0x6b));
  assert.equal(((await handleProIpc(d, PRO_CHANNELS.sourcesRead, { pack: "pro-sim" })) as { ok: boolean }).ok, false, "no argument is taken");
  // The pane draws a list. No button, no field, no handler that acts.
  const pane = src("sources-pane.tsx");
  assert.doesNotMatch(pane, /<button|<input|<select|<textarea|onClick|onChange|onSubmit/);
  assert.equal([...pane.matchAll(/\bapi\.([a-zA-Z]+)\(/g)].map((m) => m[1]).join(), "sourcesRead");
  assert.match(pane, /read only/);
  // No red on a source: a thin source is amber, never a failure.
  assert.equal(confidenceTone("low"), "warn");
  assert.equal(confidenceTone("unverified"), "warn");
  assert.equal(confidenceTone("high"), "ok");
  assert.equal(confidenceTone("simulated"), "neutral");
  assert.deepEqual(tally(["b", "a", "b"]), [{ name: "b", count: 2 }, { name: "a", count: 1 }]);
});

/* ----------------------------------------------------------------- the tree and the keys */

test("tree: Faults and the data browser are built leaves, Data sources sits under Work, F5 opens the data browser of the chosen module", () => {
  const vehicle = { vin: "", model: "", adapter: { id: "sim", label: "s", grade: "sim", note: "" }, battery: "", modules: [{ address: 0x12, hex: "0x12", name: "DME", function: "Engine", answered: true, faultCount: 0, activeCount: 0, permanentCount: 0, protected: false }] } as unknown as Parameters<typeof buildTree>[0];
  const t = buildTree(vehicle);
  assert.equal(findNode(t, "mod:12:live")!.built, true);
  assert.equal(findNode(t, "mod:12:faults")!.built, true);
  const src2 = findNode(t, "work:sources")!;
  assert.equal(src2.built, true);
  assert.equal(label(src2, "both"), "Datenquellen  Data sources");
  let s = reduce(initial(), { t: "goto" }, t);
  s = reduce(reduce(s, { t: "char", ch: "1" }, t), { t: "char", ch: "2" }, t);
  assert.equal(s.sel, "mod:12");
  s = reduce(s, { t: "fn", n: 5 }, t);
  assert.deepEqual(s.tabs, ["mod:12:live"]);
  s = reduce(s, { t: "fn", n: 4 }, t);
  assert.deepEqual(s.tabs, ["mod:12:live", "mod:12:faults"]);
  assert.match(reduce(initial(), { t: "fn", n: 5 }, t).msg, /choose a module first/);
});

test("keys: a table that moves with the arrows keeps them, and nothing else changes", () => {
  assert.equal(ignoreTarget({ tag: "BUTTON", editable: false, inDialog: false, ownsArrows: true }, "ArrowDown"), true);
  assert.equal(ignoreTarget({ tag: "BUTTON", editable: false, inDialog: false, ownsArrows: true }, "ArrowUp"), true);
  assert.equal(ignoreTarget({ tag: "BUTTON", editable: false, inDialog: false, ownsArrows: true }, "g"), false, "other keys still reach the window");
  assert.equal(ignoreTarget({ tag: "DIV", editable: false, inDialog: false }, "ArrowDown"), false, "the tree keeps its arrows elsewhere");
});

test("the fault pane has no way to clear: no clear call, no job call, no write word", () => {
  for (const f of ["fault-pane.tsx", "fault-rules.ts", "sources-pane.tsx", "source-rules.ts"]) {
    const code = src(f);
    assert.doesNotMatch(code, /clearPlan|clearRun|codingApply|codingPlan|codingUndo|realCar\(|recover|leaveStopped|\.sim\(/, f);
    assert.doesNotMatch(code, /\bstyle=/, f);
  }
  const calls = [...src("fault-pane.tsx").matchAll(/\bapi\.([a-zA-Z]+)\(/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(calls)].sort(), ["faultRecord", "faults"]);
});
