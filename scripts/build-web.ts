// Builds web/index.html from web/index.template.html and the vehicle data.
// Run: node scripts/build-web.ts   (output is committed; the site is static)
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);

interface Chassis { code: string; models: string[]; years: { from: number; to?: number | null }; engineFamilies: string[]; transport: string; confidence: string }
interface Module { address: string; short: string; function: string; families: string[]; safety: string; confidence: string }

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function chassisRow(c: Chassis): string {
  const years = `${c.years.from}-${c.years.to ?? ""}`;
  return `<tr><td class="c">${esc(c.code)}</td><td>${esc(c.models.join(", "))}</td><td>${years}</td><td>${esc(c.engineFamilies.join(" "))}</td><td>${esc(c.transport)}</td><td>${esc(c.confidence)}</td></tr>`;
}

export function moduleRow(m: Module): string {
  const cls = m.safety === "safety-critical" ? ' class="bad"' : m.safety === "caution" ? ' class="warn"' : "";
  return `<tr><td class="c">${esc(m.address)}</td><td>${esc(m.short)}</td><td class="w">${esc(m.function)}</td><td>${esc(m.families.join(" "))}</td><td${cls}>${esc(m.safety)}</td><td>${esc(m.confidence)}</td></tr>`;
}

/** The rows of the table in docs/tested.md: capability, unit tests, simulator, real adapter, real car. */
export function testedRows(markdown: string): string[][] {
  const rows = markdown.split("\n").filter((l) => l.startsWith("|")).map((l) => l.slice(1, -1).split("|").map((c) => c.trim()));
  return rows.slice(2); // heading and divider
}

export function testedRow(cells: string[]): string {
  const [name = "", ...rest] = cells;
  const td = (v: string) => `<td class="${v.startsWith("yes") ? "ok" : "bad"}">${esc(v)}</td>`;
  return `<tr><td class="w">${esc(name)}</td>${rest.map(td).join("")}</tr>`;
}

export function render(template: string, chassis: Chassis[], modules: Module[], tested: string[][]): string {
  return template
    .replaceAll("__CHASSIS_N__", String(chassis.length))
    .replaceAll("__MODULES_N__", String(modules.length))
    .replace("__CHASSIS_ROWS__", () => chassis.map(chassisRow).join("\n"))
    .replace("__MODULE_ROWS__", () => modules.map(moduleRow).join("\n"))
    .replace("__TESTED_ROWS__", () => tested.map(testedRow).join("\n"));
}

export function build(): string {
  const read = (p: string) => readFileSync(new URL(p, root), "utf8");
  const chassis = JSON.parse(read("packages/core/data/vehicles/bmw-chassis.json")) as Chassis[];
  const modules = JSON.parse(read("packages/core/data/vehicles/bmw-modules.json")) as Module[];
  return render(read("web/index.template.html"), chassis, modules, testedRows(read("docs/tested.md")));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(new URL("web/index.html", root), build());
}
