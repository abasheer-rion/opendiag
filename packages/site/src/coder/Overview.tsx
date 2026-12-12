import { Badge, Button, Select } from "@opendiag/ui";
import { chassis } from "virtual:opendiag-data";
import { DEFAULT_CODE } from "../lib/carphoto.ts";
import { yearsLabel } from "../lib/cars.ts";
import type { Backup } from "./backups.ts";
import { CarPhoto } from "./CarPhoto.tsx";
import { FEATURES, searchFeatures } from "./catalogue.ts";
import { storedFaults } from "./faults.ts";
import { useOnline } from "./Status.tsx";
import { Term } from "./Term.tsx";
import type { ShownCar } from "./vin.ts";

const CARS = [...chassis].sort((a, b) => a.code.localeCompare(b.code)).map((c) => [c.code, `${c.code} · ${c.models.join(", ")} · ${yearsLabel(c.years)}`] as const);

export function Overview({ lastBackup, car, onPick }: { lastBackup: Backup | undefined; car: ShownCar; onPick: (code: string) => void }) {
  const online = useOnline();
  const counts = [
    ["Can change", searchFeatures("change", "", FEATURES).length],
    ["Read only", searchFeatures("read", "", FEATURES).length],
    ["Not offered", searchFeatures("none", "", FEATURES).length],
    ["Stored faults", storedFaults()],
  ] as const;
  const rows = [
    ["simulated", "Simulated car", "Running in this page"],
    ["internet", "Internet", online ? "Online" : "Offline"],
    ["cable", "Cable (ENET)", "Mac app only"],
  ] as const;
  const models = chassis.find((c) => c.code === car.code)?.models ?? [];
  return (
    <div className="coder-over">
      <section className="coder-hero" aria-label="Your car">
        <div className="coder-pick"><Select label="Car" value={car.code} onChange={onPick} options={CARS} /></div>
        <CarPhoto key={car.code} code={car.code} models={models} />
        <div>
          <h2>{car.name}</h2>
          <p className="coder-vin">{car.vin ? <><Term id="vin">VIN</Term> {car.vin}</> : <><Term id="vin">VIN</Term> not read</>}</p>
          <p><strong><Term id="car">Not connected</Term></strong> <Badge tone="accent">Simulated</Badge></p>
        </div>
        <div className="coder-links">
          <Button size="sm" href="#engine">Faults</Button>
          <Button size="sm" href="#lighting">Lighting</Button>
          <Button size="sm" href="#service">Service</Button>
          <Button size="sm" href="#documents">Documents</Button>
          <Button size="sm" href="#backups">Backups</Button>
        </div>
      </section>
      {car.code !== DEFAULT_CODE && <p className="ui-label">The coder features are modelled on the F30.</p>}
      <dl className="coder-list">
        {rows.map(([id, name, state]) => (
          <div className="coder-row" key={id}>
            <dt className="coder-name"><Term id={id}>{name}</Term></dt>
            <dd>{state}</dd>
          </div>
        ))}
      </dl>
      <dl className="coder-counts">
        {counts.map(([name, n]) => (
          <div key={name}><dt>{name}</dt><dd>{n}</dd></div>
        ))}
        <div className="wide"><dt><Term id="backup">Last backup</Term></dt><dd>{lastBackup ? new Date(lastBackup.created).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "None yet"}</dd></div>
      </dl>
      <p className="ui-label">Counts and faults are from the simulated car. Nothing has been tried on a real car.</p>
    </div>
  );
}
