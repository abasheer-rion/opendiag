import { Button } from "@opendiag/ui";
import { download } from "../../lib/download.ts";
import { reportText, type Report } from "./report.ts";

export function ReportPage({ report }: { report: Report }) {
  const name = `${report.note.startsWith("DEMO") ? "demo" : "opendiag"}-report-${report.created.slice(0, 10)}`;
  return (
    <div className="coder-report">
      <div className="coder-log-bar">
        <Button variant="primary" icon="report" onClick={() => window.print()}>Print or save PDF</Button>
        <Button icon="download" onClick={() => download(`${name}.txt`, reportText(report), "text/plain")}>Text</Button>
        <Button icon="download" onClick={() => download(`${name}.json`, JSON.stringify({ type: "opendiag-report", ...report }, null, 2), "application/json")}>JSON</Button>
      </div>
      <p><strong>{report.note}</strong></p>
      <p className="ui-label">Made {new Date(report.created).toLocaleString()}</p>
      {report.sections.map((s) => (
        <section key={s.title}>
          <h2>{s.title}</h2>
          <dl>
            {s.rows.map(([k, v], i) => (
              <div key={i}><dt>{k}</dt><dd>{v}</dd></div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
