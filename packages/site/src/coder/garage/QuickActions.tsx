import { Tile } from "@opendiag/ui";

/** The four pages opened most, as widgets on Overview. */
export function QuickActions() {
  return (
    <nav className="coder-actions" aria-label="Quick actions">
      <Tile icon="module" label="Scan" href="#scan" />
      <Tile icon="gauge" label="Sensors" href="#sensors" />
      <Tile icon="chart" label="Log reader" href="#logs" />
      <Tile icon="report" label="Report" href="#report" />
    </nav>
  );
}
