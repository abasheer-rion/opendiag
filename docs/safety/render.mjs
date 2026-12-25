// Renders HAZARDS.md and REQUIREMENTS.md from the JSON. The JSON is the source of truth.
// Run: node docs/safety/render.mjs   (writes both files). A test fails if they drift.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const esc = (s) => String(s).replace(/\|/g, "\\|");

export function renderHazards(data) {
  const hs = data.hazards;
  const count = (f) => hs.filter(f).length;
  const out = [];
  out.push("# Hazard log", "");
  out.push("Generated from `hazards.json` by `render.mjs`. Edit the JSON, not this file. A test fails if they differ.", "");
  out.push("A lightweight FMEA/STPA style log for OpenDiag Pro. **No real car has run any of this.** Status words mean what they say: `mitigated-tested` is proven only on the simulator and by unit tests, `mitigated-unproven` also needs a real car or real adapter, `open` blocks release stages that depend on it.", "");
  out.push("## Scale", "");
  for (const [k, v] of Object.entries(data.severity_scale)) out.push(`- **${k}**: ${v}`);
  out.push("", "## Summary", "");
  out.push(`- ${hs.length} hazards: ${count((h) => h.severity === "S1")} S1, ${count((h) => h.severity === "S2")} S2, ${count((h) => h.severity === "S3")} S3.`);
  for (const k of Object.keys(data.status_values)) out.push(`- ${k}: ${count((h) => h.status === k)}`);
  out.push("", "## Status values", "");
  for (const [k, v] of Object.entries(data.status_values)) out.push(`- \`${k}\`: ${v}`);
  out.push("", "## Index", "", "| Id | Sev | Status | Hazard | Controls |", "|---|---|---|---|---|");
  for (const h of hs) out.push(`| ${h.id} | ${h.severity} | ${h.status} | ${esc(h.title)} | ${h.controls.join(", ")} |`);
  out.push("", "## Entries", "");
  for (const h of hs) {
    out.push(`### ${h.id} ${h.title}`, "");
    out.push(`- Severity: ${h.severity}. Status: ${h.status}.`);
    out.push(`- What goes wrong: ${h.description}`);
    out.push(`- Cause paths: ${h.causes.join("; ")}.`);
    out.push(`- Controls: ${h.controls.join(", ")} (see REQUIREMENTS.md).`);
    out.push(`- Residual risk: ${h.residual_risk}`);
    if (h.open_gaps) out.push(`- Open gap: ${h.open_gaps}`);
    out.push("");
  }
  return out.join("\n");
}

export function renderRequirements(data, hazardData) {
  const rs = data.requirements;
  const out = [];
  out.push("# Safety requirements", "");
  out.push("Generated from `requirements.json` by `render.mjs`. Edit the JSON, not this file. A test (`packages/core/test/safety-registers.test.ts`) checks that every cited file and test exists.", "");
  out.push("Numbering is grouped (0xx guards, 03x power, 04x lock and unlock, 05x clears, 06x copies and reports, 07x process, 08x window, 09x other), so gaps are normal. A test id is `file::title`, where the title text must appear in that file.", "");
  out.push("## Status values", "");
  for (const [k, v] of Object.entries(data.status_values)) out.push(`- \`${k}\`: ${v}`);
  out.push("", "## Summary", "");
  out.push(`- ${rs.length} requirements.`);
  for (const k of Object.keys(data.status_values)) out.push(`- ${k}: ${rs.filter((r) => r.status === k).length}`);
  out.push("", "## Not yet proven by an automated test", "", "| Id | Status | What is missing |", "|---|---|---|");
  for (const r of rs.filter((r) => r.status !== "tested")) out.push(`| ${r.id} | ${r.status} | ${esc(r.note ?? "")} |`);
  out.push("", "## Requirements", "");
  for (const r of rs) {
    out.push(`### ${r.id} (${r.group}, ${r.status})`, "");
    out.push(`The app shall: ${r.text.replace(/^[A-Z]/, (m) => m)}`, "");
    out.push(`- Controls hazards: ${r.hazards.join(", ")}`);
    out.push(`- Code: ${r.code.map((c) => `\`${c}\``).join(", ") || "none"}`);
    out.push(`- Tests: ${r.tests.length ? "" : "none"}`);
    for (const t of r.tests) out.push(`  - \`${t}\``);
    if (r.note) out.push(`- Note: ${r.note}`);
    out.push("");
  }
  return out.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hz = JSON.parse(readFileSync(join(here, "hazards.json"), "utf8"));
  const rq = JSON.parse(readFileSync(join(here, "requirements.json"), "utf8"));
  writeFileSync(join(here, "HAZARDS.md"), renderHazards(hz));
  writeFileSync(join(here, "REQUIREMENTS.md"), renderRequirements(rq, hz));
}
