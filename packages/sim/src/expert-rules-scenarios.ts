/**
 * Scenarios for the Expert palette, footer and Rules screen (slice 8), on the pretend car. One scripted keyboard walk over
 * the real tree of the pretend car, and one run of the rules against the real reads: a skip rule keeps a module out of the
 * Expert reads, and the checks, the vehicle list and the faults come out the same with and without it.
 */
import { result, rig } from "./car-faults.ts";
import type { ScenarioResult } from "./car-faults.ts";
import { buildTree } from "../../desktop/pro-ui/src/expert/model.ts";
import { initial, reduce } from "../../desktop/pro-ui/src/expert/state.ts";
import type { ExState } from "../../desktop/pro-ui/src/expert/state.ts";
import { mapKey } from "../../desktop/pro-ui/src/expert/keys.ts";

const k = (key: string, o: { ctrlKey?: boolean } = {}) => ({ key, ctrlKey: o.ctrlKey ?? false, metaKey: false, altKey: false, shiftKey: false });

export async function expertKeyboardWalk(): Promise<ScenarioResult> {
  const r = result("expert keys: a walk over the pretend car with the keyboard alone");
  const x = rig();
  try {
    const v = await x.s.vehicle();
    const tree = buildTree(v);
    let s: ExState = initial();
    const press = (...keys: (string | { key: string; ctrlKey: boolean })[]) => {
      for (const key of keys) {
        const f = typeof key === "string" ? k(key) : k(key.key, key);
        const a = mapKey(f, s.input);
        if (a) s = reduce(s, a, tree);
        r.runs++;
      }
    };
    const type = (t: string) => press(...[...t]);
    const expect = (ok: boolean, what: string) => {
      if (!ok) r.problems.push(what);
    };
    const first = v.modules.find((m) => m.address !== 0x12 && m.address !== 0x01)!;
    const hex = first.address.toString(16).toUpperCase().padStart(2, "0");
    press("g", ...hex);
    expect(s.sel === `mod:${hex}`, `g ${hex} did not choose the module: ${s.sel}`);
    press("F4", "F5", "F6", "F9");
    expect(s.tabs.length === 4 && s.tabs[s.active] === `mod:${hex}:raw`, `F4 F5 F6 F9 gave ${s.tabs.join(" ")}`);
    press("F8");
    expect(s.tabs[s.active] === "work:rules", "F8 did not open the rules");
    press("g", ...hex);
    press({ key: "k", ctrlKey: true });
    expect(s.input.kind === "palette", "Ctrl+K did not open the palette");
    type("read F190");
    press("Enter");
    expect(s.tabs[s.active] === `mod:${hex}:live` && s.hint?.did === 0xf190, "read F190 did not open the live pane with the identifier");
    press("F10");
    type("ignore code 480A01");
    press("Enter");
    expect(s.effect?.t === "rule" && s.effect.rule.kind === "hide", "ignore did not make a hide rule");
    s = reduce(s, { t: "effectDone" }, tree);
    press(":");
    type("clear");
    press("Enter");
    expect(s.effect?.t === "simple" && s.effect.route === "faults", "clear did not only open the Simple screen");
    s = reduce(s, { t: "effectDone" }, tree);
    press("?", "Escape", "Escape");
    expect(!s.help && s.input.kind === "none", "help or the palette stayed open");
    // The engine module is on the car, and the palette will not make a rule for it.
    press(":");
    type("ignore 12");
    press("Enter");
    expect(s.effect === undefined && s.input.kind === "palette", "an emissions rule was made from the palette");
    r.notes.push(`${r.runs} key presses, ${s.tabs.length} tabs`);
  } finally {
    x.cleanup();
  }
  return r;
}

export async function expertRulesAgainstReads(): Promise<ScenarioResult> {
  const r = result("expert rules: skip keeps a module out of the Expert reads and changes nothing else");
  const a = rig();
  const b = rig();
  try {
    const strip = (v: unknown) => JSON.stringify(v, (key, val) => (["at", "id", "ms", "created", "expires", "ts"].includes(key) ? undefined : val));
    const mods = (await a.s.vehicle()).modules;
    const victim = mods.find((m) => m.address !== 0x12 && m.address !== 0x01)!.address;
    b.s.rulesSave([{ kind: "skip", what: "module", module: victim }, { kind: "hide", what: "module", module: victim }]);
    r.runs++;
    if (strip(await a.s.checks()) !== strip(await b.s.checks())) r.problems.push("the checks differ with rules");
    if (strip(await a.s.vehicle()) !== strip(await b.s.vehicle())) r.problems.push("the vehicle list differs with rules");
    for (const m of mods) if (strip(await a.s.faults(m.address)) !== strip(await b.s.faults(m.address))) r.problems.push(`faults of ${m.hex} differ with rules`);
    const mark = b.s.logRead(0).entries.length;
    const scan = await b.s.scanRead();
    if (scan.results.some((q) => q.address === victim)) r.problems.push("the scan asked a skipped module");
    if (b.s.logRead(0).entries.slice(mark).some((e) => e.dir === "tx" && e.target === victim)) r.problems.push("a frame went to a skipped module");
    let refused = 0;
    for (const f of [() => b.s.lookFrame(victim, "3E 00"), () => b.s.codingView(victim), () => b.s.valueProbe(victim, 0xf100, 0xf10f)]) {
      try {
        await f();
        r.problems.push("a read of a skipped module went through");
      } catch {
        refused++;
      }
    }
    r.notes.push(`${refused} reads refused, scan skipped ${scan.ruleSkipped?.length ?? 0}`);
    // The engine module cannot be given a rule at all.
    try {
      b.s.rulesSave([{ kind: "skip", what: "module", module: 0x12 }]);
      if (b.s.rulesRead().rules.length) r.problems.push("an emissions rule was stored");
    } catch {
      // refused is the other good answer
    }
  } finally {
    a.cleanup();
    b.cleanup();
  }
  return r;
}

export const expertRulesScenarios = { expertKeyboardWalk, expertRulesAgainstReads };
