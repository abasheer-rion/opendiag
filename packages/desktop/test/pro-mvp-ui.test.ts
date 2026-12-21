import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ANNOUNCE_AT_S, announceNext, newAnnouncer } from "../pro-ui/src/countdown-announce.ts";

const src = (f: string) => readFileSync(join(import.meta.dirname, "..", "pro-ui", "src", f), "utf8");

/** Runs the whole time limit, one look per second as the strip's clock does, and collects what would be said. */
function runDown(fromS: number): string[] {
  const a = newAnnouncer();
  const said: string[] = [];
  for (let s = fromS; s >= 0; s--) {
    // The strip looks four times a second. Repeat looks must add nothing.
    for (let k = 0; k < 4; k++) {
      const m = announceNext(a, true, s * 1000 - k * 250 + 250);
      if (m) said.push(m);
    }
  }
  return said;
}

test("countdown: a full two minutes is spoken four times, never every second", () => {
  const said = runDown(120);
  assert.equal(said.length, 1 + ANNOUNCE_AT_S.length, said.join(" | "));
  assert.equal(said[0], "Armed for writing. 2 minutes left.");
  assert.deepEqual(said.slice(1), ["1 minute left to write.", "30 seconds left to write.", "10 seconds left to write."]);
});

test("countdown: it says nothing between the thresholds, however many looks there are", () => {
  const a = newAnnouncer();
  assert.ok(announceNext(a, true, 120_000));
  for (let ms = 119_750; ms > 60_250; ms -= 250) assert.equal(announceNext(a, true, ms), undefined, `${ms}`);
  assert.equal(announceNext(a, true, 60_000), "1 minute left to write.");
  assert.equal(announceNext(a, true, 59_000), undefined);
});

test("countdown: arming with little time left never reads out the thresholds already passed", () => {
  const a = newAnnouncer();
  assert.equal(announceNext(a, true, 25_000), "Armed for writing. 25 seconds left.");
  assert.equal(announceNext(a, true, 24_000), undefined);
  assert.equal(announceNext(a, true, 10_000), "10 seconds left to write.");
  assert.equal(announceNext(a, true, 9_000), undefined);
});

test("countdown: a poll that skips several seconds speaks only the lowest threshold it passed", () => {
  const a = newAnnouncer();
  announceNext(a, true, 120_000);
  assert.equal(announceNext(a, true, 8_000), "10 seconds left to write.");
  assert.equal(announceNext(a, true, 7_000), undefined, "the others were counted as spoken, not queued");
});

test("countdown: when writing goes off it says so once, and a new arming starts again from the top", () => {
  const a = newAnnouncer();
  announceNext(a, true, 120_000);
  assert.equal(announceNext(a, false, 0), "Writing is off.");
  assert.equal(announceNext(a, false, 0), undefined);
  assert.equal(announceNext(a, false, 0), undefined);
  assert.equal(announceNext(a, true, 120_000), "Armed for writing. 2 minutes left.");
  assert.equal(announceNext(newAnnouncer(), false, 0), undefined, "nothing is said when nothing was armed");
});

test("countdown: the strip's moving time is not in a live region, and one quiet region carries what is spoken", () => {
  const bits = src("bits.tsx");
  const strip = bits.slice(bits.indexOf("export function SafeModeStrip"));
  assert.doesNotMatch(strip.slice(strip.indexOf("return (")), /<div className=\{`pro-safe[^>]*aria-live/, "the container is not live");
  assert.match(strip, /<span className="pro-safe-label">\{v\.label\}<\/span>/, "the label carries no live role");
  assert.match(strip, /<span className="sr-only" role="status" aria-live="polite">\{said\}<\/span>/);
  assert.match(strip, /announceNext\(/);
});
