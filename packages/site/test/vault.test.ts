import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyChanges, restoreChanges } from "../src/coder/apply.ts";
import { BACKUPS_KEY, checksum, loadCar, openStore, type KV } from "../src/coder/backups.ts";
import { SimCar } from "../src/coder/car.ts";
import { changeLines, stockValues, validValue } from "../src/coder/catalogue.ts";
import { memoryDb, openDb } from "../src/coder/db.ts";
import { describe, explain } from "../src/coder/glossary.ts";
import { checkEntry, csvCell, readEntry, toCsv, type LogForm } from "../src/coder/log.ts";
import { erase, insert, onChange, save } from "../src/coder/records.ts";
import { SERVICE_ITEMS, SIM_KM, dayNumber, resetChanges, serviceState } from "../src/coder/service.ts";
import { MAX_DOCS, MAX_FILE, MAX_TOTAL, cleanName, exportVault, faultReport, fitSize, makeDoc, readDoc, refuse, searchDocs, viewKind } from "../src/coder/vault.ts";
import { SIM_VIN } from "../src/coder/vin.ts";

const memory = (): KV => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};
const TODAY = dayNumber("2026-12-12");
const oil = SERVICE_ITEMS[0]!;

test("vault: size and count limits", () => {
  const file = (size: number) => ({ name: "a.log", size });
  assert.equal(refuse(file(10), []), undefined);
  assert.match(refuse(file(0), [])!, /empty/);
  assert.equal(refuse(file(MAX_FILE), []), undefined);
  assert.match(refuse(file(MAX_FILE + 1), [])!, /over 10 MB/);
  assert.match(refuse(file(1), Array(MAX_DOCS).fill({ blob: { size: 1 } }))!, /at most/);
  assert.match(refuse(file(2), [{ blob: { size: MAX_TOTAL - 1 } }])!, /full/);
});

test("vault: names are cleaned and only pictures and text are shown in the page", () => {
  assert.equal(cleanName("../../etc/passwd"), "passwd");
  assert.equal(cleanName("a‮gpj.exe"), "agpj.exe");
  assert.equal(cleanName("..."), "file");
  assert.equal(cleanName(`${"x".repeat(300)}.pdf`).length, 120);
  assert.ok(cleanName(`${"x".repeat(300)}.pdf`).endsWith(".pdf"));
  assert.equal(viewKind("a.PNG").kind, "image");
  for (const n of ["a.html", "a.svg", "a.log"]) assert.equal(viewKind(n).kind, "text", n);
  for (const n of ["a.pdf", "a.exe", "a", "a.constructor"]) assert.equal(viewKind(n).kind, "none", n);
  const ui = readFileSync(new URL("../src/coder/Documents.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(ui, /dangerouslySetInnerHTML|innerHTML|<iframe|<object|window\.open/);
});

test("vault: damaged records are refused, search and export keep the content", async () => {
  const doc = { ...makeDoc("scan report.txt", new Blob(["héllo"]), new Date("2026-03-04T10:00:00")), note: "Rattle" };
  assert.equal(doc.tag, "Scan report");
  assert.equal(doc.date, "2026-03-04");
  assert.deepEqual(readDoc(doc), doc);
  for (const bad of [null, 5, {}, { ...doc, blob: "text" }, { ...doc, date: "2026-02-30" }, { ...doc, title: 1 }]) assert.equal(readDoc(bad), undefined);
  assert.equal(searchDocs([doc], "rattle scan").length, 1);
  assert.equal(searchDocs([doc], "nothing").length, 0);
  const out = JSON.parse(await exportVault([doc], [{ id: "1" }])) as { documents: { base64: string; name: string }[]; serviceLog: unknown[] };
  assert.equal(Buffer.from(out.documents[0]!.base64, "base64").toString("utf8"), "héllo");
  assert.equal(out.serviceLog.length, 1);
  assert.match(faultReport(SIM_VIN), /^SIMULATED[\s\S]*P0301[\s\S]*P0171/);
  assert.equal(SIM_VIN.length, 17);
  assert.deepEqual(fitSize(4000, 3000, 1600), [1600, 1200]);
  assert.deepEqual(fitSize(100, 50, 1600), [100, 50]);
});

test("vault: no database means memory only, and it says so", async () => {
  for (const factory of [undefined, { open: () => { throw new Error("blocked"); } } as unknown as IDBFactory]) {
    const db = await openDb(factory);
    assert.equal(db.persisted, false);
  }
  const db = memoryDb();
  await db.put("docs", { id: "a" });
  assert.equal((await db.all("docs")).length, 1);
  assert.equal((await db.all("log")).length, 0);
  await db.remove("docs", "a");
  assert.equal((await db.all("docs")).length, 0);
});

test("log: entries are checked", () => {
  const form: LogForm = { date: "2026-01-02", km: "84,200", what: " Oil ", cost: "89,50", note: "", docId: "" };
  assert.deepEqual(checkEntry(form, "1"), { entry: { id: "1", date: "2026-01-02", km: 84200, what: "Oil", cost: 89.5, note: "" } });
  for (const bad of [{ date: "" }, { what: "  " }, { km: "-1" }, { km: "1e9" }, { cost: "=1" }, { km: "99999999" }]) assert.ok("error" in checkEntry({ ...form, ...bad }, "1"), JSON.stringify(bad));
  assert.equal(readEntry({ id: "1", date: "2026-01-02", what: "x", note: "", km: "5" }), undefined);
  assert.equal(readEntry(null), undefined);
});

test("log: CSV cells cannot start a formula", () => {
  for (const v of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "  =cmd", "\r\nx", "＝1"]) assert.ok(csvCell(v).startsWith(`"'`), JSON.stringify(v));
  assert.equal(csvCell('say "hi", ok'), '"say ""hi"", ok"');
  assert.equal(csvCell(undefined), '""');
  const csv = toCsv([{ id: "1", date: "2026-01-02", what: "=HYPERLINK(1)", note: "a\nb", docId: "d" }], () => "-x.txt");
  assert.equal(csv.split("\r\n")[1], `"2026-01-02","","'=HYPERLINK(1)","","a\nb","'-x.txt"`);
});

test("service: countdown, overdue and the reviewed line", () => {
  const car = stockValues();
  assert.deepEqual(serviceState(oil, car, TODAY), { kmLeft: 1800, due: "2027-02-10", daysLeft: 60, level: "soon", text: "Due soon: 1,800 km left · by 10 Feb 2027" });
  assert.equal(serviceState(oil, car, dayNumber("2027-03-01")).level, "overdue");
  const lines = changeLines(car, resetChanges(oil.id, TODAY), TODAY);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]!.name, "Engine oil");
  assert.equal(lines[0]!.to, "15,000 km left · by 12 Dec 2027");
  assert.ok(!validValue("svc-oil.km", SIM_KM + 1));
  assert.ok(!validValue("svc-nope.km", 1));
  for (const s of SERVICE_ITEMS) {
    assert.ok(explain(s.id)?.text, s.id);
    assert.match(describe(s.id), /Not tried on a real car\.$/);
  }
});

test("service: a reset is backed up, written and verified, and a dropped link puts it back", async () => {
  for (const item of SERVICE_ITEMS) {
    const car = new SimCar();
    const store = openStore(memory());
    const r = await applyChanges({ car, store, changes: resetChanges(item.id, TODAY), label: "reset" });
    assert.equal(r.status, "done", item.id);
    assert.equal(car.snapshot()[`${item.id}.km`], SIM_KM);
    assert.deepEqual(store.list()[0]?.values, stockValues());
    assert.equal((await applyChanges({ car, store, changes: resetChanges(item.id, TODAY), label: "again" })).status, "unchanged");

    const dropped = new SimCar(stockValues(), { dropOnWrite: true });
    assert.equal((await applyChanges({ car: dropped, store: openStore(memory()), changes: resetChanges(item.id, TODAY), label: "reset" })).status, "restored", item.id);
    assert.deepEqual(dropped.snapshot(), stockValues());
  }
  const kv = memory();
  kv.setItem("opendiag.coder.car", JSON.stringify({ welcome: 1 }));
  assert.equal(loadCar(kv)["svc-oil.km"], stockValues()["svc-oil.km"]);
});

test("vault page: no transport, and pictures from blobs are allowed", () => {
  for (const f of ["vault", "log", "service", "db", "download"]) {
    assert.doesNotMatch(readFileSync(new URL(`../src/coder/${f}.ts`, import.meta.url), "utf8"), /navigator\.|WebSocket|fetch\s*\(|XMLHttpRequest|sendBeacon|core\/src|lab\/src/, f);
  }
  assert.match(readFileSync(new URL("../public/_headers", import.meta.url), "utf8"), /img-src 'self' data: blob:;/);
});

const readItem = (x: unknown) => x as { id: string; n: number };

test("records: undo never writes over a newer record, and lists hear of changes", async () => {
  const db = memoryDb();
  const heard: string[] = [];
  const off = onChange((s) => heard.push(s));
  await save(db, "photo", { id: "car", n: 1 } as { id: string });
  await erase(db, "photo", "car");
  await save(db, "photo", { id: "car", n: 2 } as { id: string });
  assert.equal(await insert(db, "photo", { id: "car", n: 1 }, readItem), "exists");
  assert.deepEqual(await db.all("photo"), [{ id: "car", n: 2 }]);
  await erase(db, "photo", "car");
  assert.equal(await insert(db, "photo", { id: "car", n: 1 }, readItem), "added");
  assert.deepEqual(heard, ["photo", "photo", "photo", "photo", "photo"]);
  off();
});

test("records: additions made at once cannot pass a limit together", async () => {
  const db = memoryDb();
  const one = (have: unknown[]) => (have.length >= 1 ? "full" : undefined);
  const r = await Promise.all(["a", "b"].map((id) => insert(db, "docs", { id, n: 0 }, readItem, one)));
  assert.deepEqual(r, ["added", { refused: "full" }]);
  assert.equal((await db.all("docs")).length, 1);
});

test("backups: restoring one from before service counters leaves them alone", () => {
  const values = Object.fromEntries(Object.entries(stockValues()).filter(([id]) => !id.startsWith("svc-")));
  const kv = memory();
  kv.setItem(BACKUPS_KEY, JSON.stringify([{ id: "old", created: "2026-01-01T00:00:00Z", label: "old", values, sum: checksum(values) }]));
  const car = { ...stockValues(), ...resetChanges(oil.id, TODAY) };
  assert.deepEqual(restoreChanges(car, openStore(kv).list()[0]!), {});
});
