#!/usr/bin/env python3
"""The one mutation class cargo-mutants does not make: every `refuse(..)` in the ceiling turned into an accept.

cargo-mutants replaces whole functions and flips operators, but it cannot replace one refusal inside a function with `Decision::Accept`
(the whole-function replacement `-> Decision with Default::default()` does not compile, so it is reported as unviable). This does it by text,
in SCRATCH COPIES of the workspace, one at a time, and runs the workspace tests (`cargo test --workspace --locked`: unit, property, exhaustive,
oracle and the committed seed frames). A mutant is killed when the tests fail. A survivor means a refusal nothing checks. The repository is never edited.

  python3 mutate-accept.py --work DIR --target packages/core-rs [--jobs 3] [--out results.jsonl]
"""
import argparse, concurrent.futures as cf, json, os, re, shutil, subprocess, sys, time

def balanced_end(s, i):
    depth = 0
    for j in range(i, len(s)):
        depth += s[j] == "("
        depth -= s[j] == ")"
        if depth == 0:
            return j + 1
    return -1

def sites(path):
    """(line number, new line text) for each refuse(..) call in the code (not comments, not the definition, not tests)."""
    out, lines = [], open(path).read().split("\n")
    for i, line in enumerate(lines):
        if line.strip().startswith("#[cfg(test)]"):
            break
        k = line.find("//")
        code = line if k < 0 else line[:k]
        pos = 0
        while True:
            a = code.find("refuse(", pos)
            if a < 0:
                break
            pos = a + 7
            if code[:a].rstrip().endswith("fn") or (a > 0 and (code[a - 1].isalnum() or code[a - 1] == "_")):
                continue
            b = balanced_end(code, a + 6)
            if b < 0:
                continue
            out.append((i + 1, code[:a] + "Decision::Accept" + code[b:] + line[len(code):]))
    return out

def work(args):
    n, total, copy, rel, ln, new, env = args
    p = os.path.join(copy, rel)
    orig = open(p).read()
    lines = orig.split("\n")
    before = lines[ln - 1].strip()
    lines[ln - 1] = new
    open(p, "w").write("\n".join(lines))
    t0 = time.time()
    try:
        r = subprocess.run(["cargo", "test", "--workspace", "--locked", "--quiet"], cwd=copy, env=env, capture_output=True, text=True, timeout=1500)
        text = r.stdout + r.stderr
        if r.returncode == 0:
            status, by = "SURVIVED", ""
        elif "could not compile" in text or "error[E" in text:
            status, by = "unviable", ""
        else:
            status = "killed"
            m = re.findall(r"^test (\S+) \.\.\. FAILED", text, re.M)
            by = m[0] if m else "a test binary failed"
    except subprocess.TimeoutExpired:
        status, by = "killed", "timeout"
    finally:
        open(p, "w").write(orig)
    return {"n": n, "file": rel, "line": ln, "was": before, "status": status, "by": by, "seconds": round(time.time() - t0)}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", required=True)
    ap.add_argument("--target", required=True)
    ap.add_argument("--jobs", type=int, default=3)
    ap.add_argument("--out", default="mutate-accept.jsonl")
    a = ap.parse_args()
    copies = []
    for j in range(a.jobs):
        c = os.path.join(a.work, f"copy{j}")
        shutil.rmtree(c, ignore_errors=True)
        shutil.copytree(a.target, c, ignore=shutil.ignore_patterns("target", "fuzz"), copy_function=shutil.copy)
        copies.append(c)
    rel = "core/src/lib.rs"
    todo = sites(os.path.join(copies[0], rel))
    print(f"{len(todo)} refusals to turn into accepts", flush=True)
    envs = []
    for j in range(a.jobs):
        e = dict(os.environ)
        e["CARGO_TARGET_DIR"] = os.path.join(a.work, f"target{j}")
        envs.append(e)
    # baseline: the unmutated copy must pass, or every mutant would look killed
    r = subprocess.run(["cargo", "test", "--workspace", "--locked", "--quiet"], cwd=copies[0], env=envs[0], capture_output=True, text=True)
    if r.returncode != 0:
        print("baseline fails:", (r.stdout + r.stderr)[-800:])
        sys.exit(2)
    print("baseline passes", flush=True)
    results = []
    with open(a.out, "w") as f, cf.ThreadPoolExecutor(a.jobs) as ex:
        # each thread owns one copy: split the work by index modulo jobs
        def lane(j):
            for idx in range(j, len(todo), a.jobs):
                ln, new = todo[idx]
                res = work((idx + 1, len(todo), copies[j], rel, ln, new, envs[j]))
                f.write(json.dumps(res) + "\n"); f.flush()
                print(f"[{res['n']}/{len(todo)}] {res['status']:9s} {rel}:{ln} {res['was'][:70]}  by {res['by']} ({res['seconds']}s)", flush=True)
                results.append(res)
        list(ex.map(lane, range(a.jobs)))
    from collections import Counter
    print(json.dumps(Counter(r["status"] for r in results)))
    sys.exit(1 if any(r["status"] == "SURVIVED" for r in results) else 0)

main()
