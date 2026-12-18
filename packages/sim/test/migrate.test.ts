import { test } from "node:test";
import assert from "node:assert/strict";
import { migrationRehearsal } from "../src/migrate.ts";

test("migrations apply to a scratch database and agree with the fake backend (skipped without PostgreSQL)", async (t) => {
  const r = await migrationRehearsal(60);
  if (r.status === "skipped") return t.skip(r.reason);
  assert.equal(r.status, "ok", r.reason);
  assert.ok(r.rlsChecks.length >= 7 && r.rlsChecks.every((c) => c.ok));
  assert.equal(r.differential?.different.length, 0);
  assert.ok((r.differential?.rejected ?? 0) > 0);
});
