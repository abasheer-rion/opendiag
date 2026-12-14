import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { loadPosts } from "../blog.plugin.ts";
import { HOST, feed, pageHtml, pages, readPost, renderMarkdown, route } from "../src/lib/newsroom.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const posts = loadPosts();

test("blog: published posts load, newest first, signed by a real person", () => {
  assert.ok(posts.length >= 4);
  assert.deepEqual(posts.map((p) => p.date), [...posts.map((p) => p.date)].sort().reverse());
  for (const p of posts) assert.deepEqual(p.authors, ["ayan"], p.slug);
});

test("blog: addresses that already exist still have a post", () => {
  for (const slug of ["what-works-today", "why-open-source"]) assert.ok(posts.some((p) => p.slug === slug), slug);
});

test("blog: the sitemap lists every address", () => {
  const map = read("public/sitemap.xml");
  for (const p of pages(posts)) assert.ok(map.includes(`<loc>${HOST}${p.path}</loc>`), p.path);
});

test("blog: every address has a route", () => {
  for (const p of pages(posts)) assert.notEqual(route(p.path).kind, "missing", p.path);
  assert.equal(route("/blog/category/nothing/").kind, "missing");
});

test("blog: posts keep the site's words", () => {
  for (const f of readdirSync(new URL("../content/blog/posts/", import.meta.url))) {
    assert.doesNotMatch(read(`content/blog/posts/${f}`).replaceAll("SAFETY.md", ""), /\bsafe(ly)?\b|brick|guarantee|bimmercode|bimmerlink|obdeleven|carista/i, f);
  }
});

test("blog: labels, sources and file names are checked", () => {
  const post = (extra: string, body = "Text.") => `+++\ntitle = "T"\ndek = "D"\nslug = "t"\ndate = 2026-01-02\nstatus = "published"\nauthors = ["ayan"]\n${extra}\n+++\n${body}\n`;
  const ok = 'type = "Explainer"\nstance = "Analysis"';
  assert.equal(readPost("2026-01-02-t.md", post(ok)).slug, "t");
  assert.throws(() => readPost("t.md", post(ok)), /file name/);
  assert.throws(() => readPost("2026-01-02-t.md", post('type = "Explainer"\nstance = "Opinion"')), /label/);
  assert.throws(() => readPost("2026-01-02-t.md", post('type = "Analysis"\nstance = "Analysis"')), /sources/);
  assert.throws(() => readPost("2026-01-02-t.md", post(ok, "Claim[^x].")), /no source/);
});

test("blog: Markdown never passes HTML or odd links through", () => {
  const html = renderMarkdown('<img src=x onerror=1> [a](javascript:alert) [b](//evil.example) [c](/blog/)');
  assert.doesNotMatch(html, /<img|javascript:|evil\.example/);
  assert.match(html, /<a href="\/blog\/">c<\/a>/);
});

test("blog: built pages get their own address, and the feeds list every post", () => {
  const page = pages(posts).find((p) => p.post)!;
  const html = pageHtml(read("blog/index.html"), page);
  assert.ok(html.includes(`<link rel="canonical" href="${HOST}${page.path}">`));
  assert.ok(html.includes('content="article"'));
  for (const kind of ["rss", "atom"] as const) for (const p of posts) assert.ok(feed(kind, posts).includes(`${HOST}/blog/${p.slug}/`), `${kind} ${p.slug}`);
});
