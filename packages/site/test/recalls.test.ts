import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fetchRecalls, mergeRecalls, NHTSA_ORIGIN, parseRecalls, recallModels, recallUrl } from "../src/coder/garage/recalls.ts";

const row = (id: string, date: string) => ({ NHTSACampaignNumber: id, ReportReceivedDate: date, Component: "AIR BAGS:FRONTAL", Summary: "s", parkIt: false });

test("recalls: the badge and the series are both asked, once each", () => {
  assert.deepEqual(recallModels("320i", ["3 Series"]), ["320I", "3 SERIES"]);
  assert.deepEqual(recallModels("x5", ["X5"]), ["X5"]);
});

test("recalls: replies are checked, dated and merged newest first", () => {
  assert.equal(parseRecalls(null), undefined);
  assert.equal(parseRecalls({ Message: "no" }), undefined);
  const a = parseRecalls({ results: [row("A", "17/08/2015"), {}] })!;
  const b = parseRecalls({ results: [row("B", "29/04/2020"), row("A", "17/08/2015")] })!;
  assert.deepEqual(mergeRecalls([a, b]).map((r) => [r.id, r.date, r.part]), [["B", "2020-04-29", "air bags"], ["A", "2015-08-17", "air bags"]]);
});

test("recalls: an empty list is an answer even when the status is 400", async () => {
  const get = (async () => new Response('{"Count":0,"results":[]}', { status: 400 })) as typeof fetch;
  assert.deepEqual(await fetchRecalls(["320I"], 2017, get), []);
  await assert.rejects(fetchRecalls(["320I"], 2017, (async () => new Response("{}")) as typeof fetch));
});

test("recalls: only model and year are sent, to an address the page policy allows", () => {
  assert.equal(recallUrl("3 SERIES", 2017), `${NHTSA_ORIGIN}/recalls/recallsByVehicle?make=BMW&model=3%20SERIES&modelYear=2017`);
  assert.match(readFileSync(new URL("../public/_headers", import.meta.url), "utf8"), /connect-src 'self' https:\/\/api\.nhtsa\.gov https:\/\/rnrcofhoofhwiiqjqver\.supabase\.co;/);
});
