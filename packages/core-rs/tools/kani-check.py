#!/usr/bin/env python3
"""Runs the Kani proofs and fails unless every proof is proved AND none is vacuous.

  python3 -I tools/kani-check.py                 (from packages/core-rs, with the project-local tools on PATH: . ../../.local-rust/env.sh)
  python3 -I tools/kani-check.py --from-log FILE (judge a saved Kani output instead of running it; used by the tests)

Why this exists: `cargo kani` exits 0 when every assertion holds, even when a `kani::cover!` is NOT satisfied. In the harnesses a cover says
"an accepted frame of this kind exists", so an unsatisfied cover means the `if accepted { ... }` checks ran on nothing. Reviewed with an injected
bug (the write path made to refuse everything): Kani printed "0 of 1 cover properties satisfied" and still exited 0. This script turns that into a failure.
"""
import re, subprocess, sys

HARNESSES = 8          # `#[kani::proof]` functions in proofs/src/proofs.rs
COVERS = 4             # of them carry a `kani::cover!` (keys, writes, clears, the allowlist)


def judge(text: str) -> list[str]:
    problems = []
    m = re.search(r"Complete - (\d+) successfully verified harnesses, (\d+) failures, (\d+) total\.", text)
    if not m:
        return ["no 'Complete - N successfully verified harnesses' line: Kani did not finish"]
    ok, failed, total = (int(x) for x in m.groups())
    if failed != 0 or ok != total:
        problems.append(f"{failed} proof(s) failed ({ok} of {total} verified)")
    if total != HARNESSES:
        problems.append(f"{total} harnesses ran, {HARNESSES} expected: a proof was added or dropped without updating this script")
    covers = re.findall(r"\*\* (\d+) of (\d+) cover properties satisfied", text)
    if len(covers) != COVERS:
        problems.append(f"{len(covers)} cover result(s) found, {COVERS} expected")
    for got, want in covers:
        if got != want:
            problems.append(f"a cover property is not satisfied ({got} of {want}): that proof checks nothing")
    if "Status: UNDETERMINED" in text or "VERIFICATION:- UNDETERMINED" in text:
        problems.append("a check is undetermined (timeout or solver gave up)")
    return problems


def main(argv: list[str]) -> int:
    if argv[:1] == ["--from-log"] and len(argv) == 2:
        with open(argv[1], encoding="utf8") as fh:
            text = fh.read()
        code = 0
    elif not argv:
        r = subprocess.run(["cargo", "kani", "-p", "opendiag-proofs"], capture_output=True, text=True)
        text, code = r.stdout + r.stderr, r.returncode
        sys.stdout.write(text)
    else:
        print(__doc__)
        return 2
    problems = judge(text)
    if code != 0:
        problems.append(f"cargo kani exited with {code}")
    for p in problems:
        print(f"FAIL: {p}")
    print("kani-check: " + ("all proofs proved, none vacuous" if not problems else "NOT OK"))
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
