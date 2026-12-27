import { Button, Select, Tile } from "@opendiag/ui";
import { NOT_REPORTED, odometerText } from "../scan/results.ts";
import { QuickActions } from "./QuickActions.tsx";
import { chassis } from "virtual:opendiag-data";
import { CarPhoto } from "./CarPhoto.tsx";
import type { ScanRecord } from "../car/index.ts";
import { LastScan } from "../scan/FromScan.tsx";
import { Recalls } from "./Recalls.tsx";
import { FUELS, TUNES, type Garage } from "./garage.ts";
import { noteRows, usePrefs } from "../settings/prefs.ts";
import { carName } from "./vin.ts";
import { FaultTile, ServiceTile } from "./ListTiles.tsx";
import { ownService, scanFaults } from "./glance.ts";
import { useCodeText } from "../scan/useCarState.ts";
import { useRecords } from "../records/useRecords.ts";
import { readEntry } from "../service/log.ts";

/** The code descriptions are large, so this is drawn, and they load, only when a scan read some codes. */
function ScanFaultTile({ scan, label }: { scan: ScanRecord; label: string }) {
  return <FaultTile faults={scanFaults(scan, useCodeText())} label={label} href="#engine" />;
}

export function Overview({ garage, last, scans, link, onPick, onRemove }: { garage: Garage; last: ScanRecord | undefined; scans: readonly ScanRecord[]; link: "disconnected" | "connecting" | "connected"; onPick: (id: string) => void; onRemove: () => void }) {
  const prefs = usePrefs();
  const log = useRecords("log", readEntry);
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
  const stored = last?.engine.stored;
  const fault = !last ? "No scan yet" : !stored ? NOT_REPORTED : "None stored";
  const sim = last?.simulated ? " · simulated" : "";
  const hasFaults = scanFaults(last, {}).length > 0;
  const service = ownService(v, garage.cars.length, log.items, scans);
  const notes = noteRows(prefs.cars[v.id]);
  const noteIcons = ["sliders", "chip"];

  return (
    <div className="coder-over">
      <div className="coder-bento">
        <section className="coder-over-hero" aria-label="Car">
          <header className="coder-hero">
            <h1>{carName(v)}</h1>
            <p>{v.code} · {linkWord}</p>
          </header>
          <CarPhoto key={v.code} code={v.code} models={models} />
          <div className="coder-links">
            <Button size="sm" variant="primary" icon="obd" href="#connect">Connect a car</Button>
            <Button size="sm" icon="report" href="#report">Export report</Button>
            <Button size="sm" variant="tertiary" icon="plus" href="#add-car">Add a car</Button>
            <Button size="sm" variant="tertiary" icon="play" href="#demo">Try the demo</Button>
            {garage.cars.length > 1 && <Select label="Car" value={v.id} onChange={onPick} options={garage.cars.map((c) => [c.id, `${carName(c)} (${c.code})`] as const)} />}
          </div>
        </section>
        {hasFaults ? <ScanFaultTile scan={last!} label={`Last faults${sim}`} /> : <Tile wide icon="engine" label="Last fault" href={last ? "#engine" : "#scan"}>{fault}</Tile>}
        <ServiceTile rows={service} label={service.some((r) => r.level) ? "Service · usual intervals" : "Service"} />
        <Tile icon="battery" label="12 V battery" href="#battery">Not read</Tile>
        <Tile icon="road" label="Mileage" href="#scan">{last ? `${odometerText(last, prefs.units)}${sim}` : "Not read"}</Tile>
        <Tile icon="fuel" label="Fuel">{label(FUELS, v.fuel)}</Tile>
        <Tile icon="chip" label="Engine software">{v.tune === "unsure" ? "Not known" : label(TUNES, v.tune)}</Tile>
        {notes.map(([name, value], i) => <Tile key={name} icon={noteIcons[i % 2]!} label={name} href="#settings/your-car">{value}</Tile>)}
        <Tile wide={notes.length === 0} icon="backup" label="Last backup" href="#backups">None</Tile>
        <QuickActions />
        {last && <div className="coder-bento-wide"><LastScan record={last} /></div>}
        {!prefs.recalls && <div className="coder-bento-wide"><Tile icon="megaphone" label="Recalls" href="#settings">Recall check is off</Tile></div>}
      </div>
      <div className="coder-over-foot">
        <span className="ui-label">{linked ? "Connected. Readings are on the Scan and Sensors pages." : "No car is connected, so nothing is being read."}</span>
        <Button size="sm" variant="tertiary" icon="trash" onClick={onRemove}>Remove this car</Button>
      </div>
      {/* Last on the page: the list arrives late and grows, and nothing is below it to be pushed. */}
      {prefs.recalls && <Recalls model={v.model} series={models} year={v.year} />}
    </div>
  );
}
