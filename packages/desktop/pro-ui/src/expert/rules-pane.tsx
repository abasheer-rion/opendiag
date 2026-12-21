// The Rules screen (Ignorieren): what this window leaves out of its own views (hide, rule A) and what it does not ask for
// (skip). Never applied to the checks, the Simple screens, a snapshot, a report or an export, and never to emissions.
// The list lives in a small file in main; this screen only edits the list and asks main to save it.
import { useState } from "react";
import { MAX_RULES, MAX_NOTE, checkRule, exportText, kindWord, normCode, ruleWords } from "./rules-rules.ts";
import type { Rule, RuleKind, RuleWhat } from "./rules-rules.ts";
import type { RulesState } from "./hooks.ts";
import { asAddress, asDid } from "./palette-rules.ts";

const WHATS: RuleWhat[] = ["module", "fault", "did"];

export function RulesPane({ rules }: { rules: RulesState }) {
  const [kind, setKind] = useState<RuleKind>("hide");
  const [what, setWhat] = useState<RuleWhat>("module");
  const [module, setModule] = useState("");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const [shown, setShown] = useState(false);

  const make = (): { ok: true; rule: Rule } | { ok: false; why: string } => {
    const m = module.trim() ? asAddress(module.trim()) : undefined;
    if (module.trim() && m === undefined) return { ok: false, why: "the module is one or two hex digits, such as 40" };
    if (what === "did" && asDid(value.trim()) === undefined) return { ok: false, why: "an identifier is four hex digits, such as F190" };
    const raw: Record<string, unknown> = { kind, what, ...(m !== undefined ? { module: m } : {}), ...(note.trim() ? { note: note.trim() } : {}) };
    if (what === "fault") raw.code = normCode(value);
    if (what === "did") raw.did = asDid(value.trim());
    return checkRule(raw);
  };
  const submit = async () => {
    const r = make();
    if (!r.ok) return setMsg(r.why);
    const out = await rules.add(r.rule);
    setMsg(out);
    if (out === "rule added") {
      setValue("");
      setNote("");
    }
  };
  const fieldHint = what === "module" ? "code or id" : what === "fault" ? "fault code, e.g. 480A01 (made up)" : "identifier, e.g. F190";

  return (
    <div className="ru">
      <p className="ex-line fl-head">
        <span>rules</span>
        <span>{rules.list.length} of {MAX_RULES}</span>
        <span className="ex-dim">car {rules.vin || "none yet"}</span>
        <span className="ex-dim">view filters and read-skip only</span>
      </p>
      <p className="ex-line ex-dim">A hide rule leaves a row out of this window and the data is still read. A skip rule does not ask for it. Neither touches the checks, Simple, snapshots, reports or exports. Emissions are never hidden or skipped.</p>
      {rules.error && <p className="ex-line t-alert">FAIL  {rules.error}</p>}
      {rules.dropped > 0 && <p className="ex-line t-warn">{rules.dropped} entr{rules.dropped === 1 ? "y" : "ies"} of the saved file did not pass the checks and {rules.dropped === 1 ? "was" : "were"} dropped.</p>}
      <form
        className="ex-line fl-tools ru-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="fl-find">
          <span className="ex-dim">kind</span>
          <select className="lk-in" value={kind} onChange={(e) => setKind(e.target.value as RuleKind)} aria-label="Kind of rule">
            <option value="hide">hide (A)</option>
            <option value="skip">skip reading</option>
          </select>
        </label>
        <label className="fl-find">
          <span className="ex-dim">of</span>
          <select className="lk-in" value={what} onChange={(e) => setWhat(e.target.value as RuleWhat)} aria-label="What the rule is about">
            {WHATS.map((w) => (
              <option key={w} value={w}>
                {w === "did" ? "identifier" : w === "fault" ? "fault code" : "module"}
              </option>
            ))}
          </select>
        </label>
        <label className="fl-find">
          <span className="ex-dim">module</span>
          <input className="lk-in lk-in-s" value={module} onChange={(e) => setModule(e.target.value)} placeholder="40" maxLength={4} spellCheck={false} autoComplete="off" aria-label="Module address, hex" />
        </label>
        <label className="fl-find">
          <span className="ex-dim">{fieldHint}</span>
          <input className="lk-in lk-in-s" value={value} disabled={what === "module"} onChange={(e) => setValue(e.target.value)} maxLength={8} spellCheck={false} autoComplete="off" aria-label="Fault code or identifier, hex" />
        </label>
        <label className="fl-find">
          <span className="ex-dim">note</span>
          <input className="lk-in" value={note} onChange={(e) => setNote(e.target.value)} maxLength={MAX_NOTE} spellCheck={false} autoComplete="off" aria-label="A note of your own" />
        </label>
        <button type="submit" className="lk-btn">
          add rule
        </button>
      </form>
      <p className={`ex-line ${msg === "rule added" || msg === "rule removed" ? "t-ok" : msg ? "t-warn" : "ex-dim"}`} role="status">
        {msg || "\u00a0"}
      </p>
      {rules.list.length === 0 ? (
        <p className="ex-line ex-dim">no rules. Everything is shown and read.</p>
      ) : (
        <table className="ex-table ru-table" aria-label="Rules">
          <thead>
            <tr>
              <th>#</th>
              <th>kind</th>
              <th>rule</th>
              <th>matches now</th>
              <th>note</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rules.list.map((r, i) => {
              const c = rules.subjects.count(r);
              return (
                <tr key={`${r.kind}-${r.what}-${r.module ?? "x"}-${r.code ?? r.did ?? "m"}`}>
                  <td className="ex-dim">{i + 1}</td>
                  <td title={kindWord(r.kind)}>{r.kind === "hide" ? "A hide" : "skip"}</td>
                  <td className="ex-hex">{ruleWords(r)}</td>
                  <td className="ex-dim">{c.seen === 0 ? "nothing read yet" : `${c.matches} of ${c.seen} seen`}</td>
                  <td className="ex-dim">{r.note ?? ""}</td>
                  <td>
                    <button type="button" className="lk-btn" aria-label={`Remove rule ${i + 1}`} onClick={() => void rules.remove(i).then(setMsg)}>
                      remove
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="ex-line">
        <button type="button" className="lk-btn" aria-expanded={shown} onClick={() => setShown(!shown)}>
          {shown ? "hide the text" : "show as text"}
        </button>
      </p>
      {shown && <textarea className="ru-text" readOnly rows={Math.min(12, rules.list.length + 3)} value={exportText(rules.list, rules.vin)} aria-label="The rules as text" />}
    </div>
  );
}
