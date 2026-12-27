// The Why and Roadmap pages: built, listed, linked, and no claim ahead of what was tested.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { ROADMAP, STAGES } from "../src/data/roadmap.ts";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const read = (p: string) => readFileSync(rel(`../${p}`), "utf8");

async function render(page: string): Promise<string> {
  const server = await createServer({ root: rel(".."), configFile: false, logLevel: "silent", server: { middlewareMode: true }, appType: "custom", ssr: { external: ["react", "react-dom"] }, plugins: [(await import("@vitejs/plugin-react")).default()] });
  try {
    const mod = (await server.ssrLoadModule(`/src/legal/${page}.tsx`)) as Record<string, () => null>;
    return renderToStaticMarkup(createElement(mod[page]!));
  } finally { await server.close(); }
}
const words = (html: string) => html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean);
const BANNED = /\bsafe(ly)?\b|brick|guarantee|bimmercode|bimmerlink|obdeleven|carista|parity|\bautel\b|\bxentry\b|\bista\b/i;

test("why and roadmap: built, listed, and in the top bar and footer", () => {
  for (const p of ["why", "roadmap"]) {
    assert.ok(read("vite.config.ts").includes(`./${p}/index.html`), p);
    const html = read(`${p}/index.html`);
    assert.match(html, new RegExp(`data-page="${p}"`));
    assert.doesNotMatch(html, /\sstyle=|<style|<script(?![^>]*\ssrc=)/i, p);
    assert.ok(read("public/sitemap.xml").includes(`/${p}/</loc>`), p);
    for (const f of ["src/components/SiteTop.tsx", "src/components/SiteBottom.tsx"]) assert.ok(read(f).includes(`"/${p}/"`), `${f} ${p}`);
  }
});

test("roadmap: every stage has items, none has a date, and the real car is not claimed", async () => {
  for (const s of STAGES) assert.ok(ROADMAP.some((i) => i.stage === s.id), s.id);
  const html = await render("Roadmap");
  assert.match(html, /Nothing has been tried on a real car yet/);
  assert.doesNotMatch(html, /\b20\d\d\b|january|february|march|april|june|july|august|september|october|november|december/i);
  assert.doesNotMatch(html, BANNED);
  assert.doesNotMatch(html, /\sstyle=/);
  assert.match(ROADMAP.find((i) => i.area === "MCP")!.say, /aim.*nothing to connect to yet/i);
});

test("why: short, honest about MCP and AI, and no banned words", async () => {
  const html = await render("Why");
  assert.ok(words(html).length <= 180, `${words(html).length} words`);
  for (const must of ["BMW", "platforms", "paywalls", "hard to get", "AI", "MCP", "more expensive", "there is no MCP connection yet", "check with a mechanic"]) assert.ok(html.includes(must), must);
  assert.doesNotMatch(html, BANNED);
});
