import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { SimTransport } from "../../core/src/index.ts";
import { proCar } from "../../core/src/pro/index.ts";
import { PRO_ALLOWED, PRO_CHANNELS, PRO_FORBIDDEN_WORDS } from "../src/pro/contract.ts";
import { createProDispatcher } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { MAX_BODY, UPDATE_HOST, UPDATE_URL, USER_AGENT, checkForUpdate, cleanDownloadUrl, compareToOwn, compareVersions, fetchManifestText, parseOwnVersion, parseVersion, signatureHolds } from "../src/pro/update.ts";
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
  for (const [field, word] of [["scanning", /scan or a read/], ["looking", /scan or a read/], ["assistHold", /job is running/], ["realCar", /Real car mode is on/]] as const) {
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

/* ------------------------------------------------------------------ independent review (independent-review-agent-4): gaps found and closed */

test("[SR-107] a check is refused while a car is still connecting, and a connect is refused while a check is in the air", async () => {
  // 1. A connect that is still opening the adapter: no car link yet, but the car is being reached. The check must wait.
  let openIt!: () => void;
  const gate = new Promise<void>((r) => (openIt = r));
  let fetched = 0;
  const dir = mkdtempSync(join(tmpdir(), "pro-update-"));
  dirs.push(dir);
  const pc = proCar();
  const hanging = new SimTransport(pc.car);
  (hanging as unknown as { open: () => Promise<void> }).open = () => gate;
  const s = new ProSession(dir, { openCar: () => hanging, update: { version: "0.1.0", publicKey: PUB, fetchText: async () => (fetched++, release()) } });
  const connecting = s.connect("enet", "127.0.0.1").catch(() => undefined);
  await new Promise((r) => setImmediate(r));
  const during = await s.updateCheck();
  assert.equal(during.state, "blocked");
  assert.match(during.message, /car is connected|car is being connected/);
  assert.equal(fetched, 0, "nothing was fetched while the car was connecting");
  openIt();
  await connecting;

  // 2. A check that is in the air: a connect started now is refused, so a check never overlaps a car connection.
  let finish!: (t: string) => void;
  const slow = new Promise<string>((r) => (finish = r));
  const dir2 = mkdtempSync(join(tmpdir(), "pro-update-"));
  dirs.push(dir2);
  const s2 = new ProSession(dir2, { openCar: () => new SimTransport(proCar().car), update: { version: "0.1.0", publicKey: PUB, fetchText: () => slow } });
  const check = s2.updateCheck();
  await new Promise((r) => setImmediate(r));
  await assert.rejects(() => s2.connect("enet", "127.0.0.1"), /update check is running/);
  finish(release());
  assert.equal((await check).state, "available");
  // After it ends a connect is allowed again.
  assert.equal((await s2.connect("sim")).stage, "simulator");
});

test("[SR-107] the download page is refused after a good check once a job or a car is in the way", async () => {
  const opened: string[] = [];
  const { s } = rig(async () => release(), opened);
  assert.equal((await s.updateCheck()).state, "available");
  (s as unknown as Record<string, boolean>).assistHold = true;
  const r = await s.updateOpen();
  assert.equal(r.opened, false);
  assert.match(r.message, /job is running/);
  assert.deepEqual(opened, [], "the browser was not opened");
  (s as unknown as Record<string, boolean>).assistHold = false;
  (s as unknown as Record<string, boolean>).scanning = true;
  assert.equal((await s.updateOpen()).opened, false);
  (s as unknown as Record<string, boolean>).scanning = false;
  assert.equal((await s.updateOpen()).opened, true);
});

test("[SR-108] a session with no network wiring never reaches the network, even when a key is present", async () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => (calls++, new Response(release(), { status: 200 }))) as typeof fetch;
  try {
    const dir = mkdtempSync(join(tmpdir(), "pro-update-"));
    dirs.push(dir);
    // A key, a version, but no way to fetch: this is what every test and the browser preview helper build.
    const s = new ProSession(dir, { update: { version: "0.1.0", publicKey: PUB } });
    const r = await s.updateCheck();
    assert.equal(r.state, "failed");
    assert.equal(calls, 0, "the global fetch was never called");
    const dir2 = mkdtempSync(join(tmpdir(), "pro-update-"));
    dirs.push(dir2);
    const s2 = new ProSession(dir2, { update: { publicKey: PUB } });
    assert.equal((await s2.updateCheck()).state, "failed");
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = real;
  }
  // The real window wires the real fetch itself, in main.ts and nowhere else.
  const main = readFileSync(join(here, "..", "src", "pro", "main.ts"), "utf8");
  assert.match(main, /fetchText: fetchManifestText/);
  const web = readFileSync(join(here, "..", "scripts", "pro.ts"), "utf8");
  assert.doesNotMatch(web, /fetchManifestText|checkForUpdate/, "the preview helper has no way to the network");
});

test("[SR-108] the release date must be a real day, and the notes carry no direction-changing characters", async () => {
  for (const released of ["9999-99-99", "2026-02-30", "2026-13-01", "0000-00-00"]) {
    const r = await checkForUpdate({ current: "0.1.0", publicKey: PUB, fetchText: serve(release({ released })) });
    assert.equal(r.reply.state, "failed", released);
  }
  const r = await checkForUpdate({ current: "0.1.0", publicKey: PUB, fetchText: serve(release({ notes: "Fixes \u202egnirts\u202c and \u2066more\u2069 text." })) });
  assert.equal(r.reply.state, "available");
  if (r.reply.state === "available") assert.doesNotMatch(r.reply.notes, /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/);
  // Only direction marks are stripped; a notes line made of nothing else is not notes at all.
  assert.equal((await checkForUpdate({ current: "0.1.0", publicKey: PUB, fetchText: serve(release({ notes: "\u202e\u202c" })) })).reply.state, "failed");
});

test("[SR-108] a stored header that says the answer is too large is refused before the body is read", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response("{}", { status: 200, headers: { "content-length": String(MAX_BODY + 1) } })) as typeof fetch;
  try {
    await assert.rejects(() => fetchManifestText(UPDATE_URL), /too large/);
  } finally {
    globalThis.fetch = real;
  }
});

test("[SR-109] the Electron switches: read, set, and refused when the block is missing, doubled, of another version or removed", async () => {
  const { FUSE_ORDER, SENTINEL, WANTED, fuseProblems, readFuses, setFuses } = await import("../scripts/pro-fuses.ts");
  const block = (bytes: string, version = 1, count = bytes.length): Buffer => Buffer.concat([Buffer.from("junk-before-"), Buffer.from(SENTINEL), Buffer.from([version, count]), Buffer.from(bytes), Buffer.from("-junk-after")]);
  // Electron's own stock positions: run-as-node on, node options on, inspect on, integrity off, only-asar off, file privileges on.
  const stock = "101100011";
  const bin = block(stock);
  assert.equal(stock.length, FUSE_ORDER.length);
  assert.equal(readFuses(bin).RunAsNode, "on");
  assert.equal(readFuses(bin).EnableEmbeddedAsarIntegrityValidation, "off");
  assert.ok(fuseProblems(bin).length >= 5, "the stock binary has the switches open");
  const changed = setFuses(bin, WANTED);
  assert.deepEqual(changed.sort(), ["EnableEmbeddedAsarIntegrityValidation", "EnableNodeCliInspectArguments", "EnableNodeOptionsEnvironmentVariable", "GrantFileProtocolExtraPrivileges", "OnlyLoadAppFromAsar", "RunAsNode"]);
  assert.deepEqual(fuseProblems(bin), []);
  const now = readFuses(bin);
  assert.equal(now.RunAsNode, "off");
  assert.equal(now.EnableNodeOptionsEnvironmentVariable, "off");
  assert.equal(now.EnableNodeCliInspectArguments, "off");
  assert.equal(now.EnableEmbeddedAsarIntegrityValidation, "on");
  assert.equal(now.OnlyLoadAppFromAsar, "on");
  assert.equal(now.GrantFileProtocolExtraPrivileges, "off");
  assert.equal(now.EnableCookieEncryption, "off", "a switch that is not asked for is left alone");
  assert.equal(now.WasmTrapHandlers, "on", "a switch that is not asked for is left alone");
  assert.deepEqual(setFuses(bin, WANTED), [], "setting twice changes nothing");
  assert.equal(bin.subarray(0, 12).toString(), "junk-before-", "bytes outside the block are untouched");
  assert.ok(bin.subarray(-11).toString().endsWith("-junk-after"));
  // Anything unexpected is an error, never a guess.
  assert.throws(() => readFuses(Buffer.from("no block here")), /no fuse block/);
  assert.throws(() => readFuses(Buffer.concat([block(stock), block(stock)])), /more than one/);
  assert.throws(() => readFuses(block(stock, 2)), /not one this script knows/);
  assert.throws(() => readFuses(block("1011", 1, 4)), /fewer than/);
  assert.throws(() => readFuses(block("10110001x")), /unknown byte/);
  assert.throws(() => setFuses(block("r01100011"), WANTED), /was removed/);
  // The packager sets them before signing and refuses to go on if they are not as wanted; the launch check reads them again.
  const pkg = readFileSync(join(here, "..", "scripts", "pro-package.ts"), "utf8");
  assert.match(pkg, /setFuses\(fuseBytes, WANTED\)/);
  assert.match(pkg, /fuseProblems\(readFileSync\(framework\)\)/);
  assert.ok(pkg.indexOf("setFuses(fuseBytes") < pkg.indexOf('run("codesign"'), "the switches are set before the app is signed");
  const smoke = readFileSync(join(here, "..", "scripts", "pro-smoke.ts"), "utf8");
  assert.match(smoke, /fuseProblems\(/);
  assert.match(smoke, /ELECTRON_RUN_AS_NODE/);
  assert.equal(WANTED.RunAsNode, false);
  assert.equal(WANTED.OnlyLoadAppFromAsar, true);
});

test("[SR-109] the Intel launch check written in the release steps names the app from the folder pnpm runs it in", () => {
  // `pnpm --filter @opendiag/desktop` runs in packages/desktop, so a path from the repo root finds nothing there.
  const doc = readFileSync(join(here, "..", "..", "..", "docs", "ops", "pro-release.md"), "utf8");
  assert.equal(/pro:smoke -- --app "([^"]+)"/.exec(doc)?.[1], "release-pro/OpenDiag Pro-darwin-x64/OpenDiag Pro.app");
});

test("[SR-109] the window's build settings give real folder paths, not the path part of a URL", async () => {
  // A URL's path keeps "%20" for a space (and "/D:/..." on Windows), so the build finds nothing. A folder with a space shows it.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "opendiag vite ")));
  dirs.push(dir);
  const copy = join(dir, "vite.config.ts");
  writeFileSync(copy, readFileSync(join(here, "..", "pro-ui", "vite.config.ts")));
  const { default: config } = (await import(pathToFileURL(copy).href)) as { default: { root: string; resolve: { alias: { replacement: string }[] } } };
  assert.equal(join(config.root, "."), dir);
  for (const a of config.resolve.alias) assert.ok(!a.replacement.includes("%20") && !a.replacement.includes("\\"), a.replacement);
});

test("[SR-109] the owner-run signing scripts print no secret, need the Keychain items, make no key and sign every loose binary", () => {
  const sh = readFileSync(join(here, "..", "scripts", "pro-sign-notarize.sh"), "utf8");
  const code = sh.replace(/^\s*#.*$/gm, "");
  assert.match(code, /set -euo pipefail/);
  assert.doesNotMatch(code, /set -[a-z]*x|xtrace|--verbose=[3-9]/, "no command tracing that would print a value");
  assert.doesNotMatch(code, /\b(echo|printf|cat)\b[^\n]*\$\{?IDENTITY\b/, "the signing identity is never printed");
  // It reads by item name from the Keychain, never from an argument, and stops before changing anything when an item is missing.
  assert.match(code, /security find-generic-password -s "\$ID_ITEM" -w[^\n]*\|\| refuse/);
  assert.match(code, /notarytool history --keychain-profile[^\n]*\|\| refuse/);
  assert.ok(code.indexOf("refuse \"Keychain item") < code.indexOf("ditto \"$APP\""), "the refusals come before the app is copied");
  // It makes no key, certificate or credential.
  assert.doesNotMatch(code, /add-generic-password|add-internet-password|create-keychain|import |security import|store-credentials|genpkey|openssl|keygen|--password|--apple-id|--team-id/);
  // Every Mach-O file inside the frameworks is signed one by one, not only libraries (the crash handler and the update helper are not).
  assert.match(code, /Mach-O/);
  assert.match(code, /-perm \+111/);
  // The key making script never prints the private half and never replaces an existing key.
  const gen = readFileSync(join(here, "..", "scripts", "pro-release-keygen.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(gen, /console\.(log|error)\([^)]*\bpriv\b/, "the private key is not printed");
  assert.match(gen, /REFUSED: the Keychain already has/);
  const man = readFileSync(join(here, "..", "scripts", "pro-release-manifest.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(man, /readFileSync\(0, "utf8"\)/, "the private key arrives on stdin only");
  assert.doesNotMatch(man, /console\.(log|error)\([^)]*\b(priv|keyB64)\b/);
  assert.doesNotMatch(man, /writeFileSync\([^)]*\b(priv|keyB64)\b/, "the private key is never written");
});

test("[SR-108] fuzz: a damaged release file is never believed, and a signed one with odd fields never yields an unsafe link", async () => {
  let seed = 12345;
  const rnd = (n: number): number => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0), seed % n);
  const good = release();
  const ok = JSON.parse(good) as { payload: string; signature: string };
  let failed = 0;
  let sameAsOriginal = 0;
  for (let i = 0; i < 3000; i++) {
    let body = good;
    const kind = rnd(5);
    const at = rnd(body.length);
    if (kind === 0) body = body.slice(0, at);
    else if (kind === 1) body = body.slice(0, at) + String.fromCharCode(32 + rnd(95)) + body.slice(at + 1);
    else if (kind === 2) body = body.slice(0, at) + body.slice(at + 1 + rnd(5));
    else if (kind === 3) body = body.slice(0, at) + String.fromCharCode(rnd(0x3000)) + body.slice(at);
    else body = body + " ".repeat(rnd(40)) + (rnd(2) ? "\n" : "{}");
    const r = await checkForUpdate({ current: "0.1.0", publicKey: PUB, fetchText: serve(body) });
    let same = false;
    try {
      const o = JSON.parse(body) as { payload?: string; signature?: string };
      // Same bytes after decoding: spacing, or a spelling of the same base64 (the unused bits of its last letter, missing padding).
      same = typeof o.payload === "string" && typeof o.signature === "string" && Buffer.from(o.payload, "base64").equals(Buffer.from(ok.payload, "base64")) && Buffer.from(o.signature, "base64").equals(Buffer.from(ok.signature, "base64")) && Object.keys(o).length === 2;
    } catch {
      same = false;
    }
    if (r.reply.state === "available") {
      // Believed only when the signed bytes are exactly the ones that were signed; the reader may be stricter than that, never looser.
      assert.ok(same, `damaged file believed: ${JSON.stringify(body).slice(0, 120)}`);
      sameAsOriginal++;
    } else {
      failed++;
      assert.equal(r.reply.state, "failed");
      assert.equal(r.download, undefined);
    }
  }
  assert.ok(failed > 2500, `the fuzz saw damaged traffic (${failed})`);
  assert.ok(sameAsOriginal > 0, "the fuzz also saw harmless spacing changes");
  // Correctly signed, odd values (what a mistaken release could carry): whatever is accepted holds a link on our own host.
  const odd: unknown[] = ["", " ", "0.0.1", "99.99.99", "1e3", null, 5, true, [], {}, "x".repeat(300), "https://opendiag.endyland.com/ok", "HTTPS://OPENDIAG.ENDYLAND.COM/ok", "https://opendiag.endyland.com@evil.com/", "https://evil.com/\\@opendiag.endyland.com", "//opendiag.endyland.com/x", "https:opendiag.endyland.com", "data:text/html,<script>1</script>", "blob:https://opendiag.endyland.com/1", "ftp://opendiag.endyland.com/", "https://opendiag.endyland.com\u2024evil.com/"];
  let accepted = 0;
  for (let i = 0; i < 1500; i++) {
    const pick = (): unknown => odd[rnd(odd.length)];
    const over: Record<string, unknown> = { version: rnd(3) ? "0.2.0" : pick(), download: pick(), notes: rnd(3) ? "ok" : pick(), released: rnd(3) ? "2026-12-24" : pick(), product: rnd(4) ? "opendiag-pro" : pick() };
    const r = await checkForUpdate({ current: "0.1.0", publicKey: PUB, fetchText: serve(release(over)) });
    if (r.reply.state === "available") {
      accepted++;
      const u = new URL(r.download as string);
      assert.equal(u.protocol, "https:");
      assert.equal(u.hostname, UPDATE_HOST);
      assert.equal(u.username + u.password + u.port, "");
    } else assert.equal(r.download, undefined);
  }
  assert.ok(accepted > 50, `the fuzz saw accepted values too (${accepted})`);
});

test("[SR-108] a beta build compares correctly: older than its own release, and a beta tail is only accepted on this app's own version", async () => {
  assert.deepEqual(parseOwnVersion("0.1.0-beta.1"), { base: [0, 1, 0], beta: 1 });
  assert.deepEqual(parseOwnVersion("0.1.0"), { base: [0, 1, 0], beta: undefined });
  for (const v of ["0.1.0-beta", "0.1.0-beta.0", "0.1.0-beta.01", "0.1.0-rc.1", "0.1-beta.1", "v0.1.0-beta.1", "0.1.0-beta.1-x", "", 3]) assert.equal(parseOwnVersion(v), undefined, String(v));
  assert.ok((compareToOwn("0.1.0", "0.1.0-beta.1") as number) > 0, "the release is newer than its beta");
  assert.ok((compareToOwn("0.2.0", "0.1.0-beta.1") as number) > 0);
  assert.ok((compareToOwn("0.0.9", "0.1.0-beta.1") as number) < 0);
  assert.equal(compareToOwn("0.1.0", "0.1.0"), 0);
  assert.equal(compareToOwn("0.1.0-beta.2", "0.1.0-beta.1"), undefined, "release files stay plain");
  const newer = await checkForUpdate({ current: "0.1.0-beta.1", publicKey: PUB, fetchText: serve(release({ version: "0.1.0" })) });
  assert.equal(newer.reply.state, "available");
  const same = await checkForUpdate({ current: "0.1.0-beta.1", publicKey: PUB, fetchText: serve(release({ version: "0.0.9" })) });
  assert.equal(same.reply.state, "up-to-date");
  const bad = await checkForUpdate({ current: "0.1.0-beta", publicKey: PUB, fetchText: serve(release()) });
  assert.equal(bad.reply.state, "failed");
  assert.equal(JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")).version, "0.1.0-beta.3");
});

test("[SR-108] version compare edge cases: a model check over many numbers, and odd spellings are never a version", () => {
  // Model: an own version is (a,b,c,beta?) and a plain release is (a,b,c). A beta is older than the plain version with the same numbers.
  const nums = [0, 1, 2, 9, 10, 99, 100, 999999];
  let seen = 0;
  for (const ra of nums) for (const rb of [0, 1, 10]) for (const rc of [0, 1, 9]) {
    for (const oa of nums) for (const ob of [0, 1, 10]) for (const oc of [0, 1, 9]) for (const beta of [undefined, 1, 2, 10, 9999]) {
      const own = `${oa}.${ob}.${oc}${beta === undefined ? "" : `-beta.${beta}`}`;
      const rel = `${ra}.${rb}.${rc}`;
      const got = compareToOwn(rel, own) as number;
      const same = ra === oa && rb === ob && rc === oc;
      const sign = same ? (beta === undefined ? 0 : 1) : Math.sign(ra !== oa ? ra - oa : rb !== ob ? rb - ob : rc - oc);
      assert.equal(Math.sign(got), sign, `${rel} against ${own}`);
      seen++;
    }
  }
  assert.ok(seen > 10000);
  // Equal versions are equal. A beta of the same numbers is never "up to date" against its own release, and never newer than a lower release.
  assert.equal(compareToOwn("1.0.0", "1.0.0"), 0);
  assert.ok((compareToOwn("1.0.0", "1.0.0-beta.1") as number) > 0);
  assert.ok((compareToOwn("0.9.9", "1.0.0-beta.1") as number) < 0);
  // Anything that is not exactly numbers (plus an optional -beta.N on our own version) is not a version, whichever side it is on.
  const odd = ["", " ", "v1.0.0", "V1.0.0", "1.0.0+build.5", "1.0.0-beta.1+x", "1.0.0-beta.1 ", " 1.0.0", "1.0.0\n", "1.0.0-beta.1\n", "01.0.0", "1.00.0", "1.0.00", "1.0.0-beta.01", "1.0.0-beta.10000", "1.0.0-beta.2.3", "1.0.0-BETA.1", "1.0.0-beta.-1", "1.0.0-beta.1e1", "1.0", "1", "1.0.0.0", "1.0.0-", "-beta.1", "-1.0.0", "1.0.0-beta.1-beta.2", "1000000.0.0", "1.1000000.0", "99999999999999999999.0.0", "\u0661.0.0", "1.\u0660.0", "1.0.0-beta.\u0661", "\uFF11.0.0", "1.0.0\u0000", "NaN.0.0", "Infinity.0.0", "0x1.0.0", "1e2.0.0", "1.0.0-beta.1\u200b", "1.0.0‐beta.1"];
  for (const v of odd) {
    assert.equal(parseVersion(v), undefined, JSON.stringify(v));
    assert.equal(parseOwnVersion(v), undefined, JSON.stringify(v));
    assert.equal(compareToOwn(v, "1.0.0"), undefined, JSON.stringify(v));
    assert.equal(compareToOwn("1.0.0", v), undefined, JSON.stringify(v));
  }
  // A beta tail is accepted on our own version only, never on a release file.
  for (const b of ["1.0.0-beta.1", "1.0.0-beta.9999"]) {
    assert.equal(parseVersion(b), undefined);
    assert.ok(parseOwnVersion(b));
    assert.equal(compareToOwn(b, "1.0.0"), undefined);
  }
  // Random junk never throws and never parses unless it is exactly the allowed shape.
  let s = 12345;
  const rnd = (n: number) => (s = (s * 1103515245 + 12345) & 0x7fffffff) % n;
  const alphabet = ["0", "1", "9", ".", "-", "beta", "+", "v", " ", "\n", "\u0661", "e", "x"];
  const shape = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(-beta\.[1-9]\d{0,3})?$/;
  for (let i = 0; i < 20000; i++) {
    let v = "";
    for (let k = rnd(12); k > 0; k--) v += alphabet[rnd(alphabet.length)];
    assert.equal(parseOwnVersion(v) !== undefined, shape.test(v), JSON.stringify(v));
    assert.equal(parseVersion(v) !== undefined, shape.test(v) && !v.includes("-"), JSON.stringify(v));
  }
});

test("[SR-108] a downgrade or same-version manifest is never offered to a beta, and a newer plain one is", async () => {
  for (const [own, rel, state] of [["0.1.0-beta.1", "0.1.0", "available"], ["0.1.0-beta.9999", "0.1.1", "available"], ["0.1.0-beta.1", "0.0.99", "up-to-date"], ["0.1.0-beta.1", "0.0.0", "up-to-date"], ["0.1.0", "0.1.0", "up-to-date"], ["0.1.0", "0.0.9", "up-to-date"]] as const) {
    const r = await checkForUpdate({ current: own, publicKey: PUB, fetchText: serve(release({ version: rel })) });
    assert.equal(r.reply.state, state, `${own} against a release file saying ${rel}`);
    assert.equal(r.download !== undefined, state === "available");
  }
});
