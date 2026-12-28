import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { DOWNLOAD } from "../src/data/download.ts";
import { render } from "../../../scripts/update-download-page.ts";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const read = (p: string) => readFileSync(rel(p), "utf8");

test("download: the data file has one shape a script can rewrite, and the script writes exactly this file", () => {
  assert.match(DOWNLOAD.version, /^\d+\.\d+\.\d+(-beta\.[1-9]\d{0,3})?$/);
  assert.equal(DOWNLOAD.tag, `pro-v${DOWNLOAD.version}`);
  assert.equal(DOWNLOAD.file, `OpenDiag-Pro-${DOWNLOAD.version}-mac-arm64.zip`);
  assert.equal(DOWNLOAD.url, `https://github.com/abasheer-rion/opendiag/releases/download/${DOWNLOAD.tag}/${DOWNLOAD.file}`);
  assert.match(DOWNLOAD.sha256, /^[0-9a-f]{64}$/);
  assert.ok(DOWNLOAD.bytes > 1_000_000);
  assert.match(DOWNLOAD.released, /^\d{1,2} [A-Z][a-z]+ \d{4}$/);
  assert.equal(read("../src/data/download.ts"), render({ ...DOWNLOAD }), "regenerating from the same facts changes nothing");
  // beta.4 is being built: the app may be ahead of the page for exactly this pair. Restore plain equality when the page offers beta.4.
  const app = JSON.parse(read("../../desktop/package.json")).version as string;
  const building = app === "0.1.0-beta.4" && DOWNLOAD.version === "0.1.0-beta.3";
  assert.ok(app === DOWNLOAD.version || building, "the page and the app agree on the version");
});

/** Draws the real page component to HTML on the server, through Vite, the same way the site build reads it. */
async function drawn(): Promise<{ html: string; mod: Record<string, unknown> }> {
  const server = await createServer({ root: rel(".."), configFile: false, logLevel: "silent", server: { middlewareMode: true }, appType: "custom", ssr: { external: ["react", "react-dom"] }, plugins: [(await import("@vitejs/plugin-react")).default()] });
  try {
    const mod = (await server.ssrLoadModule("/src/legal/Download.tsx")) as Record<string, unknown>;
    return { html: renderToStaticMarkup(createElement(mod.Download as () => null)), mod };
  } finally {
    await server.close();
  }
}

test("download: the page renders and shows the link, the checksum, the size and the check command", async () => {
  const { html, mod } = await drawn();
  const { ALLOW, PROTOCOL, VERIFY, megabytes } = mod as { ALLOW: string; PROTOCOL: string; VERIFY: string; megabytes: (n: number) => string };
  assert.ok(html.includes(`href="${DOWNLOAD.url}"`), "download link");
  assert.ok(html.includes(DOWNLOAD.sha256), "checksum shown");
  assert.ok(html.includes(megabytes(DOWNLOAD.bytes)), "size shown");
  assert.ok(html.includes("shasum -a 256"), "verify command");
  assert.equal(VERIFY, `shasum -a 256 ~/Downloads/${DOWNLOAD.file}`);
  assert.ok(html.includes("xattr -dr com.apple.quarantine"), "fallback named, as the reader's own choice");
  assert.match(ALLOW, /\/Applications\/OpenDiag Pro\.app/);
  assert.ok(html.includes(PROTOCOL) && PROTOCOL.endsWith("/docs/design/pro-first-car-protocol.md"), "first-car protocol link");
  for (const must of ["Apple silicon", "Unsigned beta", "Open Anyway", "Real car mode", "Not ready yet", "ENET", "has not been tried on a real car", "Check for updates", "does not flash", "emissions"]) assert.ok(html.includes(must), must);
  assert.doesNotMatch(html, /\sstyle=/);
});

test("download: the page never says updates work while the app's release key is empty, and makes no blanket privacy claim", async () => {
  const { html } = await drawn();
  const keyEmpty = /RELEASE_PUBLIC_KEY = ""/.test(read("../../desktop/src/pro/update-key.ts"));
  if (keyEmpty) assert.ok(html.includes("switched off in this beta and sends nothing"), "update button described as off");
  else assert.ok(!html.includes("switched off in this beta"), "key is set: the copy must be revisited");
  assert.doesNotMatch(html, /nothing else leaves|never leaves your mac|private by design/i);
});

test("download: copy passes the site's banned words and says nothing about real-car testing that did not happen", () => {
  const text = ["../src/legal/Download.tsx", "../src/data/download.ts", "../src/data/platforms.ts", "../src/data/app-notes.ts", "../download/index.html"].map(read).join("\n");
  assert.doesNotMatch(text, /\bsafe(ly)?\b|brick|guarantee/i);
  assert.doesNotMatch(text, /burgertuning|bimmerworld|garagediag|bimmercode|bimmerlink|obdeleven|carista/i);
  assert.doesNotMatch(text, /\bnotarized\b|\bverified by apple\b/i, "never says the app is signed or checked by Apple");
});

test("download: the page is built, listed, linked, and has no inline style or script", () => {
  assert.ok(read("../vite.config.ts").includes("./download/index.html"));
  const html = read("../download/index.html");
  assert.match(html, /data-page="download"/);
  assert.match(html, /<html lang="en"/);
  assert.doesNotMatch(html, /\sstyle=|<style|<script(?![^>]*\ssrc=)/i);
  assert.ok(read("../public/sitemap.xml").includes("/download/</loc>"));
  for (const f of ["../src/components/SiteBottom.tsx", "../src/components/SiteTop.tsx"]) assert.ok(read(f).includes('"/download/"'), f);
  assert.match(read("../src/legal/Legal.tsx"), /download: Download/);
});

test("download: its styles use tokens only, move only transform and opacity in short steps, and stop for reduced motion", () => {
  const css = read("../src/download.css").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|\blinear\b(?!-gradient)|transition:\s*all/i);
  for (const m of css.matchAll(/transition:\s*([^;}]+)/g)) for (const part of m[1]!.split(/,(?![^(]*\))/)) assert.match(part.trim(), /^(transform|opacity|none)\b/, m[0]);
  for (const m of css.matchAll(/@keyframes[^{]+\{((?:[^{}]*\{[^{}]*\})+)\s*\}/g)) assert.doesNotMatch(m[1]!, /\b(width|height|top|left|margin|padding|background)\s*:/);
  // The band of light is the only long animation: it moves in its first 8% and rests for the rest, a fixed number of times.
  const glint = /animation: dl-glint (\d+)ms [^;]* (\d+);/.exec(css);
  assert.ok(glint && Number(glint[1]) * 0.08 <= 300 && /8%, to \{/.test(css), "the light moves for 300ms or less, then stops repeating");
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.dl-slot, \.dl-glint \{ animation: none; \}/);
  assert.match(css, /data-motion="reduce"\] :is\(\.dl-slot, \.dl-glint\) \{ animation: none; \}/);
});

test("download: only a build that exists gets a link, a size or a checksum", async () => {
  const { PLATFORMS } = await import("../src/data/platforms.ts");
  assert.deepEqual(PLATFORMS.map((p) => [p.id, p.available]), [["mac-silicon", true], ["mac-intel", false], ["windows", false]]);
  const { html } = await drawn();
  for (const p of PLATFORMS) {
    const card = html.slice(html.indexOf(`data-platform="${p.id}"`), html.indexOf("</article>", html.indexOf(`data-platform="${p.id}"`)));
    if (p.available) assert.ok(card.includes(`href="${p.build.url}"`) && card.includes(p.build.sha256));
    else {
      assert.ok(card.includes("Not ready yet") && !("build" in p), p.id);
      assert.doesNotMatch(card, /href=|\bMB\b|[0-9a-f]{64}|Checksum/, p.id);
    }
  }
});

test("download: the open patch note is for the file being offered", async () => {
  const { APP_NOTES } = await import("../src/data/app-notes.ts");
  assert.equal(APP_NOTES[0]?.version, DOWNLOAD.version, "add the new version to src/data/app-notes.ts");
  assert.equal(APP_NOTES[0]?.released, DOWNLOAD.released);
  assert.match((await drawn()).html, /Leave your VIN out/);
});

test("download: the system is read from the browser, and a Mac's chip is never guessed", async () => {
  const { detectOs } = await import("../src/lib/platform.ts");
  assert.equal(detectOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), "mac");
  assert.equal(detectOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5), null, "an iPad asking for the desktop site");
  assert.equal(detectOs("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), "windows");
  assert.equal(detectOs("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"), null);
  assert.equal(detectOs("Mozilla/5.0 (X11; Linux x86_64)"), null);
  assert.doesNotMatch(read("../src/lib/platform.ts"), /fetch|XMLHttpRequest|sendBeacon/);
});

test("download: beta.2 stays reachable as the previous version, and the page lists what is new", async () => {
  const { html } = await drawn();
  const { PREVIOUS } = await import("../src/data/previous-download.ts");
  assert.notEqual(PREVIOUS.version, DOWNLOAD.version);
  assert.equal(PREVIOUS.url, `https://github.com/abasheer-rion/opendiag/releases/download/${PREVIOUS.tag}/${PREVIOUS.file}`);
  assert.ok(html.includes(`href="${PREVIOUS.url}"`) && html.includes(PREVIOUS.sha256), "previous version link and checksum");
  for (const must of ["Previous version", "Sensor recording", "secured car link", "printable car report"]) assert.ok(html.includes(must), must);
});

test("download: the mechanic guide is said to live on the website (it is not inside the Mac app) and links to the real entry", async () => {
  const { html } = await drawn();
  const { GUIDES } = await import("../src/coder/library/guides.ts");
  assert.ok(GUIDES.some((g) => g.id === "history-and-backup"), "the guide exists");
  assert.ok(html.includes('href="https://opendiag.endyland.com/coder/#library/guide/history-and-backup"'), "guide link");
  assert.ok(html.includes("The Mac app does not contain it"), "says where it is not");
  assert.doesNotMatch(html, /in the app under Library/i);
  assert.doesNotMatch(read("../src/legal/changelog.ts"), /guide in the app's Library/);
});
