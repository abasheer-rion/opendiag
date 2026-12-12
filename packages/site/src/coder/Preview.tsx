import { useEffect, useState } from "react";
import { Badge, Button, Panel, Vx } from "@opendiag/ui";
import type { Values } from "./catalogue.ts";

type Act = "unlock" | "brake" | "blink";

/** A drawing of the car's front and rear that follows the chosen settings, changed or not. */
export function Preview({ values }: { values: Values }) {
  const [act, setAct] = useState<{ kind: Act; n: number }>();
  useEffect(() => {
    if (!act) return;
    const t = window.setTimeout(() => setAct(undefined), 3200);
    return () => window.clearTimeout(t);
  }, [act]);
  const run = (kind: Act) => setAct((a) => ({ kind, n: (a?.n ?? 0) + 1 }));

  const on = (id: string) => values[id] === 1;
  const drl = on("drl") ? 0.15 + (0.85 * (values["drl-brightness"] ?? 0)) / 100 : 0;
  const brake = values["brake-force"] ?? 0;
  const blinks = act?.kind === "blink" ? (values["blink-count"] ?? 3) : act?.kind === "unlock" && on("lock-flash") ? 2 : 0;
  const cls = [
    "pv",
    act?.kind === "unlock" && on("welcome") ? "welcome" : "",
    act?.kind === "brake" ? "braking" : "",
    act?.kind === "brake" && brake === 1 ? "bigger" : "",
    act?.kind === "brake" && brake === 2 ? "flashing" : "",
    blinks ? "blinking" : "",
  ].filter(Boolean).join(" ");
  const summary = `Daytime lights ${drl ? `at ${values["drl-brightness"]} percent` : "off"}.`;

  return (
    <Panel title="Preview" actions={<Badge>Simulated</Badge>}>
      <Vx key={act?.n ?? 0} className={cls} vars={{ "--drl": drl.toFixed(2), "--blinks": blinks }}>
        <figure>
          <svg viewBox="0 0 320 150" role="img" aria-label={`Front of the car. ${summary}`}>
            <path className="pv-body" d="M30 128V82l22-12 34-44q6-8 18-8h112q12 0 18 8l34 44 22 12v46z" />
            <path className="pv-glass" d="M92 32h136l28 38H64z" />
            <path className="pv-grille" d="M122 86h34v24h-34zM164 86h34v24h-34z" />
            {[62, 92, 228, 258].map((x) => (
              <g key={x}>
                <circle className="pv-lens" cx={x} cy="96" r="12" />
                <circle className="pv-ring" cx={x} cy="96" r="12" />
              </g>
            ))}
            <rect className="pv-ind" x="36" y="90" width="9" height="14" rx="3" />
            <rect className="pv-ind" x="275" y="90" width="9" height="14" rx="3" />
            <rect className="pv-fog" x="54" y="115" width="30" height="7" rx="3" />
            <rect className="pv-fog" x="236" y="115" width="30" height="7" rx="3" />
          </svg>
          <figcaption>Front</figcaption>
        </figure>
        <figure>
          <svg viewBox="0 0 320 150" role="img" aria-label="Rear of the car">
            <path className="pv-body" d="M30 128V76l22-10 34-40q6-8 18-8h112q12 0 18 8l34 40 22 10v52z" />
            <path className="pv-glass" d="M96 30h128l26 34H70z" />
            <rect className="pv-grille" x="130" y="88" width="60" height="22" rx="3" />
            <rect className="pv-tail" x="38" y="82" width="62" height="18" rx="5" />
            <rect className="pv-tail" x="220" y="82" width="62" height="18" rx="5" />
            <rect className="pv-extra" x="38" y="104" width="62" height="9" rx="4" />
            <rect className="pv-extra" x="220" y="104" width="62" height="9" rx="4" />
            <rect className="pv-tail" x="140" y="34" width="40" height="5" rx="2" />
            <rect className="pv-ind" x="38" y="72" width="28" height="7" rx="3" />
            <rect className="pv-ind" x="254" y="72" width="28" height="7" rx="3" />
          </svg>
          <figcaption>Rear</figcaption>
        </figure>
      </Vx>
      <div className="pv-buttons">
        <Button size="sm" icon="lock" onClick={() => run("unlock")}>Unlock</Button>
        <Button size="sm" icon="alert" onClick={() => run("brake")}>Brake hard</Button>
        <Button size="sm" icon="arrowRight" onClick={() => run("blink")}>Tap indicator</Button>
      </div>
    </Panel>
  );
}
