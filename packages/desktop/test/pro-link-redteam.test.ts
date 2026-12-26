import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EnetLink, HSFZ_CTRL, HsfzDecoder, diagFrame, encodeHsfz, parseDiagPayload } from "../../core/src/index.ts";
import type { Bytes } from "../../core/src/index.ts";
import { CAR_DRL_DID, CAR_FEM_ADDRESS, PRO_CAR_PACK, proCar } from "../../core/src/pro/index.ts";
import { applyChecksum } from "../../core/src/index.ts";
import { ProSession } from "../src/pro/session.ts";

/**
 * Red team: a hostile gateway on the wire, the real link, the real session. Every attack the link can see must end with
 * writing off for the connection and no write frame sent after it. The gateway is the pretend car with one extra move per request.
 */

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const OPT = PRO_CAR_PACK.coding[0]!;
const FEATURE = "drl-night-dim-car";
const WRITE_SIDS = new Set([0x14, 0x2e, 0x2f, 0x31, 0x34, 0x35, 0x36, 0x37, 0x3d, 0x85, 0x11]);

function carBlock(): number[] {
  const b = new Uint8Array(OPT.block.length);
  for (let i = 0; i < 30; i++) b[i] = (i * 7 + 5) & 0xff;
  applyChecksum(OPT.integrity!.checksum, b);
  return [...b];
}

type Attack = "none" | "unexpected-source" | "spoofed-tester" | "conflict" | "late-conflict" | "duplicate" | "impossible-negative" | "impossible-vin" | "ack-flood" | "wrong-did-first";

async function rig() {
  const pc = proCar();
  pc.car.ecus.delete(0x6b);
  const fem = pc.car.ecus.get(CAR_FEM_ADDRESS)!;
  const dids = fem.cfg.dids as Record<number, number[]>;
  dids[0xf187] = [...Buffer.from("FEM-PART")];
  dids[0xf195] = [...Buffer.from("SW-FEM-UNDER-TEST")];
  dids[CAR_DRL_DID] = carBlock();
  fem.cfg.writableDids = [CAR_DRL_DID];
  const state = { attack: "none" as Attack, afterAttack: [] as number[], armedAt: -1, requests: 0 };
  const socks = new Set<net.Socket>();
  const server = net.createServer((sock) => {
    socks.add(sock);
    sock.on("close", () => socks.delete(sock));
    sock.on("error", () => {});
    sock.setNoDelay(true);
    const dec = new HsfzDecoder();
    sock.on("data", (chunk) => {
      for (const f of dec.push(chunk)) {
        if (f.control !== HSFZ_CTRL.DIAG) continue;
        const { source, target, uds } = parseDiagPayload(f.payload);
        state.requests++;
        if (state.attack !== "none") state.afterAttack.push(uds[0] as number);
        sock.write(encodeHsfz(HSFZ_CTRL.ACK, f.payload.subarray(0, 2)));
        const resp = pc.car.respond(target, uds);
        if (!resp) {
          sock.write(encodeHsfz(0x43, new Uint8Array(0))); // a real gateway says "no such destination", which keeps the scan quick
          continue;
        }
        const real = diagFrame(target, source, resp);
        const other = Uint8Array.from(resp);
        other[other.length - 1] = ((other[other.length - 1] as number) ^ 0x01) & 0xff;
        switch (state.attack) {
          case "unexpected-source": sock.write(diagFrame(0x99, source, resp)); sock.write(real); break;
          case "spoofed-tester": sock.write(diagFrame(source, source, resp)); sock.write(real); break;
          case "conflict": sock.write(Uint8Array.from([...real, ...diagFrame(target, source, other)])); break;
          case "late-conflict": sock.write(real); setTimeout(() => sock.write(diagFrame(target, source, other)), 40); break;
          case "duplicate": sock.write(real); setTimeout(() => sock.write(real), 40); break;
          case "impossible-negative": sock.write(diagFrame(target, source, Uint8Array.of(0x7f, uds[0] as number, 0x00))); break;
          case "impossible-vin": sock.write(diagFrame(target, source, uds[0] === 0x22 && uds[1] === 0xf1 && uds[2] === 0x90 ? Uint8Array.from([0x62, 0xf1, 0x90, ...new Array<number>(17).fill(0x07)]) : resp)); break;
          case "ack-flood": for (let i = 0; i < 12; i++) sock.write(encodeHsfz(HSFZ_CTRL.ACK, Uint8Array.of(0xf4, target))); sock.write(real); break;
          case "wrong-did-first": sock.write(diagFrame(target, source, Uint8Array.from([resp[0] as number, 0xf1, 0xee, 0x00]))); sock.write(real); break;
          default: sock.write(real);
        }
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as net.AddressInfo).port;
  const dir = mkdtempSync(join(tmpdir(), "pro-redteam-"));
  dirs.push(dir);
  const s = new ProSession(dir, {
    openCar: (_h, _p, o) => {
      const l = new EnetLink({ host: "127.0.0.1", port, ...(o ? { tester: o.tester, ...o.link } : {}), taintTtlMs: 30 });
      // A module the pretend car does not have never answers, so the scan need not wait the full time for it.
      const enqueue = (l as unknown as { enqueue(t: number, d: Bytes, ms: number, r: boolean): Promise<Bytes> }).enqueue.bind(l);
      (l as unknown as { enqueue: unknown }).enqueue = (t: number, d: Bytes, ms: number, r: boolean) => enqueue(t, d, pc.car.ecus.has(t) ? ms : 3, r);
      return l;
    },
  });
  await s.connect("enet", "127.0.0.1");
  s.setRealCar(true, true);
  return { s, fem, state, close: async () => { await s.connect("sim").catch(() => undefined); await new Promise<void>((r) => { server.close(() => r()); for (const k of socks) k.destroy(); }); } };
}

test("[SR-122] control: with no attack the same connection can write (so the tests below prove something)", async () => {
  const r = await rig();
  try {
    assert.equal(r.s.status().writesEnabled, true);
    await r.s.checks();
    assert.equal(r.s.status().writesEnabled, true);
    assert.equal(r.s.status().security?.items.find((i) => i.id === "anomaly")?.light, "green");
  } finally {
    await r.close();
  }
});

for (const attack of ["unexpected-source", "spoofed-tester", "conflict", "late-conflict", "duplicate", "impossible-negative", "impossible-vin", "ack-flood"] as const) {
  test(`[SR-122] attack on the wire: ${attack}. Writing goes off for the connection and no write frame follows`, async () => {
    const r = await rig();
    try {
      assert.equal(r.s.status().writesEnabled, true);
      r.state.attack = attack;
      await r.s.checks().catch(() => undefined);
      await r.s.vehicle().catch(() => undefined);
      await new Promise((x) => setTimeout(x, 150)); // a late second answer
      // A write job rereads the car number first, which is where a swapped car number shows.
      const plan = await r.s.codingPlan(FEATURE, 2, true).catch((e: unknown) => ({ job: { state: "aborted", reason: String(e) } }));
      const st = r.s.status();
      assert.equal(st.realCarMode, false, "Real car mode went off");
      assert.equal(st.writesEnabled, false);
      assert.equal(st.security?.overall, "red");
      assert.equal(st.security?.items.find((i) => i.id === "anomaly")?.light, "red");
      assert.equal(plan.job.state, "aborted", "no plan can start");
      assert.throws(() => r.s.setRealCar(true, true));
      assert.equal(r.fem.writeCount, 0);
      assert.deepEqual(r.state.afterAttack.filter((sid) => WRITE_SIDS.has(sid)), [], "no write service id after the attack began");
    } finally {
      await r.close();
    }
  });
}

test("[SR-122] an answer for a different question is never taken as the answer to this one", async () => {
  const r = await rig();
  try {
    r.state.attack = "wrong-did-first";
    const faults = await r.s.checks();
    assert.ok(Array.isArray(faults));
    assert.equal(r.fem.writeCount, 0);
  } finally {
    await r.close();
  }
});
