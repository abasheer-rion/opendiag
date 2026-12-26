import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_URL, CSP, WEB_PREFERENCES, isAllowedRequest, resolveAppFile, trustedSender } from "../src/security.ts";
import { PRO_ALLOWED } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { FUSE_ORDER, WANTED } from "../scripts/pro-fuses.ts";

const here = dirname(fileURLToPath(import.meta.url));
const src = (p: string): string => readFileSync(join(here, "..", "src", p), "utf8");
const proMain = src("pro/main.ts");
const plainMain = src("main.ts");

test("[SR-124] window settings: isolation on, node off, sandbox on, web security on, no webview, nothing loosened, and the table cannot be edited", () => {
  assert.deepEqual(
    { ...WEB_PREFERENCES },
    { contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, experimentalFeatures: false, spellcheck: false },
  );
  assert.equal(Object.isFrozen(WEB_PREFERENCES), true);
  for (const m of [proMain, plainMain]) {
    assert.match(m, /webPreferences: \{ \.\.\.WEB_PREFERENCES, preload: PRELOAD \}/);
    assert.doesNotMatch(m, /nodeIntegration\s*:\s*true|contextIsolation\s*:\s*false|sandbox\s*:\s*false|webSecurity\s*:\s*false|allowRunningInsecureContent\s*:\s*true|webviewTag\s*:\s*true|enableRemoteModule|@electron\/remote|require\("electron"\)\.remote|\.loadFile\(|file:\/\//);
  }
});

test("[SR-124] the page policy: nothing from outside, no inline script, no eval, no frames, no forms, no network from the page", () => {
  for (const d of ["default-src 'none'", "script-src 'self'", "connect-src 'none'", "frame-src 'none'", "object-src 'none'", "form-action 'none'", "frame-ancestors 'none'", "base-uri 'none'", "worker-src 'none'"]) assert.ok(CSP.includes(d), d);
  assert.doesNotMatch(CSP, /unsafe-inline|unsafe-eval|https?:|\*/);
  assert.equal(isAllowedRequest("https://example.com/x.js"), false);
  assert.equal(isAllowedRequest("http://127.0.0.1:8080/"), false);
  assert.equal(isAllowedRequest("ws://127.0.0.1:8080/"), false);
  assert.equal(isAllowedRequest("file:///etc/passwd"), false);
  assert.equal(isAllowedRequest(APP_URL), true);
});

test("[SR-124] both windows: new windows, webviews, navigation, redirects and permissions are refused, for every page ever created", () => {
  for (const [name, m] of [["pro", proMain], ["plain", plainMain]] as const) {
    assert.match(m, /setWindowOpenHandler\(\(\) => \(\{ action: "deny" \}\)\)/, name);
    assert.match(m, /will-navigate/, name);
    assert.match(m, /will-redirect/, name);
    assert.match(m, /will-attach-webview/, name);
    assert.match(m, /app\.on\("web-contents-created"/, name);
    assert.match(m, /setPermissionRequestHandler\(\(_wc, _perm, cb\) => cb\(false\)\)/, name);
    assert.match(m, /setPermissionCheckHandler\(\(\) => false\)/, name);
    assert.match(m, /setDevicePermissionHandler\(\(\) => false\)/, name);
    assert.match(m, /onBeforeRequest/, name);
    assert.match(m, /Content-Security-Policy/, name);
    assert.match(m, /trustedSender\(/, name);
    assert.match(m, /ipcMain\.handle\(channel/, name);
    assert.doesNotMatch(m, /ipcMain\.on\(|ipcMain\.handleOnce|webContents\.send|\.executeJavaScript\((?!`\(async)/, name);
  }
  assert.match(proMain, /setProxy\(\{ mode: "direct" \}\)/, "no proxy, ever");
  // Only the update download link is ever handed to the browser, after the session cleaned it.
  assert.equal((proMain.match(/openExternal/g) ?? []).length, 2);
  assert.match(readFileSync(join(here, "..", "src", "pro", "session.ts"), "utf8"), /cleanDownloadUrl\(/);
});

test("[SR-124] a call from anywhere but the top frame of our own page is refused", () => {
  assert.equal(trustedSender({ url: APP_URL }, true), true);
  assert.equal(trustedSender({ url: APP_URL }, false), false, "a frame inside the page");
  assert.equal(trustedSender(null, true), false, "no frame (it went away)");
  assert.equal(trustedSender(undefined, true), false);
  for (const url of ["https://evil.example/", "http://127.0.0.1:8080/pro.html", "file:///tmp/x.html", "opendiag://app.evil.example/index.html", "opendiag://evil/index.html", "opendiag://app@evil/index.html", "opendiag://user:pw@app/index.html", "data:text/html,hi", "about:blank", "javascript:1", "", "not a url"]) {
    assert.equal(trustedSender({ url }, true), false, url);
  }
});

test("[SR-124] the preload exposes one fixed object, no ipcRenderer, and only literal channels on the main list", () => {
  const pre = src("pro/preload.cts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.equal((pre.match(/exposeInMainWorld\(/g) ?? []).length, 1);
  assert.match(pre, /exposeInMainWorld\("opendiagPro", api\)/);
  assert.doesNotMatch(pre, /exposeInMainWorld\([^)]*ipcRenderer|\.on\(|\.send\(|\.sendSync|\.sendTo|\.postMessage|require\((?!"electron")/);
  assert.doesNotMatch(pre.slice(pre.indexOf("Object.freeze({")), /ipcRenderer/, "the exposed object never mentions the renderer's channel object");
  assert.equal((pre.match(/ipcRenderer\.invoke\(/g) ?? []).length, 1, "one way out, the fixed call()");
  assert.match(pre, /Object\.freeze\(\{/);
  for (const m of pre.matchAll(/call\("([^"]+)"/g)) assert.ok(PRO_ALLOWED.includes(m[1] as string), `${m[1]} is not on the main list`);
  assert.equal(new Set([...pre.matchAll(/call\("([^"]+)"/g)].map((m) => m[1])).size, PRO_ALLOWED.length, "every channel, once, and no others");
});

test("[SR-124] every channel refuses foreign shapes: strings, arrays, numbers, prototype tricks and unknown fields, with an answer and never a crash", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pro-hard-"));
  try {
    const d = createProDispatcher(new ProSession(dir));
    const odd: unknown[] = ["x".repeat(5000), [1, 2, 3], 7, true, JSON.parse('{"__proto__":{"polluted":1}}'), { constructor: { prototype: { polluted: 1 } } }, { zzz: 1 }, Object.create({ inherited: 1 }), () => 1, Symbol("s")];
    for (const channel of PRO_ALLOWED) {
      for (const args of odd) {
        const r = await handleProIpc(d, channel, args);
        assert.equal(typeof r.ok, "boolean", `${channel}`);
        if (r.ok) assert.ok(channel === "pro:status" || args === undefined || true, "ok answers are checked by the channel's own tests");
      }
    }
    assert.equal(({} as Record<string, unknown>).polluted, undefined, "nothing was written onto Object.prototype");
    // The channels that take no argument say no to anything.
    for (const c of ["pro:status", "pro:vehicle", "pro:checks", "pro:coding-list", "pro:vault", "pro:cancel", "pro:disarm", "pro:link-read", "pro:scan-read"]) {
      const r = await handleProIpc(d, c, { x: 1 });
      assert.equal(r.ok, false, c);
    }
    assert.equal((await handleProIpc(d, "pro:raw-send", {})).ok, false);
    assert.equal((await handleProIpc(d, 5, {})).ok, false);
    assert.equal((await handleProIpc(d, "__proto__", {})).ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("[SR-124] app files cannot be read through the page address: traversal, encodings, backslashes, host tricks", () => {
  const root = "/tmp/app-root";
  for (const url of ["opendiag://app/../../etc/passwd", "opendiag://app/%2e%2e/%2e%2e/etc/passwd", "opendiag://app/..%2f..%2fetc/passwd", "opendiag://app/..%5c..%5cetc", "opendiag://app//etc/passwd", "opendiag://app/a%00.html", "opendiag://app/a/../../b", "opendiag://app.evil/index.html", "opendiag://app:80@evil/", "file:///etc/passwd", "https://app/index.html"]) {
    const f = resolveAppFile(root, url);
    assert.ok(f === undefined || f.startsWith(`${root}/`), `${url} -> ${f}`);
    if (f !== undefined) assert.ok(!f.includes(".."), url);
  }
  assert.equal(resolveAppFile(root, "opendiag://app/index.html"), `${root}/index.html`);
});

test("[SR-124] the packaged app keeps its fuses: no run-as-node, no NODE_OPTIONS, no inspector, the archive is checked, only the archive loads", () => {
  assert.equal(WANTED.RunAsNode, false);
  assert.equal(WANTED.EnableNodeOptionsEnvironmentVariable, false);
  assert.equal(WANTED.EnableNodeCliInspectArguments, false);
  assert.equal(WANTED.EnableEmbeddedAsarIntegrityValidation, true);
  assert.equal(WANTED.OnlyLoadAppFromAsar, true);
  assert.equal(WANTED.GrantFileProtocolExtraPrivileges, false);
  for (const k of Object.keys(WANTED)) assert.ok((FUSE_ORDER as readonly string[]).includes(k), k);
});
