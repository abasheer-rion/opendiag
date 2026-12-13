import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reportDetails } from "../src/components/build.ts";
import { CHANGES } from "../src/legal/changelog.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("about: the version is real and version.json is never cached", () => {
  assert.match((JSON.parse(read("package.json")) as { version: string }).version, /^\d+\.\d+\.\d+$/);
  assert.match(read("public/_headers"), /\/version\.json\n\s+! Cache-Control\n\s+Cache-Control: no-store/);
  assert.match(read("vite.config.ts"), /fileName: "version\.json"/);
});

test("about: report details carry version, build and browser only", () => {
  assert.equal(reportDetails("B", { version: "1.2.3", build: "abc" }), "OpenDiag\nVersion: 1.2.3\nBuild: abc\nBrowser: B");
});

test("about: support and patch notes are built, listed and linked", () => {
  for (const p of ["changelog", "support"]) {
    assert.ok(read("vite.config.ts").includes(`./${p}/index.html`), p);
    assert.match(read(`${p}/index.html`), new RegExp(`data-page="${p}"`));
    assert.ok(read("public/sitemap.xml").includes(`/${p}/</loc>`), p);
    for (const f of ["src/components/SiteBottom.tsx", "src/coder/settings/About.tsx"]) assert.ok(read(f).includes(`"/${p}/"`), `${f} ${p}`);
  }
});

test("about: CHANGELOG.md says what the patch notes page says", () => {
  const md = read("../../CHANGELOG.md");
  for (const r of CHANGES) {
    assert.ok(md.includes(`## ${r.date}`), r.date);
    for (const n of r.notes) assert.ok(md.includes(`- ${n}\n`), n);
  }
  assert.equal([...md.matchAll(/^- /gm)].length, CHANGES.flatMap((r) => r.notes).length);
});
