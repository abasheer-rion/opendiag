import { Badge, Button } from "@opendiag/ui";
import type { Backup } from "./backups.ts";
import { CarPhoto } from "./CarPhoto.tsx";
import { FEATURES, searchFeatures } from "./catalogue.ts";
import { storedFaults } from "./faults.ts";
import { useOnline } from "./Status.tsx";
import { Term } from "./Term.tsx";
import { SIM_CAR, SIM_VIN } from "./vin.ts";

export function Overview({ lastBackup }: { lastBackup: Backup | undefined }) {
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
  return (
    <div className="coder-over">
      <section className="coder-hero" aria-label="Your car">
        <CarPhoto />
        <div>
          <h2>{SIM_CAR}</h2>
          <p className="coder-vin"><Term id="vin">VIN</Term> {SIM_VIN}</p>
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
