import { Button, Select } from "@opendiag/ui";
import { chassis } from "virtual:opendiag-data";
import { DEFAULT_CODE } from "../../lib/carphoto.ts";
import { CarPhoto } from "./CarPhoto.tsx";
import type { ScanRecord } from "../car/index.ts";
import { LastScan } from "../scan/FromScan.tsx";
import { Recalls } from "./Recalls.tsx";
import { FUELS, TUNES, type Garage } from "./garage.ts";
import { noteRows, usePrefs } from "../settings/prefs.ts";
import { carName } from "./vin.ts";

export function Overview({ garage, last, link, onPick, onRemove }: { garage: Garage; last: ScanRecord | undefined; link: "disconnected" | "connecting" | "connected"; onPick: (id: string) => void; onRemove: () => void }) {
  const prefs = usePrefs();
  const v = garage.cars.find((c) => c.id === garage.current);
  const linked = link === "connected";
  const linkWord = <span className={`coder-link ${linked ? "on" : "off"}`}>{linked ? "Connected" : "Not connected"}</span>;
  if (!v && last) {
    return (
      <div className="coder-over">
        <header className="coder-hero">
          <h1>Your car</h1>
          <p>{linkWord}</p>
        </header>
        <LastScan record={last} />
        <div className="coder-links"><Button variant="primary" href="#connect">Register your car</Button><Button href="#demo">Try the demo</Button><Button variant="tertiary" href="#add-car">Add without connecting</Button></div>
      </div>
    );
  }
  if (!v) {
    return (
      <div className="coder-over">
        <header className="coder-hero">
          <h1>Connect your car</h1>
          <p>{linkWord}</p>
        </header>
        <p>Read its VIN through an adapter to register it.</p>
        <div className="coder-links"><Button variant="primary" href="#connect">Connect your car</Button><Button href="#demo">Try the demo</Button><Button variant="tertiary" href="#add-car">Add without connecting</Button></div>
      </div>
    );
  }
  const models = chassis.find((c) => c.code === v.code)?.models ?? [];
  const label = (list: readonly (readonly [string, string])[], id: string) => list.find(([k]) => k === id)![1];
  const details: [string, string][] = [
    ["Engine software", v.tune === "unsure" ? "Not known" : label(TUNES, v.tune)],
    ["Fuel", label(FUELS, v.fuel)],
    ...noteRows(prefs.cars[v.id]),
  ];

  return (
    <div className="coder-over">
      <div className="coder-split">
        <div className="coder-car-side">
          <CarPhoto key={v.code} code={v.code} models={models} />
        </div>
        <div className="coder-info">
          <header className="coder-hero">
            <h1>{carName(v)}</h1>
            <p>{v.code} · {linkWord}</p>
          </header>
          <div className="coder-links">
            <Button size="sm" variant="primary" href="#connect">Connect a car</Button>
            <Button size="sm" icon="report" href="#report">Export report</Button>
            <Button size="sm" variant="tertiary" href="#add-car">Add a car</Button>
            <Button size="sm" variant="tertiary" href="#demo">Try the demo</Button>
            {garage.cars.length > 1 && <Select label="Car" value={v.id} onChange={onPick} options={garage.cars.map((c) => [c.id, `${carName(c)} (${c.code})`] as const)} />}
          </div>
          {prefs.recalls ? <Recalls model={v.model} series={models} year={v.year} /> : <p className="ui-label">Recall check is off. <a href="#settings">Settings</a></p>}
          {last && <LastScan record={last} />}
          <dl className="coder-details">
            {details.map(([name, value]) => (
              <div key={name}><dt>{name}</dt><dd>{value}</dd></div>
            ))}
          </dl>
        </div>
      </div>
      {v.code !== DEFAULT_CODE && <p className="ui-label">The coder features are modelled on the F30.</p>}
      <div className="coder-over-foot">
        <span className="ui-label">{linked ? "Connected. Readings are on the Scan and Sensors pages." : "No car is connected, so nothing is being read."}</span>
        <Button size="sm" variant="tertiary" icon="trash" onClick={onRemove}>Remove this car</Button>
      </div>
    </div>
  );
}
