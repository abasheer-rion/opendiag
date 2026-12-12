import { DataTable, Status, type Column } from "@opendiag/ui";
import { ADAPTERS, type Adapter } from "../data/content.ts";
import { Block } from "./Block.tsx";
import { Info } from "./Info.tsx";

const COLUMNS: Column<Adapter>[] = [
  { key: "name", header: "Adapter", render: (a) => <span className="strong">{a.name}</span> },
  { key: "status", header: "Tried", render: (a) => <Status tone="warn" value={a.status} /> },
  { key: "info", header: <span className="sr-only">About this adapter</span>, align: "right", render: (a) => <Info label={a.name}>{a.info}</Info> },
];

export function Adapters() {
  return (
    <Block id="adapters" title="Adapters">
      <div className="rv panel-flat">
        <DataTable rows={[...ADAPTERS]} columns={COLUMNS} rowKey={(a) => a.name} initialSort={{ key: "name", dir: "asc" }} caption="Supported adapter kinds" />
      </div>
    </Block>
  );
}
