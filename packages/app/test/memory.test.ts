import { test } from "node:test";
import assert from "node:assert/strict";
import { recall, remember } from "../src/data/memory.ts";

test("memory: modules are kept per car, and bad storage is ignored", () => {
  const m = new Map<string, string>();
  const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  remember("A", { modules: [0x12, 0x29], skip: [0x29] }, s);
  assert.deepEqual(recall("A", s), { modules: [0x12, 0x29], skip: [0x29] });
  assert.deepEqual(recall("B", s), { modules: [], skip: [] });
  m.set("opendiag.modules.B", '{"modules":[1,1,223,999,"x"]}');
  assert.deepEqual(recall("B", s), { modules: [1], skip: [] });
});
