import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkWorkflows, yamlProblems } from "../../../scripts/safety/hardening.ts";
import { memCtx } from "../../../scripts/safety/lib.ts";

// A workflow file GitHub cannot read runs no job at all, so CI cannot report it. The gate and this test have to, before the push.

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".github", "workflows");
const wrap = (step: string): string => `on:\n  push:\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n${step}\n`;

test("[SR-099] every workflow file in the repository is readable", () => {
  const files = readdirSync(dir).filter((x) => /\.ya?ml$/.test(x));
  assert.ok(files.includes("ci.yml") && files.length >= 3);
  for (const file of files) assert.deepEqual(yamlProblems(readFileSync(join(dir, file), "utf8")), [], file);
});

test('[SR-099] the step name that switched CI off (an unquoted ": ") is found, and quoting it fixes it', () => {
  const broken = wrap("      - name: Rust: formatting\n        run: true");
  assert.deepEqual(yamlProblems(broken).map((x) => x.line), [7]);
  assert.deepEqual(yamlProblems(wrap('      - name: "Rust: formatting"\n        run: true')), []);
  const found = checkWorkflows(memCtx({ ".github/workflows/x.yml": broken }));
  assert.ok(found.some((x) => x.check === "CI" && x.message.startsWith(".github/workflows/x.yml:7:")), "the gate reports it, listed in the contract or not");
});

test("[SR-099] anything the check cannot read one way only is refused", () => {
  const bad: Record<string, string> = {
    "trailing colon": "      - name: Rust:",
    "open double quote": '      - name: "Rust',
    "text after a quote": "      - name: 'a' b",
    "reserved first character": "      - name: `x`",
    alias: "      - name: *x",
    "flow map": "      - with: { a: 1 }",
    "open list": "      - with: [a, b",
    "second line of a value": "      - name: a\n          b",
    "nested under a value": "      - name: a\n          b: c",
    "key twice": "      - run: a\n        run: b",
    "tab": "      - name: a\n\trun: b",
    "stray indentation": "      - name: a\n       run: b",
    "short block line": "      - run: |\n            a\n          b",
    "tab after a colon": "      - name: a:\tb",
    "tab after a dash": "      - name: -\tx",
    "lone carriage return": "      - name: a\r          b: c",
    "control character in a comment": "      # c\u0000",
    "over-indented blank line opening a block": "      - run: |\n            \n          b",
    "dash in a list": "      - needs: [-]",
    "indented less than the first line": "      - run: a\n - b",
  };
  for (const [what, step] of Object.entries(bad)) assert.notDeepEqual(yamlProblems(wrap(step)), [], what);
  assert.notDeepEqual(yamlProblems("  on:\n    push:\njobs:\n  a: b"), [], "outdented past the first line: a finding, not a crash");
});

test("[SR-099] what the workflows are written in is accepted", () => {
  const good = "      - uses: a/b@0123 # v4\n        with:\n          node-version: 24\n      - run: |\n          echo a: b\n\n            { exit 1; }\n      - name: 'it''s: fine'\n        env:\n          X: ${{ a == 'push' && b || 'c' }}\n      - needs: [a, b-1]";
  assert.deepEqual(yamlProblems(wrap(good)), []);
});
