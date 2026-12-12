import { useId, useMemo, useState } from "react";
import { chassis, modules } from "virtual:opendiag-data";
import { confidenceLabel, confidenceSummary, filterCars, yearsLabel } from "../lib/cars.ts";
import { CountUp } from "./CountUp.tsx";
import { vars } from "./demo/vars.ts";
import { Info } from "./Info.tsx";

const PREVIEW = 10;
/** Only the first rows animate, so a long list stays cheap. */
const ANIMATED = 30;

export function Confidence({ level }: { level: string }) {
  return (
    <span className={`conf c-${level}`}>
      <span className="dot" aria-hidden="true" />
      {confidenceLabel(level)}
    </span>
  );
}

export function Cars() {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const rows = useMemo(() => filterCars(chassis, q), [q]);
  const searching = q.trim() !== "";
  const shown = searching || all ? rows : rows.slice(0, PREVIEW);
  const inputId = useId();

  return (
    <section id="cars" className="sec" aria-labelledby="cars-h">
      <div className="wrap">
        <h2 id="cars-h">
          Supported cars
          <Info label="the car list">Chassis codes come from community sources, restated in our own words. Confidence shows how sure we are. None of it has been checked on a real car.</Info>
        </h2>
        <p className="sec-sub">
          BMW first. <CountUp to={chassis.length} /> chassis ({confidenceSummary(chassis)} confidence) and <CountUp to={modules.length} /> known modules ({confidenceSummary(modules)}).
        </p>
        <div className="search">
          <label htmlFor={inputId}>Find a car</label>
          <input id={inputId} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="F30, 3 Series, B48" autoComplete="off" spellCheck={false} />
          <span className="count" role="status">
            {rows.length} of {chassis.length}
          </span>
        </div>
        <div className="tbl-wrap">
          <table className="tbl cars">
            <caption className="sr">BMW chassis codes</caption>
            <thead>
              <tr>
                <th scope="col">Code</th>
                <th scope="col">Models</th>
                <th scope="col">Years</th>
                <th scope="col">Engines</th>
                <th scope="col">Confidence</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c, i) => (
                <tr key={i < ANIMATED ? `${q}|${c.code}` : c.code} className={i < ANIMATED ? "enter" : undefined} style={i < ANIMATED ? vars({ "--i": Math.min(i, 12) }) : undefined}>
                  <th scope="row" className="code">{c.code}</th>
                  <td data-label="Models">{c.models.join(", ")}</td>
                  <td data-label="Years">{yearsLabel(c.years)}</td>
                  <td data-label="Engines">{c.engineFamilies.join(" ") || "-"}</td>
                  <td data-label="Confidence">
                    <Confidence level={c.confidence} />
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr className="none">
                  <td colSpan={5}>No match. Try a chassis code like F30 or a model name.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {!searching && rows.length > PREVIEW && (
          <button type="button" className="btn small ghost more" aria-expanded={all} onClick={() => setAll((a) => !a)}>
            {all ? "Show fewer" : `Show all ${rows.length}`}
          </button>
        )}
      </div>
    </section>
  );
}
