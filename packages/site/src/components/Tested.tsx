import { useMemo, useState } from "react";
import { Badge, DataTable, FilterBar, Grid, Panel, SearchInput, Stat, type Column } from "@opendiag/ui";
import testedMd from "../../../../docs/tested.md?raw";
import { isYes, parseTested, summarize, type TestedRow } from "../lib/tested.ts";
import { Block } from "./Block.tsx";
import { Count } from "./Count.tsx";
import { Info } from "./Info.tsx";

const Cell = ({ v }: { v: string }) => <Badge tone={isYes(v) ? "accent" : "neutral"}>{v}</Badge>;

const COLUMNS: Column<TestedRow>[] = [
  { key: "capability", header: "Capability", render: (r) => <span className="strong">{r.capability}</span> },
  { key: "unit", header: "Unit tests", render: (r) => <Cell v={r.unit} /> },
  { key: "simulator", header: "Simulator", render: (r) => <Cell v={r.simulator} /> },
  { key: "adapter", header: "Real adapter", render: (r) => <Cell v={r.adapter} /> },
  { key: "car", header: "Real car", render: (r) => <Cell v={r.car} /> },
];

export function Tested() {
  const rows = useMemo(() => parseTested(testedMd), []);
  const s = useMemo(() => summarize(rows), [rows]);
  const [q, setQ] = useState("");
  const shown = useMemo(() => rows.filter((r) => r.capability.toLowerCase().includes(q.trim().toLowerCase())), [rows, q]);

  return (
    <Block
      id="tested"
      title="What was tested"
      info={<Info label="the tested table">Simulator means our own fakes, not hardware. A row turns yes only after a real run is reported.</Info>}
    >
      <div className="rv">
        <Grid cols={3}>
          <Panel>
            <Stat label="Real adapter" value={<><Count to={s.adapter} /> of <Count to={s.total} /></>} />
          </Panel>
          <Panel>
            <Stat label="Real car" value={<><Count to={s.car} /> of <Count to={s.total} /></>} />
          </Panel>
          <Panel>
            <Stat label="Simulator" value={<><Count to={s.simulator} /> of <Count to={s.total} /></>} />
          </Panel>
        </Grid>
      </div>
      <div className="rv panel-flat tbl-gap">
        <FilterBar right={<span className="ui-label" role="status">{shown.length} of {rows.length}</span>} count={q ? 1 : 0} onReset={() => setQ("")}>
          <SearchInput value={q} onChange={setQ} placeholder="Find" />
        </FilterBar>
        <DataTable rows={shown} columns={COLUMNS} rowKey={(r) => r.capability} initialSort={{ key: "capability", dir: "asc" }} caption="What was tested, by capability" empty="Nothing matches." />
      </div>
      <p className="rv note">Nothing tried on a real car yet.</p>
    </Block>
  );
}
