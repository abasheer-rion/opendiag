import { useState } from "react";
import { Button, Segmented, Select } from "@opendiag/ui";
import { chassis } from "virtual:opendiag-data";
import { CarCredit, CarImage } from "../../components/CarImage.tsx";
import { yearsLabel } from "../../lib/cars.ts";
import { chassisYears, FUELS, readVin, TUNES, type Fuel, type Tune, type Vehicle } from "./garage.ts";

const SORTED = [...chassis].sort((a, b) => a.code.localeCompare(b.code));
const OPTIONS = SORTED.map((c) => [c.code, `${c.code} · ${c.models.join(", ")} · ${yearsLabel(c.years)}`] as const);
const STEPS = ["VIN", "Model", "Setup"] as const;

export function AddCar({ onDone, onCancel, demo = false }: { onDone: (v: Vehicle) => void; onCancel: () => void; demo?: boolean }) {
  /** A demo car needs no VIN, so it starts at the model. */
  const first = demo ? 1 : 0;
  const [step, setStep] = useState(first);
  const [vinText, setVinText] = useState("");
  const [vin, setVin] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [code, setCode] = useState("F30");
  const [model, setModel] = useState("");
  const [year, setYear] = useState<number>();
  const [fuel, setFuel] = useState<Fuel>("petrol");
  const [tune, setTune] = useState<Tune>("unsure");

  const picked = SORTED.find((c) => c.code === code)!;
  const years = chassisYears(picked, new Date().getFullYear());
  const shownYear = year !== undefined && years.includes(year) ? year : years[0]!;

  const next = () => {
    if (step === 0) {
      if (vinText.trim() === "") {
        setVin(undefined);
      } else {
        const r = readVin(vinText);
        if (r.problem) return setProblem(r.problem);
        setVin(r.vin);
        if (r.year !== undefined) setYear(r.year);
      }
    }
    if (step < 2) return setStep(step + 1);
    onDone({ id: crypto.randomUUID(), code, model: model.trim(), year: shownYear, fuel, tune, ...(vin ? { vin } : {}) });
  };

  return (
    <form className="coder-add" onSubmit={(e) => { e.preventDefault(); next(); }}>
      <ol className="coder-add-steps" aria-label="Steps">
        {STEPS.map((s, i) => demo && i === 0 ? null : <li key={s} className={i <= step ? "on" : ""} aria-current={i === step ? "step" : undefined}>{s}</li>)}
      </ol>
      <div className="coder-add-body" key={step}>
        {step === 0 && (
          <>
            <h1>Add your car</h1>
            <label>
              <span>VIN (optional)</span>
              <input className="ui-input" value={vinText} autoFocus autoComplete="off" spellCheck={false} maxLength={20} placeholder="17 characters" onChange={(e) => { setVinText(e.target.value.toUpperCase()); setProblem(undefined); }} />
            </label>
            {problem ? <p className="coder-add-problem" role="alert">{problem}</p> : <p className="ui-label">Stays in this browser. A car added by hand cannot be registered; <a href="#connect">connect it</a> instead.</p>}
          </>
        )}
        {step === 1 && (
          <>
            <h1>{demo ? "Pick a demo car" : "Which model?"}</h1>
            <CarImage code={code} models={picked.models} faceRight />
            <CarCredit code={code} faceRight />
            <Select label="Chassis" value={code} onChange={setCode} options={OPTIONS} />
            <label>
              <span>Badge on the car</span>
              <input className="ui-input" value={model} autoFocus required maxLength={20} placeholder="320i" onChange={(e) => setModel(e.target.value)} />
            </label>
            <Select label="Year" value={String(shownYear)} onChange={(v) => setYear(Number(v))} options={years.map((y) => [String(y), String(y)] as const)} />
          </>
        )}
        {step === 2 && (
          <>
            <h1>How is it set up?</h1>
            <div><span>Fuel</span><Segmented label="Fuel" value={fuel} onChange={setFuel} options={FUELS} /></div>
            <div><span>Engine software</span><Segmented label="Engine software" value={tune} onChange={setTune} options={TUNES} /></div>
          </>
        )}
      </div>
      <div className="coder-add-foot">
        <Button variant="tertiary" onClick={step === first ? onCancel : () => setStep(step - 1)}>{step === first ? "Cancel" : "Back"}</Button>
        <Button variant="primary" type="submit" disabled={step === 1 && model.trim() === ""}>{step === 2 ? (demo ? "Start demo" : "Add car") : step === 0 && vinText.trim() === "" ? "Skip" : "Next"}</Button>
      </div>
    </form>
  );
}
