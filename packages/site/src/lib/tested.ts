// Parses the table in docs/tested.md. Pure, so tests can run it without a browser.

export interface TestedRow {
  capability: string;
  unit: string;
  simulator: string;
  adapter: string;
  car: string;
}

/** Rows of the markdown table: capability, unit tests, simulator, real adapter, real car. Heading and divider are dropped. */
export function parseTested(markdown: string): TestedRow[] {
  const lines = markdown.split("\n").filter((l) => l.startsWith("|"));
  return lines.slice(2).map((l) => {
    const [capability = "", unit = "", simulator = "", adapter = "", car = ""] = l
      .replace(/^\|/, "")
      .replace(/\|\s*$/, "")
      .split("|")
      .map((c) => c.trim());
    return { capability, unit, simulator, adapter, car };
  });
}

/** A cell counts as a yes only when it starts with "yes". Anything else is shown as not done. */
export function isYes(cell: string): boolean {
  return cell.toLowerCase().startsWith("yes");
}

export interface TestedSummary {
  total: number;
  unit: number;
  simulator: number;
  adapter: number;
  car: number;
}

export function summarize(rows: readonly TestedRow[]): TestedSummary {
  const n = (pick: (r: TestedRow) => string) => rows.filter((r) => isYes(pick(r))).length;
  return { total: rows.length, unit: n((r) => r.unit), simulator: n((r) => r.simulator), adapter: n((r) => r.adapter), car: n((r) => r.car) };
}
