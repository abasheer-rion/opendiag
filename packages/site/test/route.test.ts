import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FEATURES, GROUPS } from "../src/coder/coding/catalogue.ts";
import { ACCOUNT_TABS, pageTitle, parseRoute, SETTINGS_SECTIONS } from "../src/coder/shell/route.ts";

test("links: every page, section, tab and feature has an address that reads back", () => {
  for (const g of GROUPS) assert.deepEqual(parseRoute(`#${g.id}`), { page: g.id });
  for (const f of FEATURES) assert.deepEqual(parseRoute(`#${f.group}/${f.id}`), { page: f.group, part: f.id });
  for (const [id] of SETTINGS_SECTIONS) assert.deepEqual(parseRoute(`#settings/${id}`), { page: "settings", part: id });
  for (const [id] of ACCOUNT_TABS) assert.deepEqual(parseRoute(`#account/${id}`), { page: "account", part: id });
  assert.deepEqual(parseRoute("#scan/3f2a-9"), { page: "scan", part: "3f2a-9" });
  for (const p of ["add-car", "connect", "demo"]) assert.deepEqual(parseRoute(`#${p}`), { page: p });
});

test("links: old addresses still work, and unknown ones say so", () => {
  assert.deepEqual(parseRoute(""), { page: "overview" });
  assert.deepEqual(parseRoute("", "logs"), { page: "logs" });
  assert.deepEqual(parseRoute("#error=access_denied&error_code=otp_expired"), { page: "overview" });
  for (const h of ["#nope", "#settings/nope", "#account/nope", "#lighting/nope", "#comfort/drl", "#overview/x", "#connect/x", "#scan/a/b", "#toString"]) assert.equal(parseRoute(h).page, "missing", h);
});

test("links: the title names the page", () => {
  assert.equal(pageTitle(parseRoute("#scan")), "Scan - OpenDiag");
  assert.equal(pageTitle(parseRoute("#account/security")), "Security - Account - OpenDiag");
  assert.equal(pageTitle(parseRoute("#settings/units")), "Units - Settings - OpenDiag");
  assert.equal(pageTitle(parseRoute("#lighting/drl")), "Daytime running lights - Lighting - OpenDiag");
  assert.equal(pageTitle(parseRoute("#nope")), "Page not found - OpenDiag");
});

test("links: each settings section has the element its address points to", () => {
  const src = readFileSync(new URL("../src/coder/settings/Settings.tsx", import.meta.url), "utf8");
  for (const [id] of SETTINGS_SECTIONS) assert.ok(src.includes(`id="set-${id}"`), id);
});
