// The shareable health report: preview on screen, saved as text or a web page.
import { useState } from "react";
import { Button, Checkbox, Panel } from "@opendiag/ui";
import { reportHtml, reportText } from "./data/core.ts";
import { collectReport, fileHref } from "./data/report.ts";
import type { ModuleRow } from "./data/session.ts";
import type { DiagSource } from "./data/source.ts";
import { Load, Page, useLoad } from "./bits.tsx";

export function Report({ s, mods, back }: { s: DiagSource; mods: ModuleRow[]; back: (() => void) | undefined }) {
  const report = useLoad(() => collectReport(s, mods), [s, mods]);
  const [includeVin, setIncludeVin] = useState(false);
  const r = report.data;
  const name = r ? `opendiag-report-${r.at.toISOString().slice(0, 10)}` : "opendiag-report";
  return (
    <Page
      title="Report"
      back={back}
      info={
        <>
          <p>The VIN is hidden unless you tick the box. Saving makes a file here. Nothing is sent.</p>
        </>
      }
      actions={
        r ? (
          <>
            <Button size="sm" icon="download" download={`${name}.txt`} href={fileHref("text/plain", reportText(r, { includeVin }))}>Save text</Button>
            <Button size="sm" icon="download" download={`${name}.html`} href={fileHref("text/html", reportHtml(r, { includeVin }))}>Save page</Button>
          </>
        ) : undefined
      }
    >
      <Load s={report}>
        {(rep) => (
          <>
            <Panel>
              <Checkbox checked={includeVin} onChange={setIncludeVin} label="Include VIN" />
            </Panel>
            <Panel title="Preview"><pre>{reportText(rep, { includeVin })}</pre></Panel>
          </>
        )}
      </Load>
    </Page>
  );
}
