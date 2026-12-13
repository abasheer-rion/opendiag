/**
 * The shareable health report: what the modules answered, as plain text or one HTML page.
 * Pure text building, no Node imports, so the app and the command line share it.
 * The VIN is left out unless the person asks for it.
 */
export interface ReportFault {
  code: string;
  state: "stored" | "pending";
  meaning: string;
  /** Where the meaning comes from and how far to trust it. */
  trust: string;
}

export interface ReportModule {
  name: string;
  faults: ReportFault[];
  /** The module answered but would not list its faults. Not the same as "no faults". */
  unreadable?: boolean;
  /** The owner chose not to read this one. */
  skipped?: boolean;
}

export interface HealthReport {
  at: Date;
  source: "simulator" | "car";
  vin?: string | undefined;
  /** Facts worked out from the VIN. Must not contain the VIN itself. */
  vehicle: { label: string; value: string }[];
  /** What was looked at, in one sentence. */
  scope: string;
  modules: ReportModule[];
  /** null when readiness was not read. */
  readiness: { lampOn: boolean; storedFaultCount: number; monitors: { name: string; done: boolean }[] } | null;
}

export interface ReportOptions {
  includeVin?: boolean;
}

interface Part {
  title: string;
  lines: string[];
}

const TITLE = "OpenDiag health report";

/** Take the VIN, and anything else shaped like one, out of a line. */
function hideVin(line: string, vin: string | undefined): string {
  let out = vin ? line.replace(new RegExp(vin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[VIN hidden]") : line;
  out = out.replace(/\b(?=[A-HJ-NPR-Z0-9]*[0-9])(?=[0-9]*[A-HJ-NPR-Z])[A-HJ-NPR-Z0-9]{17}\b/gi, "[VIN hidden]");
  return out;
}

function parts(r: HealthReport, o: ReportOptions): Part[] {
  const withFaults = r.modules.filter((m) => m.faults.length > 0);
  const unreadable = r.modules.filter((m) => m.unreadable);
  const total = withFaults.reduce((n, m) => n + m.faults.length, 0);
  const out: Part[] = [
    {
      title: "Summary",
      lines: [
        `Made: ${r.at.toISOString().slice(0, 16).replace("T", " ")} UTC`,
        r.source === "simulator" ? "Source: SIMULATOR. This is a pretend car, not a real one." : "Source: a car, read through an adapter.",
        `VIN: ${o.includeVin ? (r.vin ?? "not read") : "hidden"}`,
        `Looked at: ${r.scope}`,
        `Modules that answered: ${r.modules.length}`,
        `Faults listed: ${total}`,
        ...(unreadable.length ? [`Modules that would not list faults: ${unreadable.length}`] : []),
      ],
    },
  ];
  if (r.vehicle.length) out.push({ title: "Vehicle", lines: r.vehicle.map((v) => `${v.label}: ${v.value}`) });
  for (const m of withFaults) {
    out.push({ title: m.name, lines: m.faults.map((f) => `${f.code} (${f.state}): ${f.meaning} [${f.trust}]`) });
  }
  if (unreadable.length) out.push({ title: "Not readable", lines: unreadable.map((m) => m.name) });
  const skipped = r.modules.filter((m) => m.skipped);
  if (skipped.length) out.push({ title: "Not read (unticked by you)", lines: skipped.map((m) => m.name) });
  const quiet = r.modules.filter((m) => !m.faults.length && !m.unreadable && !m.skipped);
  if (quiet.length) out.push({ title: "No faults listed", lines: quiet.map((m) => m.name) });
  out.push({
    title: "Readiness checks",
    lines: r.readiness
      ? [
          `Warning lamp: ${r.readiness.lampOn ? "on" : "off"}`,
          `Stored emissions faults: ${r.readiness.storedFaultCount}`,
          ...r.readiness.monitors.map((m) => `${m.name}: ${m.done ? "finished" : "not finished"}`),
        ]
      : ["Not read."],
  });
  out.push({
    title: "Limits of this report",
    lines: [
      "It shows what the modules answered at one moment. Faults may have been cleared shortly before.",
      "It is not a roadworthiness check or a purchase inspection. No listed fault does not mean the car is fine.",
      "OpenDiag has not been tried on a real car or adapter.",
    ],
  });
  return o.includeVin ? out : out.map((p) => ({ title: hideVin(p.title, r.vin), lines: p.lines.map((l) => hideVin(l, r.vin)) }));
}

export function reportText(r: HealthReport, o: ReportOptions = {}): string {
  return [TITLE, ...parts(r, o).map((p) => [p.title.toUpperCase(), ...p.lines.map((l) => `  ${l}`)].join("\n"))].join("\n\n") + "\n";
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One self-contained page: no scripts, nothing loaded from anywhere. */
export function reportHtml(r: HealthReport, o: ReportOptions = {}): string {
  const body = parts(r, o)
    .map((p) => `<h2>${esc(p.title)}</h2>\n<ul>\n${p.lines.map((l) => `<li>${esc(l)}</li>`).join("\n")}\n</ul>`)
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${TITLE}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:720px;margin:24px auto;padding:0 16px}h1{font-size:22px}h2{font-size:15px;margin:20px 0 4px;border-bottom:1px solid #ccc}ul{list-style:none;padding:0;margin:0}</style>
</head>
<body>
<h1>${TITLE}</h1>
${body}
</body>
</html>
`;
}
