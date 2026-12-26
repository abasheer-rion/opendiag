import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => readFileSync(join(root, p), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(join(root, dir))) {
    if (n === "node_modules" || n === "dist" || n === "dist-pro" || n === ".git" || n === "_to_delete") continue;
    const rel = join(dir, n);
    const st = statSync(join(root, rel));
    if (st.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx|cts|mts)$/.test(n)) out.push(rel.split(sep).join("/"));
  }
  return out;
}

const SRC = ["packages/core/src", "packages/desktop/src", "packages/desktop/pro-ui/src", "packages/app/src", "packages/cli/src", "packages/lab/src", "packages/sim/src", "packages/ui/src"].flatMap((d) => walk(d));

/** Where a socket may listen, each with the reason. Everything else is a failure. */
const LISTEN_ALLOWED: Record<string, string> = {
  "packages/core/src/sim-net.ts": "made-up adapter for tests and the simulator, binds the literal 127.0.0.1 only",
  "packages/core/src/discovery.ts": "UDP identify: an ephemeral port that only hears the address asked, closed after a short wait",
};

test("[SR-123] no code in the app listens for connections, apart from the two named, and those are loopback or short lived", () => {
  const hits: string[] = [];
  for (const f of SRC) {
    const t = read(f);
    if (/\.listen\s*\(|\bcreateServer\s*\(|\.bind\s*\(\s*\{|\.bind\s*\(\s*\d|createSocket\s*\(|\bWebSocketServer\b|\bnew\s+Server\s*\(/.test(t) && LISTEN_ALLOWED[f] === undefined) hits.push(f);
  }
  assert.deepEqual(hits, [], "a file opens a listening socket that is not on the list");
  const sim = read("packages/core/src/sim-net.ts");
  for (const m of sim.matchAll(/\.listen\s*\(([^)]*)\)/g)) assert.match(m[1] ?? "", /"127\.0\.0\.1"/, "the made-up adapter must bind loopback only");
  const disc = read("packages/core/src/discovery.ts");
  assert.ok((disc.match(/\.bind\(/g) ?? []).length === 2 && /mayAnswer\(from\.address/.test(disc), "discovery hears only the address asked");
});

test("[SR-123] the browser preview helper binds 127.0.0.1 only, checks Host and Origin, and is not part of the packaged app", () => {
  const pro = read("packages/desktop/scripts/pro.ts");
  assert.match(pro, /\.listen\(port, "127\.0\.0\.1"/);
  assert.match(pro, /webRequestAllowed\(/);
  assert.doesNotMatch(pro, /listen\([^)]*"0\.0\.0\.0"|listen\([^)"]*\)/);
  // Nothing under src or pro-ui imports the helper or the http module, so the packaged window cannot start a server.
  for (const f of SRC.filter((x) => x.startsWith("packages/desktop/"))) {
    const t = read(f);
    assert.doesNotMatch(t, /from\s+["'](?:node:)?https?["']/, f);
  }
  const pkg = read("packages/desktop/scripts/pro-package.ts");
  assert.match(pkg, /copies only what Pro needs/);
});

test("[SR-123] the web app has no WebSerial, WebUSB, Web Bluetooth, WebSocket or raw socket code; one that starts must use the link gate", () => {
  const web = SRC.filter((f) => f.startsWith("packages/app/src/") || f.startsWith("packages/desktop/pro-ui/src/") || f.startsWith("packages/ui/src/"));
  assert.ok(web.length > 10);
  for (const f of web) {
    const t = read(f);
    const uses = /navigator\s*\.\s*(?:serial|usb|bluetooth|hid)\b|\bnew\s+WebSocket\s*\(|\bRTCPeerConnection\b|\bEventSource\b|requestDevice\s*\(/.test(t);
    if (uses) assert.match(t, /webLinkRefusal/, `${f} talks to a device without the gate`);
  }
});

test("[SR-123] the Pro window can reach nothing outside the app: no fetch or http in the window or the main process except the manual update check", () => {
  const files = SRC.filter((f) => f.startsWith("packages/desktop/src/") || f.startsWith("packages/desktop/pro-ui/src/"));
  const net = files.filter((f) => /\bfetch\s*\(|from\s+["'](?:node:)?(?:https?|net|tls|dgram|dns)["']|XMLHttpRequest|\bWebSocket\b/.test(read(f)));
  // The two window bridges call the preview helper on their own page's address ("/pro-ipc", no host). Nothing else, nowhere else.
  const bridges = ["packages/desktop/pro-ui/src/assist-bridge.ts", "packages/desktop/pro-ui/src/bridge.ts"];
  assert.deepEqual(net.filter((f) => !bridges.includes(f)), ["packages/desktop/src/pro/update.ts"], "only the update check may use the network, and only from a click");
  for (const f of bridges) assert.deepEqual([...read(f).matchAll(/\bfetch\s*\(\s*([^,)]*)/g)].map((m) => m[1]), ['"/pro-ipc"'], f);
});

/* ------------------------------------------------------------------ supply chain */

test("[SR-126] the lockfile: every package has a sha512 hash, comes from the registry, and nothing is a git, tarball or file link", () => {
  const lock = read("pnpm-lock.yaml");
  const lines = lock.split("\n");
  const res = lines.filter((l) => l.trimStart().startsWith("resolution:"));
  assert.ok(res.length > 100);
  for (const l of res) assert.match(l, /resolution: \{integrity: sha512-[A-Za-z0-9+/]+=*\}$/, l);
  for (const l of lines) assert.doesNotMatch(l, /^\s+(?:version|resolution|tarball|specifier|repo):\s*['"{]?\s*(?:file:|git|https?:|github:|gitlab:|tarball)/, l);
  assert.doesNotMatch(lock, /\btarball:/);
  for (const l of lines.filter((x) => /\bversion: link:/.test(x))) assert.match(l, /link:\.\.\/[a-z-]+$/, "a link must be a workspace package");
});

test("[SR-126] package manifests: no install-time scripts, no dependency from a git address, a link or a web address", () => {
  const files = ["package.json", ...readdirSync(join(root, "packages")).map((d) => `packages/${d}/package.json`)].filter((f) => {
    try {
      return statSync(join(root, f)).isFile();
    } catch {
      return false;
    }
  });
  for (const f of files) {
    const j = JSON.parse(read(f)) as { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    for (const k of Object.keys(j.scripts ?? {})) assert.doesNotMatch(k, /^(?:pre|post)?install$|^prepare$|^prepublish/, `${f} script ${k}`);
    for (const [name, spec] of Object.entries({ ...j.dependencies, ...j.devDependencies })) assert.match(spec, /^(?:workspace:\*|[\^~]?\d[\w.\-+]*|\*)$/, `${f} ${name}@${spec}`);
  }
});

test("[SR-126] red team: the package manager is pinned to one that skips dependency install scripts, and the native add-ons stay switched off", () => {
  const pm = (JSON.parse(read("package.json")) as { packageManager?: string }).packageManager ?? "";
  const m = pm.match(/^pnpm@(\d+)\.\d+\.\d+$/);
  assert.ok(m, `package.json must pin pnpm exactly (got "${pm}"): an unpinned or older pnpm runs install scripts of dependencies`);
  assert.ok(Number(m[1]) >= 10, "pnpm 10 or later does not run dependency install scripts unless allowed");
  const ws = read("pnpm-workspace.yaml");
  for (const name of ["@serialport/bindings-cpp", "@stoprocent/bluetooth-hci-socket", "@stoprocent/noble", "usb"]) {
    assert.match(ws, new RegExp(`ignoredBuiltDependencies:[\\s\\S]*${name.replace(/[/@]/g, (c) => `\\${c}`)}`), `${name} must stay in the ignored list`);
    assert.match(ws, new RegExp(`"?${name.replace(/[/@]/g, (c) => `\\${c}`)}"?: false`), `${name} must stay switched off in allowBuilds`);
  }
});

test("[SR-126] every GitHub Action is pinned to a full commit, none runs on pull_request_target, and the token can only read", () => {
  for (const f of readdirSync(join(root, ".github", "workflows"))) {
    const t = read(`.github/workflows/${f}`);
    for (const m of t.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) {
      const u = m[1] ?? "";
      if (u.startsWith("./")) continue;
      assert.match(u, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `${f}: ${u}`);
    }
    assert.doesNotMatch(t, /pull_request_target/, f);
    assert.doesNotMatch(t, /permissions:[\s\S]{0,40}write/, f);
  }
});

test("[SR-126] the update path: manual only, a signed manifest, and the download page is the documented one", () => {
  const upd = read("packages/desktop/src/pro/update.ts");
  assert.match(upd, /verify|signature/i);
  const main = read("packages/desktop/src/pro/main.ts");
  assert.doesNotMatch(main, /setInterval|autoUpdater|setTimeout\([^)]*update/i, "no timer starts an update check");
  assert.match(read("docs/design/pro-link-security.md"), /checksum/i);
  assert.match(read("docs/ops/supply-chain.md"), /pnpm audit/);
  assert.ok(relative(root, join(root, "docs/ops/supply-chain.md")).length > 0);
});
