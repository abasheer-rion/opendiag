// Logging a service, one question at a time: what, when, mileage.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Dialog, Select } from "@opendiag/ui";
import { checkEntry, type LogEntry } from "./log.ts";
import { estimateMileage, type Reading } from "./estimate.ts";
import { convert, unitName, type Units } from "../settings/units.ts";
import { isDate, localDate, newId, type Doc } from "../records/vault.ts";
import "./service.css";

const CHOICES = ["Oil change", "Brakes", "Tyres", "Battery", "Spark plugs", "Filters", "Inspection"] as const;
const OTHER = "Other";
const TITLES = ["What service?", "When?", "Mileage?"] as const;
/** The next step's button appears under the finger: a second click or Enter this soon was meant for the last one. */
const SETTLE_MS = 400;

export function LogDialog({ units, docs, readings, onSave, onClose }: {
  units: Units;
  docs: readonly Doc[];
  readings: readonly Reading[];
  /** False when it did not save. */
  onSave: (entry: LogEntry) => Promise<boolean>;
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);
  const [back, setBack] = useState(false);
  const [choice, setChoice] = useState("");
  const [other, setOther] = useState("");
  const [date, setDate] = useState(() => localDate());
  /** Null until the reader types: the field shows the suggestion, which follows the date. */
  const [typed, setTyped] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [cost, setCost] = useState("");
  const [note, setNote] = useState("");
  const [docId, setDocId] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const otherInput = useRef<HTMLInputElement>(null);
  const arrived = useRef(-Infinity);

  // After the dialog's own focus handling, so it still remembers the button that opened it.
  useEffect(() => {
    const root = body.current;
    (root?.querySelector<HTMLElement>("[data-focus]") ?? root?.querySelector<HTMLElement>("input, button"))?.focus();
  }, [step]);
  const isOther = choice === OTHER;
  useEffect(() => {
    if (isOther && step === 0) otherInput.current?.focus();
  }, [isOther, step]);

  const go = (to: number) => {
    setError("");
    arrived.current = performance.now();
    setBack(to < step);
    setStep(to);
  };
  const settling = () => performance.now() - arrived.current < SETTLE_MS;
  const what = isOther ? other.trim() : choice;
  const suggestion = estimateMileage(readings, date);
  const prefill = suggestion.kind === "none" ? "" : String(convert(suggestion.km, "km", units).value);
  const km = typed ?? prefill;
  const hint =
    typed !== null || suggestion.kind === "none"
      ? km ? "" : "Only saved if you type it. Leave empty to skip."
      : suggestion.kind === "estimate" ? "Estimated, change it if it's off" : "Your last reading, change it if it's off";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (settling()) return;
    if (step === 0) return void (what && go(1));
    if (step === 1) return isDate(date) ? go(2) : setError("Pick a date.");
    if (saving) return;
    const r = checkEntry({ what, date, km, cost, note, docId }, newId(), units);
    if ("error" in r) {
      if (r.error.startsWith("Cost")) setMore(true);
      return setError(r.error);
    }
    setError("");
    setSaving(true);
    // A suggestion saved untouched is marked, so it is not taken for a reading next time.
    const guessed = typed === null && r.entry.km !== undefined;
    if (await onSave(guessed ? { ...r.entry, kmGuess: true } : r.entry)) return onClose();
    setSaving(false);
  };

  return (
    <Dialog open onClose={onClose} title={TITLES[step]} width={440}>
      <div ref={body} className="coder-svc">
        <div className="coder-svc-dots" role="img" aria-label={`Step ${step + 1} of 3`}>
          {TITLES.map((t, i) => <span key={t} className={i <= step ? "on" : ""} />)}
        </div>
        {/* noValidate: the message below says what is wrong. */}
        <form noValidate onSubmit={(e) => void submit(e)} onKeyDown={(e) => { if (e.key === "Enter" && e.repeat) e.preventDefault(); }}>
          <div className={back ? "coder-svc-stage back" : "coder-svc-stage"} key={step}>
            {step === 0 && (
              <>
                <div className="coder-svc-choices" role="group" aria-label={TITLES[0]}>
                  {[...CHOICES, OTHER].map((c) => (
                    <button key={c} type="button" className="coder-svc-choice" aria-pressed={c === choice} data-focus={c === choice && !isOther ? "" : undefined}
                      onClick={() => {
                        setChoice(c);
                        if (c !== OTHER) go(1);
                      }}>{c}</button>
                  ))}
                </div>
                {isOther && (
                  <input ref={otherInput} className="ui-input" aria-label="What was done" placeholder="What was done" maxLength={120} value={other} onChange={(e) => setOther(e.target.value)} />
                )}
              </>
            )}
            {step === 1 && (
              <input className="ui-input" type="date" aria-label="Date" data-focus="" value={date} onChange={(e) => setDate(e.target.value)} />
            )}
            {step === 2 && (
              <>
                <label className="coder-svc-km">
                  <input className="ui-input" inputMode="numeric" data-focus="" aria-label={`Mileage (${unitName("km", units)})`} aria-describedby="coder-svc-hint"
                    placeholder={units.distance === "mi" ? "e.g. 60,000" : "e.g. 100,000"} value={km} onChange={(e) => setTyped(e.target.value)} />
                  <span aria-hidden>{unitName("km", units)}</span>
                </label>
                <p className="coder-svc-hint" id="coder-svc-hint">{hint}</p>
              </>
            )}
          </div>
          <div className="coder-svc-foot">
            <Button variant="tertiary" onClick={() => { if (settling()) return; if (step === 0) onClose(); else go(step - 1); }}>{step === 0 ? "Cancel" : "Back"}</Button>
            {(step > 0 || isOther) && <Button type="submit" variant="primary" disabled={(step === 0 && !what) || saving}>{step === 2 ? "Save" : "Continue"}</Button>}
          </div>
          <p className="coder-svc-error" role="alert">{error}</p>
          {step === 2 && (
            <>
              <Button variant="tertiary" className="coder-svc-more" aria-expanded={more} onClick={() => setMore(!more)}>Add cost or note</Button>
              {more && (
                <div className="coder-svc-extra">
                  <label><span>Cost</span><input className="ui-input" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></label>
                  <label><span>Note</span><input className="ui-input" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
                  {docs.length > 0 && (
                    <div><span>File</span><Select label="Vault file" value={docId} onChange={setDocId} options={[["", "None"], ...docs.map((d) => [d.id, d.title] as const)]} /></div>
                  )}
                </div>
              )}
            </>
          )}
        </form>
      </div>
    </Dialog>
  );
}
