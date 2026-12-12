// The live gallery: every part of the library on one page.
// Content only. Put it inside a Shell (or a bare page) at a route such as /ui.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button, ButtonGroup, IconButton } from "./buttons";
import { LineChart, Sparkline, BarChart, Legend, seriesClass, type Series } from "./charts";
import { RANGES, type RangeKey } from "./chart-math";
import { FilterBar, FilterChip, Separator, useFilters } from "./filters";
import { fmt } from "./format";
import { DIAGNOSTIC_ICONS, ICON_NAMES, Icon } from "./icons";
import { Checkbox, Input, SearchInput, Segmented, Select, Tabs, Toggle } from "./inputs";
import { Badge, Divider, EmptyState, Grid, KeyValues, Meter, PageHeader, Panel, Section, SettingsRow, ShareBar, Skeleton, Stat, Status } from "./layout";
import { Animate, CountUp, RollingNumber, staggerDelay } from "./motion";
import { Dialog, Menu, toast, Toaster, Tooltip } from "./overlays";
import { DataTable, type Column } from "./table";
import { Delta, Heading, Kbd, Label, Text, Value } from "./text";
import { getTheme, setTheme, type Theme } from "./theme";

interface Fault { code: string; module: string; severity: "alert" | "warn" | "info"; count: number; delta: number }
const FAULTS: Fault[] = [
  { code: "P0300", module: "Engine", severity: "alert", count: 12, delta: 3 },
  { code: "P0171", module: "Engine", severity: "warn", count: 4, delta: 0 },
  { code: "C1234", module: "Brakes", severity: "info", count: 1, delta: -2 },
  { code: "B1000", module: "Body", severity: "warn", count: 7, delta: 1 },
];

/** Deterministic simulated readings so the gallery looks the same every time. Labelled as simulated on the page. */
function simulated(n: number, base: number, amp: number, phase: number): [number, number][] {
  return Array.from({ length: n }, (_, i) => [i, +(base + amp * Math.sin(i / 6 + phase) + amp * 0.25 * Math.sin(i / 1.7 + phase)).toFixed(1)] as [number, number]);
}

const SECTIONS = ["Tokens", "Text", "Buttons", "Inputs", "Filters and table", "Panels", "Status", "Overlays", "Motion", "Charts", "Icons", "Frame"] as const;
const slug = (s: string) => `gal-${s.toLowerCase().replace(/[^a-z]+/g, "-")}`;

function Item({ title, children, col }: { title: (typeof SECTIONS)[number]; children: ReactNode; col?: boolean }) {
  return (
    <section className="ui-gal-item" id={slug(title)}>
      <h2>{title}</h2>
      <div className={`ui-gal-demo ${col ? "col" : ""}`.trim()}>{children}</div>
    </section>
  );
}

const COLOURS = ["bg", "canvas", "surface", "hover", "border", "text", "text-2", "muted", "accent", "warn", "alert", "info"] as const;

export function UIGallery() {
  const [theme, setT] = useState<Theme>(getTheme());
  const [seg, setSeg] = useState("one");
  const [tog, setTog] = useState(true);
  const [chk, setChk] = useState(true);
  const [sel, setSel] = useState("a");
  const [tab, setTab] = useState<RangeKey>("All");
  const [text, setText] = useState("");
  const [dlg, setDlg] = useState(false);
  const [rpm, setRpm] = useState(2450);
  const [n, setN] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setRpm((r) => Math.round(r + (Math.random() - 0.5) * 200)), 1200);
    return () => window.clearInterval(id);
  }, []);

  const rpmSeries: Series[] = useMemo(() => [{ name: "Engine speed (rpm)", points: simulated(120, 2400, 600, 0) }, { name: "Coolant (°C)", points: simulated(120, 88, 4, 1) }], []);
  const defs = useMemo(() => [{ id: "alert", label: "Alert", test: (f: Fault) => f.severity === "alert" }, { id: "engine", label: "Engine", test: (f: Fault) => f.module === "Engine" }], []);
  const f = useFilters(FAULTS, defs, (r) => `${r.code} ${r.module}`);
  const cols: Column<Fault>[] = [
    { key: "code", header: "Code", sort: (r) => r.code, render: (r) => <span className="ui-mono">{r.code}</span> },
    { key: "module", header: "Module", sort: (r) => r.module, render: (r) => r.module },
    { key: "sev", header: "Severity", sort: (r) => r.severity, render: (r) => <Status tone={r.severity === "alert" ? "alert" : r.severity === "warn" ? "warn" : "info"} value={r.severity === "alert" ? "Needs attention" : r.severity === "warn" ? "Watch" : "Note"} /> },
    { key: "count", header: "Seen", align: "right", sort: (r) => r.count, render: (r) => r.count },
    { key: "delta", header: "Change", align: "right", sort: (r) => r.delta, render: (r) => <Delta value={r.delta} digits={0} /> },
  ];

  return (
    <div className="ui-gal">
      <nav className="ui-gal-nav" aria-label="Gallery sections">
        {SECTIONS.map((s) => <a key={s} href={`#${slug(s)}`} onClick={(e) => { e.preventDefault(); document.getElementById(slug(s))?.scrollIntoView(); }}>{s}</a>)}
      </nav>
      <div>
        <PageHeader title="UI library" description="Simulated readings" actions={
          <Segmented label="Theme" value={theme} onChange={(t) => { setTheme(t); setT(t); }} options={[["dark", "Dark"], ["light", "Light"]]} size="sm" />
        } />

        <Item title="Tokens">
          <div className="ui-swatches">
            {COLOURS.map((c) => <div key={c} className={`ui-swatch-card sw-${c}`}><i /><div>{c}<code>{`--${c}`}</code></div></div>)}
            {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => <div key={i} className={`ui-swatch-card ${seriesClass(i - 1)}`}><i /><div>series {i}<code>{`--series-${i}`}</code></div></div>)}
          </div>
          {(["xs", "sm", "md", "lg", "xl", "2xl", "3xl"] as const).map((s) => <div key={s} className="ui-scale-row"><code>{`--fs-${s}`}</code><Text size={s} as="span">Engine speed 2 450 rpm</Text></div>)}
        </Item>

        <Item title="Text" col>
          <Heading level={1}>Heading one</Heading><Heading level={2}>Heading two</Heading><Heading level={3}>Heading three</Heading>
          <Text tone="secondary">Body text <Label>A label</Label> <Kbd>{"⌘K"}</Kbd></Text>
          <Text as="div" size="lg"><Value value={rpm} unit="rpm" /> &nbsp; <Value value={92.4} unit={"°C"} digits={1} /> &nbsp; <Value value={13.8} unit="V" digits={1} /></Text>
          <Text as="div"><Delta value={3.2} unit="V" /> &nbsp; <Delta value={-480} unit="rpm" digits={0} /> &nbsp; <Delta value={0} /> &nbsp; <Delta value={-0.02} digits={1} /></Text>
        </Item>

        <Item title="Buttons">
          <ButtonGroup><Button variant="primary" icon="play">Start</Button><Button>Secondary</Button><Button variant="tertiary">Tertiary</Button><Button variant="outline">Outline</Button><Button variant="danger">Remove</Button></ButtonGroup>
          <ButtonGroup><Button size="sm">Small</Button><Button size="lg" variant="primary">Large</Button><Button loading>Loading</Button><Button disabled>Disabled</Button><Button href="#gal-buttons" iconRight="arrowRight">Link</Button></ButtonGroup>
          <IconButton icon="bookmark" label="Bookmark" /><IconButton icon="refresh" label="Refresh" variant="plain" />
        </Item>

        <Item title="Inputs" col>
          <Grid cols={2}>
            <Input label="Vehicle name" value={text} onChange={setText} placeholder="My car" />
            <SearchInput value={text} onChange={setText} placeholder="Search faults" />
            <Select label="Adapter" value={sel} onChange={setSel} options={[["a", "Simulator"], ["b", "Wi-Fi adapter"], ["c", "USB adapter"]]} />
            <Segmented label="Mode" value={seg} onChange={setSeg} options={[["one", "Scan"], ["two", "Live"], ["three", "Report"]]} />
          </Grid>
          <Checkbox checked={chk} onChange={setChk} label="Keep a local copy of each scan" />
          <div><Toggle on={tog} onChange={setTog} label="Reduce motion" /></div>
          <Tabs label="Range" value={tab} onChange={setTab} tabs={RANGES.map((r) => r[0])} />
        </Item>

        <Item title="Filters and table" col>
          <FilterBar count={f.count} onReset={f.reset} right={<SearchInput value={f.query} onChange={f.setQuery} placeholder="Search" />}>
            {defs.map((d) => <FilterChip key={d.id} label={d.label} active={f.active.includes(d.id)} onClick={() => f.toggle(d.id)} onRemove={() => f.toggle(d.id)} />)}
            <Separator />
          </FilterBar>
          <DataTable rows={f.filtered} columns={cols} rowKey={(r) => r.code} initialSort={{ key: "count", dir: "desc" }} empty="No faults match." caption="Faults" />
        </Item>

        <Item title="Panels" col>
          <Grid cols={3}>
            <Panel title="Engine speed"><Stat label="Now" value={<RollingNumber text={fmt.num(rpm)} />} sub={<><Delta value={120} unit="rpm" digits={0} /><Sparkline values={rpmSeries[0]!.points} /></>} /></Panel>
            <Panel title="Faults" footer="Read only"><Stat label="Stored" value={<CountUp value={4} format={(v) => String(Math.round(v))} />}  /></Panel>
            <Panel title="Readiness"><Meter value={0.75} marker={0.9} label="Monitors ready" /></Panel>
          </Grid>
          <Section title="Vehicle"><KeyValues cols={4} items={[["Make", "Example"], ["Year", "2017"], ["Engine", "2.0 L"], ["Protocol", "CAN 500k"]]} /></Section>
          <ShareBar share={0.42} offset={0} />
          <SettingsRow label="Theme"><Segmented label="Theme" value={theme} onChange={(t) => { setTheme(t); setT(t); }} options={[["dark", "Dark"], ["light", "Light"]]} size="sm" /></SettingsRow>
          <Divider />
          <EmptyState title="No faults stored" icon="shield" />
        </Item>

        <Item title="Status">
          <Badge>Neutral</Badge><Badge tone="accent">Accent</Badge><Badge tone="warn" icon="alert">Watch</Badge><Badge tone="alert" icon="alert">Needs attention</Badge><Badge tone="dark" icon="wrenchOff">Read only</Badge>
          <Separator /><Status value="Connected" tone="ok" /><Status value="Watch" tone="warn" /><Status value="Needs attention" tone="alert" /><Status value="Scanning" tone="info" /><Status value="Idle" />
          <Separator /><Skeleton width={120} /><Skeleton width={32} height={32} round />
        </Item>

        <Item title="Overlays">
          <Tooltip text="Read only"><Button icon="wrenchOff">Hover me</Button></Tooltip>
          <Menu trigger={() => <Button iconRight="chevronDown">Export</Button>} items={[{ label: "CSV", icon: "download", onSelect: () => toast("CSV copied") }, { label: "Report", icon: "report", onSelect: () => toast("Report ready", { tone: "info" }) }]} />
          <Button onClick={() => setDlg(true)}>Open dialog</Button>
          <Button onClick={() => toast("Saved", { action: { label: "Undo", run: () => undefined } })}>Show toast</Button>
          <Dialog open={dlg} onClose={() => setDlg(false)} title="About readiness" footer={<Button variant="primary" onClick={() => setDlg(false)}>Got it</Button>}>
            <Text tone="secondary">Readiness</Text>
          </Dialog>
        </Item>

        <Item title="Motion">
          <button type="button" className="ui-btn ui-btn-secondary ui-btn-md" onClick={() => setN((x) => x + 1)}>Replay</button>
          {["fade", "rise", "pop", "slide"].map((t, i) => <Animate key={`${t}${n}`} type={t as "fade"} delay={staggerDelay(i)}><Badge tone="accent">{t}</Badge></Animate>)}
        </Item>

        <Item title="Charts" col>
          <Tabs label="Window" value={tab} onChange={setTab} tabs={RANGES.map((r) => r[0])} />
          <LineChart series={rpmSeries.slice(0, 1)} format={(v) => fmt.num(v)} label="Engine speed over time" range={tab} />
          <Legend items={[{ name: "A", index: 0 }, { name: "B", index: 1 }, { name: "C", index: 2 }]} />
          <BarChart bars={[{ label: "Engine", value: 12 }, { label: "Brakes", value: 1 }, { label: "Body", value: 7 }]} format={(v) => String(Math.round(v))} label="Faults by module" index={2} />
        </Item>

        <Item title="Icons">
          <div className="ui-icon-grid">{ICON_NAMES.map((i) => <div key={i} className="ui-icon-cell"><Icon name={i} size={20} />{i}</div>)}</div>
        </Item>

        <Item title="Frame">
          <Text tone="secondary"><Kbd>{"⌘K"}</Kbd></Text>
        </Item>
      </div>
      <Toaster />
    </div>
  );
}
