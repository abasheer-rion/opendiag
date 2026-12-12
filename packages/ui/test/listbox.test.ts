import { test } from "node:test";
import assert from "node:assert/strict";
import { listPlace, moveIndex, typeahead } from "../src/listbox.ts";
import { cardMaxHeight } from "../src/placement.ts";

test("dropdown keys: arrows stop at the ends, Home, End and pages jump", () => {
  assert.equal(moveIndex("ArrowDown", 0, 3), 1);
  assert.equal(moveIndex("ArrowDown", 2, 3), 2);
  assert.equal(moveIndex("ArrowUp", 0, 3), 0);
  assert.equal(moveIndex("Home", 2, 3), 0);
  assert.equal(moveIndex("End", 0, 21), 20);
  assert.equal(moveIndex("PageDown", 5, 21), 15);
  assert.equal(moveIndex("PageUp", 5, 21), 0);
  assert.equal(moveIndex("a", 0, 3), -1);
  assert.equal(moveIndex("End", 0, 0), -1);
});

test("dropdown typeahead: prefixes, repeated letters step, wraps, misses", () => {
  const list = ["Off", "Bigger", "Flash", "0%", "5%", "50%", "55%"];
  assert.equal(typeahead(list, "fl", 0), 2);
  assert.equal(typeahead(list, "55", 4), 6); // "5" repeated cycles
  assert.equal(typeahead(list, "5", 4), 5);
  assert.equal(typeahead(list, "50", 4), 5);
  assert.equal(typeahead(list, "o", 2), 0); // wraps
  assert.equal(typeahead(list, "zz", 0), -1);
  assert.equal(typeahead(list, "", 0), -1);
});

test("dropdown placement: below, flips up near the bottom, shrinks, stays on screen", () => {
  const vp = { width: 400, height: 600 };
  const at = (top: number, left = 20) => ({ left, top, width: 80, height: 30 });
  const down = listPlace(at(100), { width: 100, height: 700 }, vp);
  assert.deepEqual([down.up, down.top, down.height, down.origin], [false, 134, 320, "left top"]);
  const up = listPlace(at(550), { width: 100, height: 120 }, vp);
  assert.deepEqual([up.up, up.top, up.height, up.origin], [true, 426, 120, "left bottom"]);
  const short = listPlace(at(100), { width: 100, height: 700 }, { width: 400, height: 300 });
  assert.equal(short.height, 158);
  const edge = listPlace(at(100, 310), { width: 120, height: 90 }, vp);
  assert.equal(edge.left, 270);
  assert.equal(edge.origin, "right top");
  assert.ok(listPlace(at(100, 0), { width: 500, height: 90 }, vp).left >= 8);
});

test("card height: capped to the larger side of the word, so it never covers it", () => {
  // The wrapped name from a 375x812 phone: 381 to 449.
  assert.equal(cardMaxHeight({ top: 381, height: 68 }, 812), 367);
  assert.equal(cardMaxHeight({ top: 700, height: 20 }, 812), 686);
  assert.equal(cardMaxHeight({ top: 0, height: 900 }, 812), 0);
});
