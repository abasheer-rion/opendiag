import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SimTransport } from "../../core/src/index.ts";
import { proCar } from "../../core/src/pro/index.ts";
import { PRO_ALLOWED, PRO_CHANNELS, PRO_FORBIDDEN_WORDS } from "../src/pro/contract.ts";
import { createProDispatcher } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { MAX_BODY, UPDATE_HOST, UPDATE_URL, USER_AGENT, checkForUpdate, cleanDownloadUrl, compareVersions, fetchManifestText, parseVersion, signatureHolds } from "../src/pro/update.ts";
import { RELEASE_PUBLIC_KEY } from "../src/pro/update-key.ts";

const here = import.meta.dirname;
const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A TEST key made here, in memory, for these tests only. The real release key is never made by code. */
const test1 = generateKeyPairSync("ed25519");
const test2 = generateKeyPairSync("ed25519");
const rawPub = (k: typeof test1): string => k.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
const PUB = rawPub(test1);

const GOOD = { product: "opendiag-pro", version: "0.2.0", released: "2026-12-24", notes: "Plain words about what changed.", download: `https://${UPDATE_HOST}/download/` };
function release(over: Record<string, unknown> = {}, key = test1): string {
  const payload = Buffer.from(JSON.stringify({ ...GOOD, ...over }));
  return JSON.stringify({ payload: payload.toString("base64"), signature: sign(null, payload, key.privateKey).toString("base64") });
}
const serve = (body: string) => async () => body;

test("[SR-108] a signed release file is read, and every kind of bad one fails closed", async () => {
  const ok = await checkForUpdate({ current: "0.1.0", publicKey: PUB, fetchText: serve(release()) });
  assert.equal(ok.reply.state, "available");
  if (ok.reply.state === "available") {
    assert.equal(ok.reply.message, "Version 0.2.0 available");
    assert.equal(ok.reply.notes, GOOD.notes);
  }
  assert.equal(ok.download, `https://${UPDATE_HOST}/download/`);

  for (const cur of ["0.2.0", "0.3.0", "1.0.0"]) {
    const r = await checkForUpdate({ current: cur, publicKey: PUB, fetchText: serve(release()) });
    assert.deepEqual(r.reply, { state: "up-to-date", message: "Up to date", current: cur }, `not offered over ${cur}`);
    assert.equal(r.download, undefined);
  }

  const good = JSON.parse(release()) as { payload: string; signature: string };
  const flipped = Buffer.from(good.payload, "base64");
  flipped[flipped.length - 3] = (flipped[flipped.length - 3] as number) ^ 1;
  const bad: Record<string, string> = {
    "signed by another key": release({}, test2),
    "payload altered after signing": JSON.stringify({ payload: flipped.toString("base64"), signature: good.signature }),
    "no signature": JSON.stringify({ payload: good.payload }),
    "empty signature": JSON.stringify({ payload: good.payload, signature: "" }),
    "extra field": JSON.stringify({ ...good, extra: 1 }),
    "an array": "[]",
    "not JSON": "<html>login</html>",
    "empty": "",
    "other product": release({ product: "opendiag" }),
    "version with a v": release({ version: "v0.2.0" }),
    "version with a tail": release({ version: "0.2.0-beta" }),
    "version too short": release({ version: "0.2" }),
    "version with a zero in front": release({ version: "01.2.0" }),
    "no notes": release({ notes: "" }),
    "huge notes": release({ notes: "x".repeat(1001) }),
    "no date": release({ released: "soon" }),
    "download on another host": release({ download: "https://example.com/download/" }),
    "download on a look-alike host": release({ download: `https://${UPDATE_HOST}.example.com/` }),
    "download over http": release({ download: `http://${UPDATE_HOST}/download/` }),
    "download with a login part": release({ download: `https://user:pw@${UPDATE_HOST}/` }),
    "download with a port": release({ download: `https://${UPDATE_HOST}:8443/` }),
    "download is a file link": release({ download: "file:///etc/passwd" }),
    "download is a script link": release({ download: "javascript:alert(1)" }),
    "too big": " ".repeat(MAX_BODY + 1),
  };
  for (const [what, body] of Object.entries(bad)) {
    const r = await checkForUpdate({ current: "0.1.0", publicKey: PUB, fetchText: serve(body) });
    assert.equal(r.reply.state, "failed", what);
    assert.equal(r.download, undefined, what);
    assert.match(r.reply.message, /^Could not check for updates\./, what);
  }
  // The network failing is a plain message too, and it does not say why in code words.
  const down = await checkForUpdate({ current: "0.1.0", publicKey: PUB, fetchText: async () => { throw new Error("ECONNREFUSED 10.0.0.1:443 secret detail"); } });
  assert.equal(down.reply.state, "failed");
  assert.doesNotMatch(down.reply.message, /ECONNREFUSED|secret|10\.0/);
  // This app's own version must be plain too.
  assert.equal((await checkForUpdate({ current: "dev", publicKey: PUB, fetchText: serve(release()) })).reply.state, "failed");
});

test("[SR-108] without the real release key the check refuses and sends nothing", async () => {
  assert.equal(RELEASE_PUBLIC_KEY, "", "the placeholder stays empty until the owner approves the real key");
  let calls = 0;
  const r = await checkForUpdate({ current: "0.1.0", fetchText: async () => (calls++, release()) });
  assert.equal(r.reply.state, "failed");
  assert.match(r.reply.message, /not set up/);
  assert.equal(calls, 0, "no request was made");
  const r2 = await checkForUpdate({ current: "0.1.0", publicKey: "", fetchText: async () => (calls++, release()) });
  assert.equal(r2.reply.state, "failed");
  assert.equal(calls, 0);
});

test("[SR-108] versions compare as three plain numbers; anything else is not a version; keys and signatures of the wrong size never hold", () => {
  assert.deepEqual(parseVersion("1.20.3"), [1, 20, 3]);
  for (const v of ["1.2", "1.2.3.4", "v1.2.3", "1.2.3-rc1", "1.2.x", "", " 1.2.3", "1.02.3", "9999999.0.0", 5, null, undefined]) assert.equal(parseVersion(v), undefined, String(v));
  assert.ok((compareVersions("0.10.0", "0.9.0") as number) > 0, "ten is more than nine");
  assert.ok((compareVersions("1.0.0", "0.99.99") as number) > 0);
  assert.equal(compareVersions("1.2.3", "1.2.3"), 0);
  assert.ok((compareVersions("0.0.1", "0.0.2") as number) < 0);
  assert.equal(compareVersions("1.2", "1.2.3"), undefined);
  const msg = Buffer.from("hello");
  const sig = sign(null, msg, test1.privateKey).toString("base64");
  assert.equal(signatureHolds(PUB, msg, sig), true);
  assert.equal(signatureHolds(rawPub(test2), msg, sig), false);
  assert.equal(signatureHolds(PUB, Buffer.from("hellp"), sig), false);
  assert.equal(signatureHolds("AAAA", msg, sig), false);
  assert.equal(signatureHolds(PUB, msg, "AAAA"), false);
  assert.equal(signatureHolds("not base64!", msg, sig), false);
  assert.equal(cleanDownloadUrl(`https://${UPDATE_HOST}/download/`), `https://${UPDATE_HOST}/download/`);
  assert.equal(cleanDownloadUrl(undefined), undefined);
});

test("[SR-108] the request is a bare GET to the fixed address and carries nothing about the owner or the car", async () => {
  assert.match(UPDATE_URL, /^https:\/\/opendiag\.endyland\.com\/[a-z0-9/._-]+$/);
  assert.ok(!UPDATE_URL.includes("?") && !UPDATE_URL.includes("#"), "no query string");
  assert.equal(new URL(UPDATE_URL).hostname, UPDATE_HOST);
  const real = globalThis.fetch;
  const seen: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return new Response(release(), { status: 200 });
  }) as typeof fetch;
  try {
    const text = await fetchManifestText(UPDATE_URL);
    assert.equal(text, release());
    assert.equal(seen.length, 1);
    const { url, init } = seen[0]!;
    assert.equal(url, UPDATE_URL);
    assert.equal(init.method, "GET");
    assert.equal(init.body, undefined);
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.deepEqual(Object.keys(init.headers as object).sort(), ["accept", "user-agent"], "only these two headers");
    assert.equal((init.headers as Record<string, string>)["user-agent"], USER_AGENT);
    assert.doesNotMatch(USER_AGENT, /\d|VIN|WBA|Mac|Darwin/i, "a generic agent: no version, no machine");
    // Any other address is refused before a request is made.
    for (const u of [`${UPDATE_URL}?vin=WBA123`, "http://opendiag.endyland.com/updates/pro-latest.json", "https://example.com/x"]) {
      await assert.rejects(() => fetchManifestText(u), /not the update address/);
    }
    assert.equal(seen.length, 1);
    // Answers that are not 200, or too big, are refused.
    globalThis.fetch = (async () => new Response("no", { status: 404 })) as typeof fetch;
    await assert.rejects(() => fetchManifestText(UPDATE_URL), /did not have/);
    globalThis.fetch = (async () => new Response("x".repeat(MAX_BODY + 5), { status: 200 })) as typeof fetch;
    await assert.rejects(() => fetchManifestText(UPDATE_URL), /too large/);
    globalThis.fetch = (async () => { throw new TypeError("redirect"); }) as typeof fetch;
    await assert.rejects(() => fetchManifestText(UPDATE_URL), /could not be reached/);
  } finally {
    globalThis.fetch = real;
  }
  const code = readFileSync(join(here, "..", "src", "pro", "update.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /\bvin\b|cookie|localStorage|hostname\(\)|userInfo|networkInterfaces|machine-?id|uuid/i, "nothing that names the owner, the machine or the car");
  assert.doesNotMatch(code, /writeFile|createWriteStream|child_process|spawn|execSync|execFile|autoUpdater|quitAndInstall/i, "it never downloads or installs");
});

/* ------------------------------------------------------------------ the session: when a check may run */

function rig(fetchText: (u: string) => Promise<string>, opened: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "pro-update-"));
  dirs.push(dir);
  const pc = proCar();
  const s = new ProSession(dir, { openCar: () => new SimTransport(pc.car), update: { version: "0.1.0", publicKey: PUB, fetchText, openExternal: async (u) => void opened.push(u) } });
  return { s, d: createProDispatcher(s) };
}

test("[SR-107] the update check refuses while a car is connected, a job runs or Real car mode is on", async () => {
  let calls: number = 0;
  const f = async (): Promise<string> => (calls++, release());
  const { s } = rig(f);
  // A pretend car, nothing running: allowed.
  assert.equal((await s.updateCheck()).state, "available");
  assert.equal(calls, 1);

  // A job in the middle of its work (here: the flag the runner sets), a scan, a read.
  for (const [field, word] of [["scanning", /scan or a read/], ["looking", /scan or a read/], ["assistHold", /job is running/]] as const) {
    const r = rig(f);
    (r.s as unknown as Record<string, boolean>)[field] = true;
    const before: number = calls;
    const reply = await r.s.updateCheck();
    assert.equal(reply.state, "blocked", field);
    assert.match(reply.message, word, field);
    assert.equal(calls, before, `${field}: nothing was fetched`);
    assert.equal((await r.s.updateOpen()).opened, false, `${field}: nor opened`);
  }
  // A real running job, through the runner: the check asked for in the middle of it is refused.
  const j = rig(f);
  const plan = await j.s.codingPlan("drl-night-dim", 2);
  const before2: number = calls;
  const run = j.s.codingApply(plan.proposal!.id, "Owner");
  let during: Awaited<ReturnType<typeof j.s.updateCheck>> | undefined;
  for (let i = 0; i < 200 && !during; i++) {
    await new Promise((r) => setImmediate(r));
    if (j.s.status().job) during = await j.s.updateCheck();
  }
  await run;
  assert.ok(during, "the job was seen running");
  assert.equal(during.state, "blocked");
  assert.match(during.message, /job is running/);
  assert.equal(calls, before2, "nothing was fetched during the job");

  // A real car connected: refused. Real car mode on: refused. Both off again: allowed.
  const c = rig(f);
  await c.s.connect("enet", "127.0.0.1");
  const car = await c.s.updateCheck();
  assert.equal(car.state, "blocked");
  assert.match(car.message, /car is connected/);
  c.s.setRealCar(true, true);
  const real = await c.s.updateCheck();
  assert.equal(real.state, "blocked");
  assert.equal(calls, before2, "nothing was fetched with a car");
  assert.equal((await c.s.updateOpen()).opened, false);
  c.s.setRealCar(false);
});

test("[SR-107] the download page opens only from a good check, only the address main found, and never while blocked", async () => {
  const opened: string[] = [];
  const { s } = rig(async () => release(), opened);
  assert.deepEqual(await s.updateOpen(), { opened: false, message: "Check for updates first." });
  assert.deepEqual(opened, []);
  const r = await s.updateCheck();
  assert.equal(r.state, "available");
  assert.ok(!JSON.stringify(r).includes("https://"), "the window is never handed an address");
  assert.deepEqual(await s.updateOpen(), { opened: true, message: "Opened the download page in your browser." });
  assert.deepEqual(opened, [`https://${UPDATE_HOST}/download/`]);
  // A later check that finds nothing forgets the address.
  const { s: s2 } = rig(async () => release({ version: "0.1.0" }), opened);
  await s2.updateCheck();
  assert.equal((await s2.updateOpen()).opened, false);
  // A failed opener is told plainly.
  const dir = mkdtempSync(join(tmpdir(), "pro-update-"));
  dirs.push(dir);
  const s3 = new ProSession(dir, { update: { version: "0.1.0", publicKey: PUB, fetchText: async () => release(), openExternal: async () => { throw new Error("boom"); } } });
  await s3.updateCheck();
  assert.deepEqual(await s3.updateOpen(), { opened: false, message: "The browser could not be opened." });
});

test("[SR-107] the update channels are reviewed network channels and nothing else reaches them", async () => {
  for (const name of [PRO_CHANNELS.updateCheck, PRO_CHANNELS.updateOpen]) {
    assert.ok(PRO_ALLOWED.includes(name), name);
    assert.doesNotMatch(name, PRO_FORBIDDEN_WORDS, name);
  }
  const channels = JSON.parse(readFileSync(join(here, "..", "..", "..", "docs", "safety", "channels.json"), "utf8")) as { channels: { name: string; class: string }[] };
  for (const name of [PRO_CHANNELS.updateCheck, PRO_CHANNELS.updateOpen]) assert.equal(channels.channels.find((c) => c.name === name)?.class, "network", name);
  assert.deepEqual(channels.channels.filter((c) => c.class === "network").map((c) => c.name).sort(), ["pro:update-check", "pro:update-open"], "no other network channel");
  // Through the dispatcher: no argument allowed.
  const { d } = rig(async () => release());
  await assert.rejects(() => d.invoke(PRO_CHANNELS.updateCheck, { url: "https://example.com" }), /takes no arguments/);
  await assert.rejects(() => d.invoke(PRO_CHANNELS.updateOpen, { url: "https://example.com" }), /takes no arguments/);
  assert.equal(((await d.invoke(PRO_CHANNELS.updateCheck, undefined)) as { state: string }).state, "available");
  // The window bridge and the preload name them as plain calls.
  const pre = readFileSync(join(here, "..", "src", "pro", "preload.cts"), "utf8");
  assert.match(pre, /updateCheck: \(\) => call\("pro:update-check"\)/);
  assert.match(pre, /updateOpen: \(\) => call\("pro:update-open"\)/);
  const bridge = readFileSync(join(here, "..", "pro-ui", "src", "bridge.ts"), "utf8");
  assert.match(bridge, /updateCheck: "pro:update-check"/);
  assert.match(bridge, /updateOpen: "pro:update-open"/);
  // Only the main process fetches. The window's content policy still allows no connection at all.
  const sec = readFileSync(join(here, "..", "src", "security.ts"), "utf8");
  assert.match(sec, /"connect-src 'none'"/);
  for (const f of ["update-check.tsx", "update-view.ts"]) {
    const t = readFileSync(join(here, "..", "pro-ui", "src", "expert", f), "utf8");
    assert.doesNotMatch(t, /\bfetch\s*\(|XMLHttpRequest|WebSocket|https?:\/\//, `${f} reaches no network and holds no address`);
    assert.doesNotMatch(t, /\bstyle=/, `${f} has no inline style`);
  }
});

test("[SR-109] the packaged app asks for no extra permission and no server entitlement", () => {
  const ent = readFileSync(join(here, "..", "entitlements.pro.plist"), "utf8").replace(/<!--[\s\S]*?-->/g, "");
  const keys = [...ent.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]);
  assert.deepEqual(keys.sort(), ["com.apple.security.cs.allow-jit", "com.apple.security.cs.allow-unsigned-executable-memory"]);
  assert.doesNotMatch(ent, /network\.server|network\.client|app-sandbox|camera|microphone|bluetooth|files\.|disable-library-validation|get-task-allow/);
  const pkg = readFileSync(join(here, "..", "scripts", "pro-package.ts"), "utf8");
  for (const word of ["NSCameraUsageDescription", "NSMicrophoneUsageDescription", "NSBluetoothAlwaysUsageDescription"]) assert.match(pkg, new RegExp(word), `${word} is stripped`);
  assert.match(pkg, /NSLocalNetworkUsageDescription/);
  assert.match(pkg, /asar: true/);
  assert.doesNotMatch(pkg.replace(/\/\/.*$/gm, ""), /osxSign|osxNotarize/, "no signing identity in the build script");
});

test("[SR-107] the window shows Up to date, Version X available with its notes and a download button, and says why a check was refused", async () => {
  const { updateLook } = await import("../pro-ui/src/expert/update-view.ts");
  assert.equal(updateLook(undefined), undefined);
  assert.deepEqual(updateLook({ state: "up-to-date", message: "Up to date", current: "0.1.0" }), { tone: "neutral", title: "Up to date", detail: "This is version 0.1.0, the newest one.", canOpen: false });
  const a = updateLook({ state: "available", message: "Version 0.2.0 available", current: "0.1.0", version: "0.2.0", notes: "What changed.", released: "2026-12-24" })!;
  assert.deepEqual([a.title, a.detail, a.canOpen], ["Version 0.2.0 available", "What changed.", true]);
  assert.equal(updateLook({ state: "blocked", message: "A car is connected.", })!.canOpen, false);
  assert.equal(updateLook({ state: "failed", message: "Could not check for updates." })!.canOpen, false);
  // The component: a button that does nothing until clicked, in both screen styles, and the repo's UI rules.
  const comp = readFileSync(join(here, "..", "pro-ui", "src", "expert", "update-check.tsx"), "utf8");
  assert.doesNotMatch(comp, /useEffect/, "no check on load: only the click");
  assert.match(comp, /Check for updates/);
  assert.match(readFileSync(join(here, "..", "pro-ui", "src", "App.tsx"), "utf8"), /<UpdateCheck /);
  assert.match(readFileSync(join(here, "..", "pro-ui", "src", "expert", "ExpertApp.tsx"), "utf8"), /<UpdateCheck /);
  const mine = [(readFileSync(join(here, "..", "pro-ui", "src", "pro.css"), "utf8").split("/* Updates:")[1] ?? ""), (readFileSync(join(here, "..", "pro-ui", "src", "expert", "expert.css"), "utf8").split(".ex-update")[1] ?? "")];
  for (const css of mine) {
    assert.ok(css.length > 20, "the update styles exist");
    assert.doesNotMatch(css.split("\n").slice(0, 4).join("\n"), /#[0-9a-fA-F]{3,8}\b|animation|transition|style=/, "tokens only, nothing moves");
  }
});
