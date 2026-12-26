import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { EnetLink, HSFZ_CTRL, HsfzDecoder, LAX_POLICY, LinkAnomaly, STRICT_POLICY, diagFrame, encodeHsfz, parseDiagPayload } from "../src/index.ts";
import type { Anomaly, Bytes } from "../src/index.ts";

/** A hostile or sloppy gateway. `onDiag` decides what to send back for each request. */
async function gateway(onDiag: (w: (b: Bytes) => void, source: number, target: number, uds: Bytes) => void) {
  const seen: number[] = [];
  let connections = 0;
  const socks = new Set<net.Socket>();
  const server = net.createServer((sock) => {
    connections++;
    socks.add(sock);
    sock.on("close", () => socks.delete(sock));
    sock.setNoDelay(true);
    sock.on("error", () => {});
    const dec = new HsfzDecoder();
    sock.on("data", (chunk) => {
      for (const f of dec.push(chunk)) {
        if (f.control !== HSFZ_CTRL.DIAG) continue;
        const { source, target, uds } = parseDiagPayload(f.payload);
        seen.push(target);
        sock.write(encodeHsfz(HSFZ_CTRL.ACK, f.payload.subarray(0, 2)));
        onDiag((b) => void sock.write(b), source, target, uds);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as net.AddressInfo).port;
  return { port, seen, get connections() { return connections; }, close: () => new Promise<void>((r) => { server.close(() => r()); for (const k of socks) k.destroy(); }) };
}

const VIN_REPLY = (vin: string): Bytes => Uint8Array.from([0x62, 0xf1, 0x90, ...Buffer.from(vin, "latin1")]);
const READ_VIN = Uint8Array.of(0x22, 0xf1, 0x90);
const GOOD = "WBA00000000000001";

async function withLink(onDiag: Parameters<typeof gateway>[0], run: (l: EnetLink, g: Awaited<ReturnType<typeof gateway>>, found: Anomaly[]) => Promise<void>, opts: Partial<ConstructorParameters<typeof EnetLink>[0]> = {}) {
  const g = await gateway(onDiag);
  const l = new EnetLink({ host: "127.0.0.1", port: g.port, reconnect: true, backoffMs: [1], drainMs: 0, ...opts });
  const found: Anomaly[] = [];
  l.on((e) => void (e.type === "anomaly" && found.push(e.anomaly)));
  try {
    await l.open();
    await run(l, g, found);
  } finally {
    await l.close();
    await g.close();
  }
}

test("[SR-122] control: a plain answer from the module asked raises nothing", async () => {
  await withLink((w, s, t) => w(diagFrame(t, s, VIN_REPLY(GOOD))), async (l, _g, found) => {
    assert.deepEqual([...(await l.request(0x12, READ_VIN))], [...VIN_REPLY(GOOD)]);
    assert.equal(found.length, 0);
    assert.equal(l.stats.anomalies, 0);
  });
});

test("[SR-122] a frame from an address we never asked is flagged and never answers a request", async () => {
  await withLink((w, s, t) => {
    w(diagFrame(0x99, s, VIN_REPLY("WBA99999999999999")));
    w(diagFrame(t, s, VIN_REPLY(GOOD)));
  }, async (l, _g, found) => {
    const r = await l.request(0x12, READ_VIN);
    assert.equal(Buffer.from(r.subarray(3)).toString(), GOOD, "the answer is the one from the module asked");
    assert.deepEqual(found.map((a) => a.kind), ["unexpected-source"]);
    assert.equal(found[0]?.abort, false);
  });
});

test("[SR-122] a frame that claims to come from this computer is flagged", async () => {
  await withLink((w, s, t) => {
    w(diagFrame(s, s, VIN_REPLY("WBA99999999999999")));
    w(diagFrame(t, s, VIN_REPLY(GOOD)));
  }, async (l, _g, found) => {
    await l.request(0x12, READ_VIN);
    assert.deepEqual(found.map((a) => a.kind), ["spoofed-tester"]);
  });
});

test("[SR-122] two different answers to one question close the link and the question fails", async () => {
  await withLink((w, s, t) => w(Uint8Array.from([...diagFrame(t, s, VIN_REPLY(GOOD)), ...diagFrame(t, s, VIN_REPLY("WBA11111111111112"))])), async (l, g, found) => {
    await assert.rejects(l.request(0x12, READ_VIN), (e: unknown) => e instanceof LinkAnomaly && e.anomaly.kind === "conflicting-reply");
    assert.equal(found[0]?.kind, "conflicting-reply");
    assert.equal(found[0]?.abort, true);
    assert.equal(l.state, "lost");
    assert.equal(g.seen.length, 1, "never retried on a new connection");
  });
});

test("[SR-122] a different second answer after the first was used closes the link", async () => {
  await withLink((w, s, t) => {
    w(diagFrame(t, s, VIN_REPLY(GOOD)));
    setTimeout(() => w(diagFrame(t, s, VIN_REPLY("WBA11111111111112"))), 30);
  }, async (l, _g, found) => {
    await l.request(0x12, READ_VIN);
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(found.at(-1)?.kind, "conflicting-reply");
    assert.equal(l.state, "lost");
  });
});

test("[SR-122] the same answer twice is flagged but does not close the link", async () => {
  await withLink((w, s, t) => {
    w(diagFrame(t, s, VIN_REPLY(GOOD)));
    setTimeout(() => w(diagFrame(t, s, VIN_REPLY(GOOD))), 30);
  }, async (l, _g, found) => {
    await l.request(0x12, READ_VIN);
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(found.at(-1)?.kind, "duplicate-reply");
    assert.equal(found.at(-1)?.abort, false);
    assert.equal(l.state, "ready");
  });
});

test("[SR-122] an answer that cannot be true is refused and never retried", async () => {
  await withLink((w, s, t) => w(diagFrame(t, s, Uint8Array.from([0x62, 0xf1, 0x90, ...new Array<number>(17).fill(0x07)]))), async (l, g, found) => {
    await assert.rejects(l.request(0x12, READ_VIN), (e: unknown) => e instanceof LinkAnomaly && e.anomaly.kind === "impossible-value");
    assert.equal(found[0]?.kind, "impossible-value");
    assert.equal(g.seen.length, 1);
  });
  await withLink((w, s, t) => w(diagFrame(t, s, Uint8Array.of(0x7f, 0x22, 0x00))), async (l) => {
    await assert.rejects(l.request(0x12, READ_VIN), LinkAnomaly);
  });
});

test("[SR-122] more acknowledgements than frames sent is flagged once", async () => {
  await withLink((w, s, t) => {
    for (let i = 0; i < 12; i++) w(encodeHsfz(HSFZ_CTRL.ACK, Uint8Array.of(0xf4, t)));
    w(diagFrame(t, s, VIN_REPLY(GOOD)));
  }, async (l, _g, found) => {
    await l.request(0x12, READ_VIN);
    assert.ok(found.some((a) => a.kind === "unsolicited-ack"));
    assert.equal(found.every((a) => !a.abort), true);
  });
});

test("[SR-120] with the strict address policy a public address, a name, this computer and a wrong port are refused before any socket is opened", async () => {
  const g = await gateway(() => undefined);
  try {
    for (const [host, port] of [["8.8.8.8", 6801], ["example.com", 6801], ["127.0.0.1", g.port], ["169.254.1.1", 80], ["::ffff:169.254.1.1", 6801], ["fc00::1", 6801]] as const) {
      const l = new EnetLink({ host, port, addressPolicy: STRICT_POLICY, connectTimeoutMs: 300 });
      await assert.rejects(l.open(), /Refused/, `${host}:${port}`);
    }
    assert.equal(g.connections, 0, "nothing reached the gateway");
  } finally {
    await g.close();
  }
});

test("[SR-120] a public address is refused even with the relaxed policy used by tests and the browser preview", async () => {
  const l = new EnetLink({ host: "93.184.216.34", addressPolicy: LAX_POLICY, connectTimeoutMs: 300 });
  await assert.rejects(l.open(), /not on your local network/);
});

test("[SR-120] the link can be tied to one network of this computer", async () => {
  await withLink((w, s, t) => w(diagFrame(t, s, VIN_REPLY(GOOD))), async (l) => {
    assert.equal((await l.request(0x12, READ_VIN))[0], 0x62);
  }, { localAddress: "127.0.0.1", addressPolicy: LAX_POLICY });
});

test("[SR-121] the identify question goes to one address, only that address is heard, and the answer is read for who it is", async () => {
  const { default: dgram } = await import("node:dgram");
  const { identifyAdapter, mayAnswer } = await import("../src/index.ts");
  assert.equal(mayAnswer("169.254.1.1"), true);
  assert.equal(mayAnswer("192.168.0.10", "192.168.0.10"), true);
  assert.equal(mayAnswer("192.168.0.11", "192.168.0.10"), false, "not the one asked");
  assert.equal(mayAnswer("8.8.8.8"), false, "not on the local network");
  assert.equal(mayAnswer("example.com"), false);
  const srv = dgram.createSocket("udp4");
  await new Promise<void>((r) => srv.bind(0, "127.0.0.1", () => r()));
  srv.on("message", (_m, from) => srv.send(encodeHsfz(HSFZ_CTRL.IDENT, Buffer.from("DIAGADR10BMWMAC0024F1A1B2C3BMWVINWBA00000000000001")), from.port, from.address));
  try {
    const id = await identifyAdapter("127.0.0.1", { port: (srv.address() as { port: number }).port, waitMs: 1000 });
    assert.deepEqual(id, { logical: 0x10, eid: "0024f1a1b2c3", vin: "WBA00000000000001" });
  } finally {
    srv.close();
  }
  assert.equal(await identifyAdapter("8.8.8.8", { waitMs: 50 }), undefined, "never asks a public address");
  assert.equal(await identifyAdapter("127.0.0.1", { port: 9, waitMs: 80 }), undefined, "silence is not an identity");
});

/* ------------------------------------------------------------------ red team: a stranger hiding behind a timed-out address */

test("[SR-122] red team: a reply from an address that was asked, never answered and is not waited on is a stranger", async () => {
  // A scan asks every address, so "asked" proves little. 0x30 never answers; later something answers as 0x30.
  let n = 0;
  await withLink((w, s, t, u) => {
    n++;
    if (t === 0x30) return; // silent module
    w(diagFrame(t, s, VIN_REPLY(GOOD)));
    if (u[0] === 0x22 && n >= 2) setTimeout(() => w(diagFrame(0x30, s, VIN_REPLY("WBA99999999999999"))), 20);
  }, async (l, _g, found) => {
    await assert.rejects(l.request(0x30, READ_VIN, 40));
    await l.request(0x12, READ_VIN);
    await new Promise((r) => setTimeout(r, 120));
    assert.deepEqual(found.map((a) => a.kind), ["unexpected-source"]);
    assert.equal(found[0]?.abort, false);
  });
});

test("[SR-122] red team: a late answer from a module that answered before is just a late answer, not a stranger", async () => {
  let n = 0;
  await withLink((w, s, t) => {
    n++;
    if (n === 1) return w(diagFrame(t, s, VIN_REPLY(GOOD)));
    setTimeout(() => w(diagFrame(t, s, VIN_REPLY(GOOD))), 150);
  }, async (l, _g, found) => {
    await l.request(0x12, READ_VIN);
    await assert.rejects(l.request(0x12, READ_VIN, 30));
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(found.some((a) => a.kind === "unexpected-source"), false, "it answered before, so it is not a stranger");
  });
});

test("[SR-122] red team: a timed-out address is believed only for a short while; later a reply from it is a stranger", async () => {
  const run = async (ttl: number): Promise<string[]> => {
    let got: string[] = [];
    await withLink((w, s, t) => {
      if (t === 0x30) return setTimeout(() => w(diagFrame(0x30, s, VIN_REPLY("WBA99999999999999"))), 150);
      w(diagFrame(t, s, VIN_REPLY(GOOD)));
    }, async (l, _g, found) => {
      await assert.rejects(l.request(0x30, READ_VIN, 30));
      await new Promise((r) => setTimeout(r, 300));
      got = found.map((a) => a.kind);
    }, { drainMs: 5, taintTtlMs: ttl });
    return got;
  };
  assert.deepEqual(await run(5000), [], "inside the window it is a late answer");
  assert.deepEqual(await run(60), ["unexpected-source"], "after the window it is a stranger");
});
