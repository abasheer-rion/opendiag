import assert from "node:assert/strict";
import { test } from "node:test";
import { createHelperApi, helperBaseUrl } from "../src/data/helper-source.ts";

test("helper address must be loopback", () => {
  assert.equal(helperBaseUrl("http://127.0.0.1:17321"), "http://127.0.0.1:17321");
  assert.equal(helperBaseUrl("http://localhost:17321/"), "http://localhost:17321");
  for (const bad of ["https://127.0.0.1:17321", "http://192.168.0.10:17321", "http://example.com", "http://127.0.0.1:17321/rpc", "http://user@127.0.0.1:17321"]) {
    assert.throws(() => helperBaseUrl(bad), /on this computer/, bad);
  }
});

test("helper api sends pairing code as a header, never in the URL, and maps channels", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const api = createHelperApi({
    token: "abcd efgh-ijkl mnop qrst",
    fetch: async (url, init) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ ok: true, data: [{ id: "enet" }] }), { headers: { "Content-Type": "application/json" } });
    },
  });
  assert.deepEqual(await api.listAdapters(), [{ id: "enet" }]);
  assert.equal(seen[0]?.url, "http://127.0.0.1:17321/rpc");
  assert.ok(!seen[0]?.url.includes("abcd"));
  assert.equal((seen[0]?.init.headers as Record<string, string>).Authorization, "Bearer abcdefghijklmnopqrst");
  assert.deepEqual(JSON.parse(seen[0]?.init.body as string), { id: 1, channel: "adapters:list" });
});

test("helper api plain errors: bad code and helper not running", async () => {
  const bad = createHelperApi({ token: "0123456789abcdef0123", fetch: async () => new Response(JSON.stringify({ ok: false, error: "pairing code needed" }), { status: 401 }) });
  await assert.rejects(bad.listAdapters(), /pairing code was not accepted/);
  const down = createHelperApi({ token: "0123456789abcdef0123", fetch: async () => { throw new Error("refused"); } });
  await assert.rejects(down.listAdapters(), /opendiag helper/);
});
