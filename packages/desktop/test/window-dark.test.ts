import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("both desktop apps ask the system for dark window frames, whatever the system theme is", () => {
  for (const p of ["../src/pro/main.ts", "../src/main.ts"]) {
    assert.match(readFileSync(new URL(p, import.meta.url), "utf8"), /^nativeTheme\.themeSource = "dark";/m, p);
  }
});
