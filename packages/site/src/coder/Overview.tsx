import { Badge, Button } from "@opendiag/ui";
import type { Backup } from "./backups.ts";
import { FEATURES, searchFeatures } from "./catalogue.ts";
import { storedFaults } from "./faults.ts";
import { useOnline } from "./Status.tsx";
import { Term } from "./Term.tsx";

function CarDrawing() {
  return (
    <svg className="coder-car-art" viewBox="0 0 120 48" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 36H8c-3 0-4-1.5-4-4v-5c0-3 2-4 6-5l19-3 14-9c2-1.3 4-2 7-2h19c4 0 7 1 10 3.500L91 20l18 3c5 1 7 3 7 6v3c0 3-1.5 4-4 4h-8M37 36h46" />
      <path d="M38 19 48 12c1.500-1 3-1.500 5-1.500h8V19zM68 10.500h4c3 0 5 .8 7 2.500l7 6H68z" />
      <circle cx="27" cy="36" r="8" />
      <circle cx="93" cy="36" r="8" />
    </svg>
  );
}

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
        <CarDrawing />
        <div>
          <h2>2017 BMW F30 320i</h2>
          <p><strong><Term id="car">Not connected</Term></strong> <Badge tone="accent">Simulated</Badge></p>
        </div>
        <div className="coder-links">
          <Button size="sm" href="#engine">Faults</Button>
          <Button size="sm" href="#lighting">Lighting</Button>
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
