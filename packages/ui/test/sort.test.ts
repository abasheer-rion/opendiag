import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFilters, nextSort, sortRows, toggleId, type FilterDef } from "../src/sort.ts";

interface Row { id: string; n: number | null; s: string; hot?: boolean }
const rows: Row[] = [
  { id: "a", n: 5, s: "pear" },
  { id: "b", n: null, s: "apple" },
  { id: "c", n: 9, s: "fig", hot: true },
  { id: "d", n: 1, s: "kiwi" },
];
const get = (r: Row, k: "n" | "s") => r[k];

test("nextSort: same key flips, new key starts descending", () => {
  assert.deepEqual(nextSort({ key: "n", dir: "desc" }, "n"), { key: "n", dir: "asc" });
  assert.deepEqual(nextSort({ key: "n", dir: "asc" }, "n"), { key: "n", dir: "desc" });
  assert.deepEqual(nextSort({ key: "n", dir: "asc" }, "s"), { key: "s", dir: "desc" });
});

test("sortRows: numbers, strings, missing values last in both directions", () => {
  assert.deepEqual(sortRows(rows, get, { key: "n", dir: "desc" }).map((r) => r.id), ["c", "a", "d", "b"]);
  assert.deepEqual(sortRows(rows, get, { key: "n", dir: "asc" }).map((r) => r.id), ["d", "a", "c", "b"]);
  assert.deepEqual(sortRows(rows, get, { key: "s", dir: "asc" }).map((r) => r.id), ["b", "c", "d", "a"]);
});

test("sortRows: pinned rows stay first and the input is not changed", () => {
  const copy = [...rows];
  const out = sortRows(rows, get, { key: "n", dir: "asc" }, (r) => r.id === "a");
  assert.equal(out[0]!.id, "a");
  assert.deepEqual(rows, copy);
});

const defs: FilterDef<Row>[] = [
  { id: "big", label: "Big", test: (r) => (r.n ?? 0) > 2 },
  { id: "hot", label: "Hot", test: (r) => Boolean(r.hot) },
];

test("applyFilters: filters combine with AND, text query narrows further", () => {
  assert.deepEqual(applyFilters(rows, defs, []).map((r) => r.id), ["a", "b", "c", "d"]);
  assert.deepEqual(applyFilters(rows, defs, ["big"]).map((r) => r.id), ["a", "c"]);
  assert.deepEqual(applyFilters(rows, defs, ["big", "hot"]).map((r) => r.id), ["c"]);
  assert.deepEqual(applyFilters(rows, defs, ["big"], " PE ", (r) => r.s).map((r) => r.id), ["a"]);
  assert.deepEqual(applyFilters(rows, defs, ["nope"]).length, 4);
});

test("toggleId adds and removes", () => {
  assert.deepEqual(toggleId(["a"], "b"), ["a", "b"]);
  assert.deepEqual(toggleId(["a", "b"], "a"), ["b"]);
});
