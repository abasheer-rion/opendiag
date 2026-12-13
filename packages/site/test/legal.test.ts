import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const PAGES = ["privacy/index.html", "terms/index.html", "accessibility/index.html", "404.html"];
const sources = () => readdirSync(new URL("../src/legal", import.meta.url)).map((f) => read(`src/legal/${f}`)).join("\n");

test("legal: each page is built, and has no inline style or script", () => {
  const config = read("vite.config.ts");
  for (const p of PAGES) {
    assert.ok(config.includes(`./${p}`), p);
    const html = read(p);
    assert.match(html, /<html lang="en"/, p);
    assert.doesNotMatch(html, /\sstyle=|<style|<script(?![^>]*\ssrc=)/i, p);
  }
});

test("legal: the sitemap lists the three pages and not the 404", () => {
  const map = read("public/sitemap.xml");
  for (const p of ["privacy", "terms", "accessibility"]) assert.ok(map.includes(`/${p}/</loc>`), p);
  assert.doesNotMatch(map, /404/);
});

test("legal: linked from the footer and the sign-in screens, and agreed to at sign-up", () => {
  for (const f of ["src/components/SiteBottom.tsx", "src/coder/account/ui.tsx"]) {
    for (const p of ["/privacy/", "/terms/", "/accessibility/"]) assert.ok(read(f).includes(`"${p}"`), `${f} ${p}`);
  }
  assert.match(read("src/coder/account/AuthFlow.tsx"), /if \(!agreed\)[^\n]*\n[^\n]*signUp/);
});

test("legal: no personal email address, and every host the page may call is named", () => {
  const text = sources();
  assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.\w+/);
  for (const name of ["Supabase", "Resend", "Cloudflare", "NHTSA"]) assert.ok(text.includes(name), name);
});
