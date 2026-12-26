#!/usr/bin/env python3
"""Cuts a small, committed seed set out of a recorded frame file, in the same line format, so the differential run has frames in git.

  python3 frames-subset.py OUT.jsonl frames.jsonl

Keeps at most PER_KEY frames for each (reason, never-on-the-wire flag, read-only or armed, accepted, length up to 6), plus every grant and every sentence those
frames use (written just before their first use, as the recorder does). Deterministic: the same input gives the same file.
The full run in CI regenerates the whole corpus from fixed seeds with scripts/rs-record.ts; this set only guards the harness itself.
"""
import json, sys

PER_KEY = 3

def main(out, path):
    grants, texts, kept, per_key, wrote = {}, {}, [], {}, set()
    with open(path) as fh:
        for line in fh:
            o = json.loads(line)
            if "G" in o:
                grants[o["G"]] = line
            elif "P" in o:
                texts[o["P"]] = line
            elif "d" in o:
                key = (o.get("r"), o.get("nw"), o["g"] == -1, o["o"], min(len(o["d"]) // 2, 5))
                if per_key.get(key, 0) < PER_KEY:
                    per_key[key] = per_key.get(key, 0) + 1
                    kept.append(o)
    with open(out, "w") as w:
        for o in kept:
            if o["g"] != -1 and ("G", o["g"]) not in wrote:
                wrote.add(("G", o["g"]))
                w.write(grants[o["g"]])
            if o.get("p", -1) != -1 and ("P", o["p"]) not in wrote:
                wrote.add(("P", o["p"]))
                w.write(texts[o["p"]])
            w.write(json.dumps(o, separators=(",", ":")) + "\n")
    print(json.dumps({"frames": len(kept), "grants": sum(1 for k in wrote if k[0] == "G"), "texts": sum(1 for k in wrote if k[0] == "P")}))

if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
