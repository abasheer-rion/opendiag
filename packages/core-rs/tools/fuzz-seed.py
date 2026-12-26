#!/usr/bin/env python3
"""Builds the small seed corpus for the two fuzz targets from the recorded frames (docs/design/rust-spike-report.md section 3).

  python3 fuzz-seed.py OUT_DIR frames1.jsonl [frames2.jsonl ...]
  python3 fuzz-seed.py pack DIR PACKED.jsonl       # one line per seed, what is committed (855 tiny files would slow every repository scan)
  python3 fuzz-seed.py unpack PACKED.jsonl DIR     # back to one file per seed, what cargo-fuzz reads

Keeps one frame per (service id, second byte for the services where it matters, length up to 6) for the services the ceiling looks inside of, and one per service id for the rest and writes each, in the byte layout the fuzz targets read
(mode, clock, target, then the frame), into OUT_DIR under the sha1 of its content. Then adds a few hand-made seeds that reach the write
and clear checks of the fixed grants. Deterministic: same input, same files. Prints the counts for the manifest.
"""
import hashlib, json, os, sys

PER_KEY = 1
# mode byte per service: which of the 12 fixed situations to try first. Mode 0 is read-only.
# Services the ceiling looks inside of; all others get one frame per service id.
INTERESTING = {0x10, 0x27, 0x3e, 0x2e, 0x14, 0x01, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x19, 0x22}
SUBS = (0x10, 0x27, 0x3e, 0x31, 0x11, 0x28, 0x83, 0x85, 0x87)
MODES = {0x2e: [1, 3], 0x14: [5], 0x27: [2, 3], 0x10: [0, 1], 0x3e: [0]}

def main(out, files):
    os.makedirs(out, exist_ok=True)
    seen, per_key, written = set(), {}, set()
    def put(raw):
        name = hashlib.sha1(raw).hexdigest()
        if name in written:
            return
        written.add(name)
        with open(os.path.join(out, name), "wb") as f:
            f.write(raw)
    for path in files:
        with open(path) as fh:
            for line in fh:
                if '"d"' not in line:
                    continue
                o = json.loads(line)
                d = bytes.fromhex(o["d"])
                if not d or d in seen:
                    continue
                seen.add(d)
                if d[0] in INTERESTING:
                    sub = (d[1] if d[1] in (0, 1, 2, 3, 0x80, 0x81, 0x82, 0x83) else 0xfe) if len(d) > 1 and d[0] in SUBS else -1   # other sub-functions share one bucket
                    key = (d[0], sub, min(len(d), 6))
                else:
                    key = (d[0], -1, -1)   # every other service id is refused the same way whatever follows: one frame is enough
                if per_key.get(key, 0) >= PER_KEY:
                    continue
                per_key[key] = per_key.get(key, 0) + 1
                for m in MODES.get(d[0], [0, 3]):
                    put(bytes([m, 0, 0]) + d)
    # Hand-made: a write to the listed block 0x1234 (2 bytes) with the allowed bits, one forbidden bit, and the clear and key frames.
    hand = [
        (1, bytes([0x2e, 0x12, 0x34, 0x10, 0x25])), (1, bytes([0x2e, 0x12, 0x34, 0x10, 0x30])), (1, bytes([0x2e, 0x12, 0x34, 0x11, 0x20])),
        (1, bytes([0x2e, 0x01, 0x00, 0x10, 0x20])), (1, bytes([0x2e, 0x00, 0xff, 0x10])), (1, bytes([0x2e, 0x12, 0x34, 0x10])),
        (5, bytes([0x14, 0xff, 0xff, 0xff])), (5, bytes([0x14, 0xff, 0xff, 0x33])), (5, bytes([0x14, 0x00, 0xff, 0xff])), (5, bytes([0x14, 0xff, 0xff])),
        (3, bytes([0x27, 0x02, 0xde, 0xad])), (3, bytes([0x27, 0x01])), (2, bytes([0x27, 0x02])), (0, bytes([0x27, 0x01])),
        (3, bytes([0x10, 0x02])), (1, bytes([0x10, 0x03])), (0, bytes([0x10, 0x01])), (3, bytes([0x31, 0x01, 0xff, 0x00])), (3, bytes([0x23, 0x00, 0x00])),
        (3, bytes([0x34, 0x00])), (3, bytes([0x36, 0x01, 0x02])), (3, bytes([0x37])), (3, bytes([0x3d, 0x00])), (3, bytes([0x2f, 0x01, 0x02, 0x03])),
    ]
    for m, d in hand:
        put(bytes([m, 0, 0]) + d)
    for m, d in hand[:6]:   # same writes at the clock edges and on another module
        for c in (2, 3, 4):
            put(bytes([m, c, 0]) + d)
        put(bytes([m, 0, 2]) + d)
    print(json.dumps({"frames_seen": len(seen), "seed_files": len(written), "per_key_limit": PER_KEY}))

def unpack(packed, out):
    """Writes the committed packed seed file (one JSON line per seed) back out as one file per seed, the layout cargo-fuzz reads."""
    os.makedirs(out, exist_ok=True)
    n = 0
    with open(packed) as fh:
        for line in fh:
            o = json.loads(line)
            raw = bytes.fromhex(o["hex"])
            assert hashlib.sha1(raw).hexdigest() == o["sha1"], "seed file does not match its name"
            with open(os.path.join(out, o["sha1"]), "wb") as f:
                f.write(raw)
            n += 1
    print(json.dumps({"unpacked": n}))

def pack(directory, packed):
    names = sorted(os.listdir(directory))
    with open(packed, "w") as f:
        for n in names:
            f.write(json.dumps({"sha1": n, "hex": open(os.path.join(directory, n), "rb").read().hex()}, separators=(",", ":")) + "\n")
    print(json.dumps({"packed": len(names)}))

if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "unpack":
        unpack(sys.argv[2], sys.argv[3])
    elif len(sys.argv) == 4 and sys.argv[1] == "pack":
        pack(sys.argv[2], sys.argv[3])
    elif len(sys.argv) < 3:
        sys.exit(__doc__)
    else:
        main(sys.argv[1], sys.argv[2:])
