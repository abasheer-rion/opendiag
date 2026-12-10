// The shareable health report: preview on screen, saved as text or a web page.
import { useState } from "react";
import { reportHtml, reportText } from "./data/core.ts";
import { collectReport, fileHref } from "./data/report.ts";
import type { ModuleRow } from "./data/session.ts";
import type { DiagSource } from "./data/source.ts";
import { Header, Status, useLoad } from "./ui.tsx";

export function Report({ s, mods, back }: { s: DiagSource; mods: ModuleRow[]; back: (() => void) | undefined }) {
  const report = useLoad(() => collectReport(s, mods), [s, mods]);
  const [includeVin, setIncludeVin] = useState(false);
  return (
    <>
      <Header
        title="Report"
        onBack={back}
        info={
          <>
            <p>Faults from the modules that answered, to keep or to send to someone.</p>
            <p>The VIN is hidden unless you tick the box. Check the text before you share it.</p>
            <p>Saving makes a file on this computer. Nothing is sent anywhere.</p>
          </>
        }
      />
      <Status s={report}>
        {(r) => {
          const text = reportText(r, { includeVin });
          const name = `opendiag-report-${r.at.toISOString().slice(0, 10)}`;
          return (
            <>
              <label className="row">
                <input type="checkbox" checked={includeVin} onChange={(e) => setIncludeVin(e.target.checked)} />
                <div className="l">Include VIN</div>
              </label>
              <div className="actions">
                <a className="act" download={`${name}.txt`} href={fileHref("text/plain", text)}>Save text</a>
                <a className="act" download={`${name}.html`} href={fileHref("text/html", reportHtml(r, { includeVin }))}>Save page</a>
              </div>
              <pre>{text}</pre>
            </>
          );
        }}
      </Status>
    </>
  );
}
