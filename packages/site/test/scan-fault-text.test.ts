import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { detailFromObd, detailFromUds } from "../../core/src/dtc-detail.ts";
import { loadMakerNotes } from "../../core/src/dtc-maker.ts";
import { structuralMeaning } from "../../core/src/dtc-text.ts";
import { faultText, makerLine, noLine, NO_HELP, type CodeText } from "../src/coder/scan/results.ts";

// Made-up serial numbers: only the first three characters (the maker code) matter here.
const BMW = "WBA00000000000000";
const OTHER = "1HG00000000000000";
const notes = loadMakerNotes().filter((n) => n.make === "bmw");
/** The same keys vite.config.ts builds for the page. */
const table: CodeText = Object.fromEntries(notes.map((n) => [`${n.address}:${n.code}`, [n.text, n.confidence, n.note ?? "", n.ref[0]!]]));
const uds = (hex: string, address: string) => detailFromUds(Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16)), `0x${address}`);

test("every BMW bulletin note is reachable from a scanned module code, with its source", () => {
  assert.ok(notes.length > 100);
  for (const n of notes) {
    const line = makerLine(uds(n.code, n.address!), table, BMW);
    assert.ok(line, `${n.address} ${n.code}`);
    assert.equal(line.title, n.text);
    assert.match(line.ref!, /^https:\/\/static\.nhtsa\.gov\//);
    assert.match(line.text, /unreviewed, (low|medium) confidence.*another BMW model/);
  }
});

test("a note is never shown for another make, another module, no VIN or an engine list", () => {
  const d = uds("101F01", "12");
  assert.ok(makerLine(d, table, BMW));
  for (const vin of [OTHER, null, "", "WBA"]) assert.equal(makerLine(d, table, vin), undefined, String(vin));
  assert.equal(makerLine(uds("101F01", "40"), table, BMW), undefined);
  assert.equal(makerLine(uds("101F02", "12"), table, BMW), undefined);
  assert.equal(makerLine(detailFromObd(0x10, 0x1f, "stored", "0x12"), table, BMW), undefined);
  assert.match(faultText(d, table, BMW), /BMW service bulletin note: .*\n  Bulletin: https:/);
  assert.ok(faultText(d, table).includes(NO_HELP));
});

test("the page's table holds the BMW notes under the keys the page asks for", () => {
  assert.match(readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8"), /table\[`\$\{n\.address\}:\$\{n\.code\}`\]/);
});

test("with no line, only the shape of a standard code is described", () => {
  for (const code of ["P0099", "P0399", "P0A99", "U0199", "C0099", "B0099"]) {
    const hi = ("PCBU".indexOf(code[0]!) << 6) | (Number(code[1]) << 4) | parseInt(code[2]!, 16);
    const said = noLine(detailFromObd(hi, parseInt(code.slice(3), 16), "stored", "0x7E0"));
    const area = /Area: ([^.]+)\./.exec(structuralMeaning(code).text)?.[1];
    assert.equal(/in this area: ([^.]+)\./.exec(said)?.[1], area, code);
    assert.ok(said.startsWith(NO_HELP));
  }
  // P2Axx is an oxygen sensor family, so no P2 code gets an area from its third character.
  for (const [hi, lo] of [[0x2a, 0x99], [0x2f, 0x99]] as const) assert.doesNotMatch(noLine(detailFromObd(hi, lo, "stored", "0x7E0")), /in this area/);
  assert.match(noLine(detailFromObd(0x0a, 0x99, "stored", "0x7E0")), /hybrid drive/);
  assert.match(noLine(detailFromObd(0x14, 0x97, "stored", "0x7E0")), /we do not guess/);
  assert.equal(noLine(uds("030100", "12")), NO_HELP);
});
