import { useMemo, useState } from "react";
import { Button, DataTable, FilterBar, FilterChip, SearchInput, Status, Stat, Grid, Panel, type Column, type StatusTone } from "@opendiag/ui";
import { chassis, modules } from "virtual:opendiag-data";
import { confidenceLabel, confidenceSummary, filterCars, yearsLabel, type Chassis } from "../lib/cars.ts";
import { Block } from "./Block.tsx";
import { CarImage } from "./CarImage.tsx";
import { Count } from "./Count.tsx";
import { Info } from "./Info.tsx";

const PREVIEW = 10;
const LEVELS = ["high", "medium", "low"] as const;
const RANK: Record<string, number> = { high: 3, medium: 2, low: 1 };
const TONE: Record<string, StatusTone> = { high: "info", medium: "neutral", low: "warn" };

export function Confidence({ level }: { level: string }) {
  return <Status tone={TONE[level] ?? "neutral"} value={confidenceLabel(level)} />;
}

const COLUMNS: Column<Chassis>[] = [
  { key: "photo", header: "Photo", render: (c) => <CarImage code={c.code} models={c.models} thumb /> },
  { key: "code", header: "Code", sort: (c) => c.code, render: (c) => <span className="ui-mono strong">{c.code}</span> },
  { key: "models", header: "Models", sort: (c) => c.models[0], render: (c) => c.models.join(", ") },
  { key: "years", header: "Years", sort: (c) => c.years.from, render: (c) => yearsLabel(c.years) },
  { key: "engines", header: "Engines", render: (c) => c.engineFamilies.join(" ") || "-" },
  { key: "conf", header: "Confidence", sort: (c) => RANK[c.confidence] ?? 0, render: (c) => <Confidence level={c.confidence} /> },
];

export function Cars() {
  const [q, setQ] = useState("");
  const [levels, setLevels] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const rows = useMemo(() => filterCars(chassis, q).filter((c) => levels.length === 0 || levels.includes(c.confidence)), [q, levels]);
  const filtering = q.trim() !== "" || levels.length > 0;
  const shown = filtering || all ? rows : rows.slice(0, PREVIEW);
  const toggle = (l: string) => setLevels((a) => (a.includes(l) ? a.filter((x) => x !== l) : [...a, l]));

  return (
    <Block
      id="cars"
      title="Cars"
      info={<Info label="the car list">Community sources, restated in our words. Confidence is how sure we are of the data. Nothing is checked on a real car.</Info>}
    >
      <div className="rv">
        <Grid cols={3}>
          <Panel>
            <Stat label="Chassis" value={<Count to={chassis.length} />} sub={`${confidenceSummary(chassis)} confidence`} />
          </Panel>
          <Panel>
            <Stat label="Modules" value={<Count to={modules.length} />} sub={`${confidenceSummary(modules)} confidence`} />
          </Panel>
          <Panel>
            <Stat label="Real car" value={<Count to={0} />} />
          </Panel>
        </Grid>
      </div>
      <div className="rv panel-flat tbl-gap cars-tbl">
        <FilterBar
          count={(q.trim() ? 1 : 0) + levels.length}
          onReset={() => {
            setQ("");
            setLevels([]);
          }}
          right={
            <span className="ui-label" role="status">
              {rows.length} of {chassis.length}
            </span>
          }
        >
          <SearchInput value={q} onChange={setQ} placeholder="Find a car" />
          {LEVELS.map((l) => (
            <FilterChip key={l} label={`${confidenceLabel(l)} confidence`} active={levels.includes(l)} onClick={() => toggle(l)} onRemove={() => toggle(l)} />
          ))}
        </FilterBar>
        <DataTable rows={shown} columns={COLUMNS} rowKey={(c) => c.code} initialSort={{ key: "code", dir: "asc" }} caption="BMW chassis codes" empty="No match." />
      </div>
      {!filtering && rows.length > PREVIEW && (
        <div className="rv more">
          <Button variant="secondary" size="sm" iconRight={all ? "arrowUp" : "arrowDown"} onClick={() => setAll((a) => !a)}>
            {all ? "Show fewer" : `Show all ${rows.length}`}
          </Button>
        </div>
      )}
    </Block>
  );
}
