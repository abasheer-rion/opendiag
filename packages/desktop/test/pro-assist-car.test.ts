import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SimTransport, applyChecksum, asciiBytes, readField } from "../../core/src/index.ts";
import type { SimEcu } from "../../core/src/index.ts";
import { CAR_DRL_DID, CAR_FEM_ADDRESS, PRO_CAR_PACK, proCar } from "../../core/src/pro/index.ts";
import { assistFor } from "../src/pro/assist-run.ts";
import { ProSession } from "../src/pro/session.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const OPT = PRO_CAR_PACK.coding[0]!;

function carBlock(level: number): number[] {
  const b = new Uint8Array(OPT.block.length);
  for (let i = 0; i < 30; i++) b[i] = (i * 7 + 5) & 0xff;
  b[OPT.field.byte_offset] = ((b[OPT.field.byte_offset] ?? 0) & ~0x03) | (level & 3);
  applyChecksum(OPT.integrity!.checksum, b);
  return [...b];
}

/** A pretend real car: the demo modules plus a body module holding the candidate block, reached over the real-car path. */
async function rig(o: { on?: boolean } = {}): Promise<{ s: ProSession; fem: SimEcu; level(): number }> {
  const dir = mkdtempSync(join(tmpdir(), "assist-car-"));
  dirs.push(dir);
  const pc = proCar();
  pc.car.ecus.delete(0x6b);
  const fem = pc.car.ecus.get(CAR_FEM_ADDRESS)!;
  const dids = fem.cfg.dids as Record<number, number[]>;
  dids[0xf187] = [...asciiBytes("FEM-PART")];
  dids[0xf195] = [...asciiBytes("SW-FEM-UNDER-TEST")];
  dids[CAR_DRL_DID] = carBlock(0);
  fem.cfg.writableDids = [CAR_DRL_DID];
  const s = new ProSession(dir, { openCar: () => new SimTransport(pc.car) });
  await s.connect("enet", "127.0.0.1");
  if (o.on !== false) s.setRealCar(true, true);
  return { s, fem, level: () => readField(Uint8Array.from((fem.cfg.dids as Record<number, number[]>)[CAR_DRL_DID] ?? []), OPT.field) };
}

test("on a real car with Real car mode off, the assisted job refuses and sends nothing", async () => {
  const { s, fem, level } = await rig({ on: false });
  const v = await assistFor(s).start({ value: 1, name: "Owner", ack: true });
  assert.equal(v.report?.end, "refused");
  assert.match(v.report!.lines[0]!, /Real car mode is off/);
  assert.equal(fem.writeCount, 0);
  assert.equal(level(), 0);
  assert.match((await assistFor(s).view()).ready.why, /Real car mode is off/);
});

test("on a real car, the unverified entry needs the owner's agreement, or the job refuses before reading anything", async () => {
  const { s, fem } = await rig();
  const v = await assistFor(s).start({ value: 1, name: "Owner", ack: false });
  assert.equal(v.report?.end, "refused");
  assert.match(v.report!.lines[0]!, /I will test this on my car/);
  assert.equal(fem.writeCount, 0);
});

test("on a real car with the switches on, the whole job runs: canary first, then the change, read back, and the report is true", async () => {
  const { s, fem, level } = await rig();
  const v = await assistFor(s).start({ value: 2, name: "Owner", ack: true });
  assert.equal(v.report?.end, "done", v.report?.headline + " " + v.report?.lines.join(" "));
  assert.deepEqual(v.stages.map((x) => x.state).filter((x) => x !== "ok" && x !== "warn"), []);
  assert.equal(level(), 2);
  assert.equal(fem.writeCount, 2, "the no-change write, then the change");
  assert.match(v.stages[0]!.detail, /Car ending/);
  const back = await assistFor(s).answer("put-back");
  assert.equal(back.report?.end, "left-as-found");
  assert.equal(level(), 0);
});

test("switching Real car mode off while the job is between stages stops it and sends nothing more", async () => {
  const { s, fem, level } = await rig();
  const a = assistFor(s);
  // The owner switches the mode off at the first moment the app is working on the dry run.
  const orig = s.codingApply.bind(s);
  s.codingApply = (async (...args: Parameters<typeof orig>) => {
    s.setRealCar(false);
    return orig(...args);
  }) as typeof s.codingApply;
  const v = await a.start({ value: 2, name: "Owner", ack: true });
  assert.notEqual(v.report?.end, "done");
  assert.equal(fem.writeCount, 0);
  assert.equal(level(), 0);
});
