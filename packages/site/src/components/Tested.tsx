import { useMemo } from "react";
import testedMd from "../../../../docs/tested.md?raw";
import { isYes, parseTested, summarize } from "../lib/tested.ts";
import { Info } from "./Info.tsx";

function Cell({ label, v }: { label: string; v: string }) {
  return (
    <td data-label={label} data-short={label[0] === "R" ? (label === "Real car" ? "C" : "A") : label[0]} className={isYes(v) ? "yes" : "no"}>
      {v}
    </td>
  );
}

export function Tested() {
  const rows = useMemo(() => parseTested(testedMd), []);
  const s = useMemo(() => summarize(rows), [rows]);

  return (
    <section id="tested" className="sec" aria-labelledby="tested-h">
      <div className="wrap">
        <h2 id="tested-h">
          What was really tested
          <Info label="the tested table">Simulator means our own simulator, fake adapters and recorded bytes. It is not hardware. A row turns to yes only after someone reports a real run.</Info>
        </h2>
        <dl className="stats">
          <div>
            <dt>Real adapter</dt>
            <dd className="no">{s.adapter} of {s.total}</dd>
          </div>
          <div>
            <dt>Real car</dt>
            <dd className="no">{s.car} of {s.total}</dd>
          </div>
          <div>
            <dt>Simulator</dt>
            <dd>{s.simulator} of {s.total}</dd>
          </div>
        </dl>
        <p className="legend">U unit tests, S simulator, A real adapter, C real car.</p>
        <div className="tbl-wrap">
          <table className="tbl tested">
            <caption className="sr">What was tested, by capability</caption>
            <thead>
              <tr>
                <th scope="col">Capability</th>
                <th scope="col">Unit tests</th>
                <th scope="col">Simulator</th>
                <th scope="col">Real adapter</th>
                <th scope="col">Real car</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.capability}>
                  <th scope="row">{r.capability}</th>
                  <Cell label="Unit tests" v={r.unit} />
                  <Cell label="Simulator" v={r.simulator} />
                  <Cell label="Real adapter" v={r.adapter} />
                  <Cell label="Real car" v={r.car} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
