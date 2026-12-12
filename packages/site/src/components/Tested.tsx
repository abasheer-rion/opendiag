import { useMemo, useRef } from "react";
import testedMd from "../../../../docs/tested.md?raw";
import { isYes, parseTested, summarize } from "../lib/tested.ts";
import { CountUp } from "./CountUp.tsx";
import { vars } from "./demo/vars.ts";
import { useInView } from "../lib/hooks.ts";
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
  const table = useRef<HTMLTableElement>(null);
  const seen = useInView(table, { rootMargin: "0px 0px -10% 0px" });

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
            <dd className="no"><CountUp to={s.adapter} /> of <CountUp to={s.total} /></dd>
          </div>
          <div>
            <dt>Real car</dt>
            <dd className="no"><CountUp to={s.car} /> of <CountUp to={s.total} /></dd>
          </div>
          <div>
            <dt>Simulator</dt>
            <dd><CountUp to={s.simulator} /> of <CountUp to={s.total} /></dd>
          </div>
        </dl>
        <p className="legend">U unit tests, S simulator, A real adapter, C real car.</p>
        <div className="tbl-wrap">
          <table className="tbl tested" ref={table} data-seen={seen}>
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
              {rows.map((r, i) => (
                <tr key={r.capability} style={vars({ "--i": Math.min(i, 14) })}>
                  <th scope="row">
                    {r.capability}
                    <span className="segs" aria-hidden="true">
                      {[r.unit, r.simulator, r.adapter, r.car].map((v, k) => (
                        <i key={k} className={isYes(v) ? "seg on" : "seg"} />
                      ))}
                    </span>
                  </th>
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
