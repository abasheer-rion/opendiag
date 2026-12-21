import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { connect as tcpConnect } from "node:net";
import { startSimHsfzServer, demoVehicle } from "../../core/src/index.ts";
import { DesktopSession } from "../../desktop/src/handlers.ts";
import { EnetLink } from "../../core/src/index.ts";
import { hostAllowed, originAllowed, startHelper, tokenMatches } from "../src/helper.ts";

const TOKEN = "test-pairing-code-0123456789abcdef";
const ORIGIN = "https://opendiag.endyland.com";

async function withHelper<T>(fn: (h: Awaited<ReturnType<typeof startHelper>>) => Promise<T>, session?: DesktopSession): Promise<T> {
  const h = await startHelper({ port: 0, token: TOKEN, ...(session ? { session } : {}) });
  try { return await fn(h); } finally { await h.close(); }
}

const rpc = (h: { url: string }, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${h.url}/rpc`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, ...headers },
    body: JSON.stringify(body),
  });

test("origin and host allow-lists", () => {
  assert.equal(originAllowed(ORIGIN), true);
  assert.equal(originAllowed("http://127.0.0.1:5173"), true);
  assert.equal(originAllowed("http://localhost:5173"), true);
  assert.equal(originAllowed("https://evil.example"), false);
  assert.equal(originAllowed("https://opendiag.endyland.com.evil.example"), false);
  assert.equal(originAllowed(undefined), false);
  assert.equal(hostAllowed("127.0.0.1:17321", 17321), true);
  assert.equal(hostAllowed("evil.example:17321", 17321), false);
  assert.equal(hostAllowed("127.0.0.1:9999", 17321), false);
  assert.equal(tokenMatches(TOKEN, TOKEN), true);
  assert.equal(tokenMatches("wrong-pairing-code-0123456789", TOKEN), false);
});

test("health, CORS preflight, and RPC require pairing + allowed origin", async () => {
  await withHelper(async (h) => {
    const health = await fetch(`${h.url}/health`, { headers: { Origin: ORIGIN } });
    assert.equal(health.status, 200);
    assert.equal(health.headers.get("access-control-allow-origin"), ORIGIN);
    assert.equal(health.headers.get("access-control-allow-private-network"), "true");
    assert.deepEqual(await health.json(), { ok: true, service: "opendiag-helper", readOnly: true, authRequired: true });

    const pre = await fetch(`${h.url}/rpc`, { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST" } });
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get("access-control-allow-headers") ?? "", /Authorization/);

    assert.equal((await rpc(h, { channel: "adapters:list" }, { Authorization: "Bearer wrong-pairing-code-0123456789" })).status, 401);
    assert.equal((await rpc(h, { channel: "adapters:list" }, { Origin: "https://evil.example" })).status, 403);

    const ok = await rpc(h, { id: 7, channel: "adapters:list" });
    assert.equal(ok.status, 200);
    const body = await ok.json() as { id: number; ok: boolean; data: { id: string }[] };
    assert.equal(body.id, 7);
    assert.deepEqual(body.data.map((a) => a.id), ["demo", "sim", "enet"]);

    // No raw/write channels exist, even paired.
    const bad = await (await rpc(h, { channel: "faults:clear", args: {} })).json() as { ok: boolean; error: string };
    assert.equal(bad.ok, false);
    assert.match(bad.error, /unknown channel/);
  });
});

test("browser flow over HTTP: connect ENET to fake HSFZ gateway, faults, live, disconnect", async () => {
  const gateway = await startSimHsfzServer(demoVehicle());
  try {
    const session = new DesktopSession((a) => new EnetLink({ host: a.host ?? "", port: gateway.port }));
    await withHelper(async (h) => {
      const call = async (channel: string, args?: unknown) => {
        const r = await rpc(h, { channel, ...(args === undefined ? {} : { args }) });
        const b = await r.json() as { ok: boolean; data: never; error?: string };
        assert.equal(b.ok, true, b.error);
        return b.data;
      };
      const c = await call("session:connect", { adapter: "enet", host: "127.0.0.1" }) as { connected: boolean; readOnly: boolean };
      assert.equal(c.connected, true);
      assert.equal(c.readOnly, true);
      const f = await call("faults:read", { target: 0x12 }) as { faults: unknown[] };
      assert.ok(f.faults.length > 0);
      const live = await call("live:read", { pids: [0x0c] }) as { pid: number }[];
      assert.ok(live.some((r) => r.pid === 0x0c));
      assert.deepEqual(await call("session:disconnect"), { connected: false });
    }, session);
  } finally { await gateway.close(); }
});

function wsClient(port: number, origin: string): Promise<{ send(s: string): void; next(): Promise<string>; close(): void }> {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString("base64");
    const sock = tcpConnect(port, "127.0.0.1", () => {
      sock.write(
        `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\nOrigin: ${origin}\r\n\r\n`,
      );
    });
    let buf = Buffer.alloc(0);
    let upgraded = false;
    const queue: string[] = [];
    const waiters: ((s: string) => void)[] = [];
    sock.on("error", reject);
    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const end = buf.indexOf("\r\n\r\n");
        if (end < 0) return;
        const head = buf.subarray(0, end).toString();
        if (!head.includes("101")) return reject(new Error(head));
        const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
        assert.ok(head.includes(accept));
        buf = buf.subarray(end + 4);
        upgraded = true;
        resolve({
          send(text) {
            const payload = Buffer.from(text);
            const mask = randomBytes(4);
            const head2 = payload.length < 126 ? Buffer.from([0x81, 0x80 | payload.length]) : Buffer.from([0x81, 0xfe, payload.length >> 8, payload.length & 0xff]);
            const masked = Buffer.from(payload.map((b, i) => b ^ mask[i % 4] as number));
            sock.write(Buffer.concat([head2, mask, masked]));
          },
          next: () => queue.length ? Promise.resolve(queue.shift() as string) : new Promise((r) => waiters.push(r)),
          close: () => sock.destroy(),
        });
      }
      for (;;) {
        if (buf.length < 2) break;
        let len = (buf[1] as number) & 0x7f;
        let off = 2;
        if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
        if (buf.length < off + len) break;
        const text = buf.subarray(off, off + len).toString();
        buf = buf.subarray(off + len);
        const w = waiters.shift();
        if (w) w(text); else queue.push(text);
      }
    });
  });
}

test("websocket: origin checked, auth first message, then RPC", async () => {
  await withHelper(async (h) => {
    await assert.rejects(wsClient(h.port, "https://evil.example"), /403/);
    const ws = await wsClient(h.port, ORIGIN);
    try {
      ws.send(JSON.stringify({ channel: "adapters:list" }));
      assert.match(await ws.next(), /pairing code needed/);
    } finally { ws.close(); }
    const ws2 = await wsClient(h.port, ORIGIN);
    try {
      ws2.send(JSON.stringify({ type: "auth", token: TOKEN }));
      assert.match(await ws2.next(), /"type":"auth"/);
      ws2.send(JSON.stringify({ id: 3, channel: "link:status" }));
      const reply = JSON.parse(await ws2.next()) as { id: number; ok: boolean; data: { connected: boolean } };
      assert.equal(reply.id, 3);
      assert.equal(reply.ok, true);
      assert.equal(reply.data.connected, false);
    } finally { ws2.close(); }
  });
});
