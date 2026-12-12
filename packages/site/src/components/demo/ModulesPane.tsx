import { DataTable, Meter, Status, type Column } from "@opendiag/ui";
import { DEMO_MODULES, moduleChip, type DemoModule } from "../../data/demo.ts";

const COLUMNS: Column<DemoModule>[] = [
  { key: "name", header: "Module", render: (m) => m.name },
  { key: "state", header: "Result", render: (m) => <Status tone={m.state === "ok" ? "ok" : m.state === "faults" ? "warn" : "neutral"} value={moduleChip(m)} /> },
];

export function ModulesPane() {
  return (
    <div className="dp-in">
      <p className="dp-head">
        {DEMO_MODULES.length} of {DEMO_MODULES.length} scanned
      </p>
      <Meter value={1} label="Scan complete" />
      <div className="dp-gap">
        <DataTable rows={[...DEMO_MODULES]} columns={COLUMNS} rowKey={(m) => m.name} initialSort={{ key: "name", dir: "asc" }} caption="Modules found in the simulated car" dense />
      </div>
    </div>
  );
}
