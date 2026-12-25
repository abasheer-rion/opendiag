import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_URL, CSP, WEB_PREFERENCES, isAllowedRequest, isAppUrl, resolveAppFile } from "../src/security.ts";

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

test("[SR-082] web preferences: isolation on, node off, sandbox on", () => {
  assert.equal(WEB_PREFERENCES.contextIsolation, true);
  assert.equal(WEB_PREFERENCES.nodeIntegration, false);
  assert.equal(WEB_PREFERENCES.nodeIntegrationInWorker, false);
  assert.equal(WEB_PREFERENCES.nodeIntegrationInSubFrames, false);
  assert.equal(WEB_PREFERENCES.sandbox, true);
  assert.equal(WEB_PREFERENCES.webSecurity, true);
  assert.equal(WEB_PREFERENCES.webviewTag, false);
  assert.equal(WEB_PREFERENCES.allowRunningInsecureContent, false);
});

test("[SR-082] CSP: nothing from outside, no inline or eval scripts, no network", () => {
  assert.match(CSP, /default-src 'none'/);
  assert.match(CSP, /script-src 'self'(;|$)/);
  assert.match(CSP, /connect-src 'none'/);
  assert.match(CSP, /frame-ancestors 'none'/);
  assert.match(CSP, /form-action 'none'/);
  assert.doesNotMatch(CSP, /unsafe-inline|unsafe-eval|\*|https?:/);
});

test("[SR-084] only our own scheme is a page the window may show", () => {
  assert.equal(isAppUrl(APP_URL), true);
  assert.equal(isAppUrl("opendiag://app/assets/x.js"), true);
  for (const u of ["https://example.com", "http://127.0.0.1:5173", "file:///etc/passwd", "opendiag://evil/index.html", "opendiag://app@evil/", "opendiag://user:pw@app/", "javascript:alert(1)", "about:blank", "", "not a url", "chrome://gpu"]) {
    assert.equal(isAppUrl(u), false, u);
  }
});

test("requests: only the app itself and data images go through", () => {
  assert.equal(isAllowedRequest("opendiag://app/assets/a.js"), true);
  assert.equal(isAllowedRequest("data:image/png;base64,AAAA"), true);
  for (const u of ["https://api.example.com/x", "http://localhost/x", "ws://127.0.0.1/x", "file:///x", "blob:opendiag://app/1", "ftp://x"]) assert.equal(isAllowedRequest(u), false, u);
});

test("app files cannot be read from outside the app folder", () => {
  const root = "/srv/app";
  assert.equal(resolveAppFile(root, "opendiag://app/"), "/srv/app/index.html");
  assert.equal(resolveAppFile(root, "opendiag://app/assets/a.js"), "/srv/app/assets/a.js");
  for (const u of ["opendiag://app/../secret", "opendiag://app/%2e%2e/secret", "opendiag://app/assets/../../secret", "opendiag://app/..%2fsecret", "opendiag://app/%2e%2e%2f%2e%2e/etc/passwd", "opendiag://app/a%5c..%5csecret", "opendiag://app/a%00b", "https://example.com/index.html", "opendiag://app//etc/passwd"]) {
    const r = resolveAppFile(root, u);
    assert.ok(r === undefined || r.startsWith(root + "/"), `${u} -> ${r}`);
    assert.notEqual(r, "/etc/passwd");
  }
  // The URL parser folds ../ away before we see it, so this stays inside the root.
  assert.equal(resolveAppFile(root, "opendiag://app/../secret"), "/srv/app/secret");
  assert.equal(resolveAppFile(root, "opendiag://app/a%00b"), undefined);
});

test("[SR-084] source: main process blocks navigation, new windows, webviews and permissions, and loads no remote URL", () => {
  const main = readFileSync(join(src, "main.ts"), "utf8");
  assert.match(main, /will-navigate/);
  assert.match(main, /will-redirect/);
  assert.match(main, /will-attach-webview/);
  assert.match(main, /setWindowOpenHandler\(\(\) => \(\{ action: "deny" \}\)\)/);
  assert.match(main, /setPermissionRequestHandler\(\(_wc, _perm, cb\) => cb\(false\)\)/);
  assert.match(main, /onBeforeRequest/);
  assert.match(main, /Content-Security-Policy/);
  assert.match(main, /\.\.\.WEB_PREFERENCES/);
  assert.doesNotMatch(main, /https?:\/\//);
  assert.doesNotMatch(main, /loadFile|nodeIntegration:\s*true|contextIsolation:\s*false|webSecurity:\s*false|openExternal|remote\b/);
});
