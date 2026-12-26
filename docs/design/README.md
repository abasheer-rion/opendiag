# design

What we build and how it works. Written before or with the code. Status of each file: [docs/README.md](../README.md).

## Run its tests

Docs have no tests. `python3 scripts/check_links.py` checks that links resolve. The safety design docs are read by tests: do not rename them.

## What it must never do

- Contradict `read-and-write-rules.md` or `failsafe-coding-spec.md`. Where a design page disagrees, those two win.
- Claim something works on a real car. Nothing has been tried on one ([docs/tested.md](../tested.md)).
- Hold data from a carmaker's tools.

## Key files

| Path | What |
|---|---|
| `read-and-write-rules.md`, `failsafe-coding-spec.md` | What is enforced for writing to a car. Class A. |
| `pro-safe-mode.md`, `pro-checks.md`, `pro-first-car-protocol.md` | The Pro safety design. Class A. |
| `architecture.md`, `roadmap.md` | The older big picture. |
| `rust-core.md` | The plan to move the safety core to Rust. |
| `ui/` | The look and feel |
