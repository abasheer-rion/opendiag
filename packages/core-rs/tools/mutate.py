#!/usr/bin/env python3
"""Hand-rolled mutation run for the Rust ceiling (the spike review could not install cargo-mutants).

Makes one small change at a time to core/src/{lib,class,text}.rs in a SCRATCH COPY, rebuilds the harness,
and asks two things in order: does the differential run (recorded TypeScript answers) fail? does the
property suite fail? A mutant that neither catches is a survivor and is printed. The repository files are
never edited.

  python3 mutate.py --work DIR --target DIR --frames F1.jsonl [F2.jsonl ...] [--only lib.rs] [--limit N] [--skip-props]

Needs cargo on PATH (the project-local toolchain). DIR holds the scratch copy and its build output.
Operators, as cargo-mutants does them but by text: comparison flips, && and ||, deleted `!`, numbers plus
or minus one, an accepted frame turned into a refusal, every `refuse(..)` turned into Accept (the dangerous
direction), a refusal given another reason or sentence, an or-pattern alternative dropped, a match arm
dropped, a sentence changed.
"""
import argparse, json, os, re, shutil, subprocess, sys, time

def balanced_end(s, i):
    """s[i] == '(' -> index just past its matching ')'."""
    depth = 0
    for j in range(i, len(s)):
        if s[j] == '(':
            depth += 1
        elif s[j] == ')':
            depth -= 1
            if depth == 0:
                return j + 1
    return -1

SKIP_PREFIX = ("//", "#![", "#[", "use ", "pub use ", "mod ", "pub mod ", "extern ")
REASONS = ["Empty", "Flash"]

def code_part(line):
    """The code of a line without a trailing // comment (naive: no '//' inside strings in these files)."""
    k = line.find("//")
    return line if k < 0 else line[:k]

def mutants_for_line(fname, ln, line):
    out = []
    st = line.strip()
    if not st or st.startswith(SKIP_PREFIX):
        return out
    code = code_part(line)
    def add(new, why):
        if new != line:
            out.append((fname, ln, why, new))

    if fname == "text.rs":
        for m in re.finditer(r'(write_str|write!)\((?:w, )?"((?:[^"\\]|\\.)*)"', code):
            lit_start = m.start(2)
            if m.group(2):
                add(code[:lit_start] + "X" + code[lit_start:] + line[len(code):], "sentence gets an extra character")
        if "{:02x}" in code:
            add(code.replace("{:02x}", "{:x}", 1) + line[len(code):], "hex without padding")
        return out

    # comparisons
    for a, b in (("==", "!="), ("!=", "=="), ("<=", "<"), (">=", ">")):
        for m in re.finditer(re.escape(a), code):
            if a == "==" and code[max(0, m.start() - 1):m.start()] in "!<>=":
                continue
            if a in ("<=", ">=") and code[m.end():m.end() + 1] == "=":
                continue
            add(code[:m.start()] + b + code[m.end():] + line[len(code):], f"`{a}` -> `{b}`")
    for m in re.finditer(r" < ", code):
        add(code[:m.start()] + " <= " + code[m.end():] + line[len(code):], "`<` -> `<=`")
        add(code[:m.start()] + " > " + code[m.end():] + line[len(code):], "`<` -> `>`")
    for m in re.finditer(r" > ", code):
        add(code[:m.start()] + " >= " + code[m.end():] + line[len(code):], "`>` -> `>=`")
        add(code[:m.start()] + " < " + code[m.end():] + line[len(code):], "`>` -> `<`")
    for m in re.finditer(r"\.\.=", code):
        add(code[:m.start()] + ".." + code[m.end():] + line[len(code):], "`..=` -> `..`")
    # booleans
    for m in re.finditer(r"&&", code):
        add(code[:m.start()] + "||" + code[m.end():] + line[len(code):], "`&&` -> `||`")
    for m in re.finditer(r"\|\|", code):
        add(code[:m.start()] + "&&" + code[m.end():] + line[len(code):], "`||` -> `&&`")
    # deleted negation
    for m in re.finditer(r"(?<![\w!])!(?=[\w(])", code):
        add(code[:m.start()] + code[m.end():] + line[len(code):], "delete `!`")
    # bit operators
    for m in re.finditer(r" \^ ", code):
        add(code[:m.start()] + " | " + code[m.end():] + line[len(code):], "`^` -> `|`")
    if "<<" in code:
        for m in re.finditer(r" \| ", code):
            add(code[:m.start()] + " ^ " + code[m.end():] + line[len(code):], "`|` -> `^`")
            add(code[:m.start()] + " & " + code[m.end():] + line[len(code):], "`|` -> `&`")
    for m in re.finditer(r"(?<=\S) & (?=[!(\w])", code):
        add(code[:m.start()] + " | " + code[m.end():] + line[len(code):], "`&` -> `|`")
    for m in re.finditer(r"<< (\d+)", code):
        n = int(m.group(1))
        add(code[:m.start(1)] + str(n + 1) + code[m.end(1):] + line[len(code):], f"shift {n} -> {n + 1}")
        add(code[:m.start(1)] + str(max(0, n - 1)) + code[m.end(1):] + line[len(code):], f"shift {n} -> {n - 1}")
    # numbers
    for m in re.finditer(r"\b0x[0-9a-fA-F_]+\b|\b\d+\.\d+\b|(?<![\w.])\d+\b(?![.\w])", code):
        t = m.group(0)
        if t.startswith("0x"):
            base = 16; n = int(t.replace("_", ""), 16)
            width = len(t.replace("_", "")) - 2
            fmt = lambda v: "0x" + format(v, "0%dx" % width)
        elif "." in t:
            n = float(t); fmt = lambda v: repr(float(v))
        else:
            n = int(t); fmt = lambda v: str(v)
        for d in (1, -1):
            v = n + d
            if v < 0:
                continue
            add(code[:m.start()] + str(fmt(v)) + code[m.end():] + line[len(code):], f"`{t}` -> `{fmt(v)}`")
    # accepted -> refused
    if "Decision::Accept" in code and "matches!" not in code:
        for m in re.finditer(r"Decision::Accept", code):
            add(code[:m.start()] + "refuse(Reason::Empty, Text::Empty)" + code[m.end():] + line[len(code):], "Accept -> refuse")
    # every refuse(..) -> Accept; reason and sentence swapped
    pos = 0
    while True:
        i = code.find("refuse(", pos)
        if i < 0:
            break
        pos = i + 7
        if code[:i].rstrip().endswith("fn"):
            continue
        j = balanced_end(code, i + 6)
        if j < 0:
            continue
        add(code[:i] + "Decision::Accept" + code[j:] + line[len(code):], "refuse(..) -> Accept")
        inner = code[i:j]
        mm = re.match(r"refuse\(Reason::(\w+),", inner)
        if mm:
            alt = REASONS[0] if mm.group(1) != REASONS[0] else REASONS[1]
            add(code[:i] + inner.replace("Reason::" + mm.group(1), "Reason::" + alt, 1) + code[j:] + line[len(code):], f"reason {mm.group(1)} -> {alt}")
        mt = re.search(r"Text::(\w+)", inner)
        if mt:
            alt = "Empty" if mt.group(1) != "Empty" else "Flash"
            add(code[:i] + inner.replace("Text::" + mt.group(1), "Text::" + alt, 1) + code[j:] + line[len(code):], f"sentence {mt.group(1)} -> {alt}")
    # or-pattern alternatives inside matches!(..)
    mm = re.search(r"matches!\(([^,]+),\s*([^)]*)\)", code)
    if mm:
        alts = [a.strip() for a in mm.group(2).split("|")]
        if len(alts) > 1:
            for k in range(len(alts)):
                rest = alts[:k] + alts[k + 1:]
                new = code[:mm.start(2)] + " | ".join(rest) + code[mm.end(2):]
                add(new + line[len(code):], f"drop alternative `{alts[k]}`")
    # match arm dropped: `pat => expr,` on one line
    ma = re.match(r"^(\s+)([^=]+?) => (.+),\s*$", code)
    if ma and "matches!" not in code and not st.startswith(("Reason::", "FrameClass::", "Text::")) and "let " not in code and "return" not in code.split("=>")[0]:
        add("", "drop match arm `%s`" % ma.group(2).strip())
    # option tests
    for a, b in ((".is_some()", ".is_none()"), (".is_none()", ".is_some()")):
        for m in re.finditer(re.escape(a), code):
            add(code[:m.start()] + b + code[m.end():] + line[len(code):], f"`{a}` -> `{b}`")
    return out

def run(cmd, env, cwd, timeout):
    try:
        p = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout)
        return p.returncode, (p.stdout + p.stderr)[-1500:]
    except subprocess.TimeoutExpired:
        return 124, "timeout"

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", required=True)
    ap.add_argument("--target", required=True, help="path of packages/core-rs")
    ap.add_argument("--frames", nargs="+", required=True)
    ap.add_argument("--only")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--skip-props", action="store_true")
    ap.add_argument("--props-cases", default="100000")
    ap.add_argument("--out", required=True)
    ap.add_argument("--rerun", help="a result file from an earlier run: only run the mutants that survived there")
    a = ap.parse_args()
    copy = os.path.join(a.work, "crate")
    if os.path.exists(copy):
        shutil.rmtree(copy)
    # copy (not copy2): new modification times, so cargo cannot reuse a build of an earlier copy
    shutil.copytree(a.target, copy, ignore=shutil.ignore_patterns("target"), copy_function=shutil.copy)
    # tests/reasons.rs reads ../../core/src/pro/ceiling.ts relative to the harness: give the copy the same neighbour
    ts_src = os.path.join(a.target, "..", "core", "src", "pro", "ceiling.ts")
    ts_dst = os.path.join(a.work, "core", "src", "pro", "ceiling.ts")
    os.makedirs(os.path.dirname(ts_dst), exist_ok=True)
    shutil.copy(ts_src, ts_dst)
    env = dict(os.environ)
    env.update(CARGO_TARGET_DIR=os.path.join(a.work, "target"), CARGO_PROFILE_RELEASE_LTO="off", CARGO_PROFILE_RELEASE_CODEGEN_UNITS="16",
               CARGO_PROFILE_RELEASE_OPT_LEVEL="1", CARGO_PROFILE_RELEASE_STRIP="false", PROP_CASES=a.props_cases)
    files = ["lib.rs", "class.rs", "text.rs"]
    if a.only:
        files = [a.only]
    allm = []
    for f in files:
        p = os.path.join(copy, "core", "src", f)
        lines = open(p).read().split("\n")
        in_tests = False
        for i, line in enumerate(lines):
            if line.strip().startswith("#[cfg(test)]"):
                in_tests = True
            if in_tests:
                continue
            for (fn, ln, why, new) in mutants_for_line(f, i + 1, line):
                allm.append((fn, ln, why, new))
    # drop duplicates
    seen = set(); uniq = []
    for m in allm:
        k = (m[0], m[1], m[3])
        if k in seen:
            continue
        seen.add(k); uniq.append(m)
    if a.rerun:
        keep = set()
        for l in open(a.rerun):
            r = json.loads(l)
            if r["status"] == "survived":
                keep.add((r["file"], r["line"], r["change"]))
        uniq = [m for m in uniq if (m[0], m[1], m[2]) in keep]
    if a.limit:
        uniq = uniq[: a.limit]
    print(f"{len(uniq)} mutants", flush=True)
    base_rc, base_out = run(["cargo", "build", "--locked", "--release", "-p", "opendiag-harness"], env, copy, 1800)
    if base_rc != 0:
        print("baseline build failed", base_out); sys.exit(2)
    diff_bin = os.path.join(a.work, "target", "release", "diff")
    rc, out = run([diff_bin] + a.frames, env, copy, 900)
    print("baseline diff:", rc, out.strip().splitlines()[-1] if out.strip() else "", flush=True)
    if rc != 0:
        sys.exit(2)
    if not a.skip_props:
        rc, out = run(["cargo", "test", "--locked", "--release", "-p", "opendiag-harness"], env, copy, 1800)
        print("baseline tests:", "pass" if rc == 0 else "FAIL " + out[-300:], flush=True)
        if rc != 0:
            sys.exit(2)
    stats = {"killed-diff": 0, "killed-props": 0, "survived": 0, "unviable": 0, "timeout": 0}
    t0 = time.time()
    with open(a.out, "w") as outf:
        for n, (fn, ln, why, new) in enumerate(uniq, 1):
            p = os.path.join(copy, "core", "src", fn)
            orig = open(p).read()
            lines = orig.split("\n")
            if lines[ln - 1].strip() == "" and new == "":
                pass
            lines[ln - 1] = new
            open(p, "w").write("\n".join(lines))
            status = ""
            try:
                rc, out = run(["cargo", "build", "--locked", "--release", "-p", "opendiag-harness"], env, copy, 900)
                if rc != 0:
                    status = "unviable"
                else:
                    rc, out = run([diff_bin] + a.frames, env, copy, 900)
                    if rc == 124:
                        status = "timeout"
                    elif rc != 0:
                        status = "killed-diff"
                    elif a.skip_props:
                        status = "survived"
                    else:
                        rc, out = run(["cargo", "test", "--locked", "--release", "-p", "opendiag-harness"], env, copy, 1800)
                        status = "killed-props" if rc != 0 else "survived"
            finally:
                open(p, "w").write(orig)
            stats[status] += 1
            rec = {"n": n, "file": fn, "line": ln, "change": why, "after": new.strip(), "status": status}
            outf.write(json.dumps(rec) + "\n"); outf.flush()
            print(f"[{n}/{len(uniq)}] {status:12s} {fn}:{ln} {why}   ({int(time.time() - t0)}s)", flush=True)
    print(json.dumps(stats))

main()
