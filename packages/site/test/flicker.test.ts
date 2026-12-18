// Guards against flashes and jitter coming back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pageOf, settle } from "../src/lib/settle.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("flicker: every page draws itself before the first frame", () => {
  for (const f of ["main", "coder-main", "legal-main", "credits-main", "blog-main", "ui-main"]) assert.match(read(`../src/${f}.tsx`), /flushSync\(\(\) => app\.render\(/, f);
  assert.match(read("../vite.config.ts"), /blocking="render"/);
});

test("flicker: the app's background does not change shade when the app mounts", () => {
  assert.match(read("../src/coder/shell/coder.css"), /^html, body \{ background: var\(--canvas\); \}$/m);
});

test("flicker: a page change finishes entrance animations and nothing else", () => {
  const done: string[] = [];
  settle(["coder-in", "acc-rise", "car-spot", "ui-spin", undefined].map((name) => ({ animationName: name, finish: () => void done.push(String(name)) })));
  assert.deepEqual(done, ["coder-in", "acc-rise"]);
  assert.equal(pageOf("https://x.test/coder/#scan/abc"), "scan");
  assert.equal(pageOf("https://x.test/coder/#scan"), "scan");
  assert.equal(pageOf("https://x.test/coder/"), "");
});

test("flicker: the car light is a plain overlay and stops off screen", () => {
  const css = read("../src/site.css");
  assert.doesNotMatch(css, /mix-blend-mode/);
  assert.match(css, /\.car-light\[data-off\]::before, \.car-light\[data-off\]::after \{ animation-play-state: paused; \}/);
  assert.match(read("../src/components/CarImage.tsx"), /toggleAttribute\("data-off"/);
});

test("flicker: recalls are the last thing on Overview, so their late arrival moves nothing", () => {
  for (const [f, before] of [["../src/coder/garage/Overview.tsx", "Remove this car"], ["../src/coder/demo/DemoOverview.tsx", "<QuickActions"]] as const) {
    const s = read(f);
    assert.ok(s.indexOf("<Recalls ") > s.indexOf(before), f);
  }
});

test("flicker: the Library draws no entrance animation, and holds its place while the issue rows load", () => {
  const css = read("../src/coder/library/library.css");
  assert.doesNotMatch(css, /animation/);
  assert.match(css, /\.lib-wait \{ min-height: 60vh; \}/);
  assert.match(read("../src/coder/library/Library.tsx"), /className="lib-wait" aria-busy="true"/);
});
