import { useMemo, useRef, useState } from "react";
import { Grid, LineChart, Panel, Sparkline, Stat, Status, Value, type Pt } from "@opendiag/ui";
import { useFrameLoop } from "../../lib/hooks.ts";
import { GAUGES, makeSim, type Reading } from "../../lib/sim.ts";

const SEED = 30;
const START_S = 30;
const STEP_S = 0.25;
const KEEP = 120;
const SPARK = 40;

type Buf = Record<keyof Reading, Pt[]>;

function seed(sim: (t: number) => Reading): Buf {
  const b: Buf = { rpm: [], coolant: [], volts: [] };
  for (let i = KEEP - 1; i >= 0; i--) {
    const t = START_S - i * STEP_S;
    const r = sim(t);
    for (const g of GAUGES) b[g.key].push([t, r[g.key]]);
  }
  return b;
}

const round = (v: number) => String(Math.round(v));

/** Three readings with small trend lines and one chart, all from a seeded simulation. The loop stops off screen, in a hidden tab, and under reduced motion. */
export function LivePane({ active }: { active: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const sim = useMemo(() => makeSim(SEED), []);
  const [buf, setBuf] = useState<Buf>(() => seed(sim));
  const lastT = useRef(START_S);

  const running = useFrameLoop(
    root,
    (_dt, total) => {
      const t = START_S + total / 1000;
      if (t - lastT.current < STEP_S) return;
      lastT.current = t;
      const r = sim(t);
      setBuf((b) => {
        const n = { ...b };
        for (const g of GAUGES) n[g.key] = [...b[g.key], [t, r[g.key]] as Pt].slice(-KEEP);
        return n;
      });
    },
    active,
  );

  return (
    <div className="dp-in" ref={root}>
      <p className="dp-head">
        <Status tone="info" value={running ? "Live, simulated values" : "Simulated values, paused"} />
      </p>
      <Grid cols={3}>
        {GAUGES.map((g, i) => {
          const pts = buf[g.key];
          const last = pts[pts.length - 1]?.[1] ?? null;
          return (
            <Panel key={g.key}>
              <Stat size="sm" label={g.label} value={<Value value={last} unit={g.unit} digits={g.digits} />} sub={<Sparkline values={pts.slice(-SPARK)} width={120} index={i} />} />
            </Panel>
          );
        })}
      </Grid>
      <div className="dp-gap">
        <Panel title="Engine speed">
          <LineChart series={[{ name: "Engine speed (rpm)", points: buf.rpm }]} height={180} format={round} label="Simulated engine speed over the last 30 seconds" yMin={0} />
        </Panel>
      </div>
    </div>
  );
}
