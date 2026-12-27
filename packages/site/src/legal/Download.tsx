import type { PointerEvent } from "react";
import { Badge, Button, Logo } from "@opendiag/ui";
import { CopyBlock } from "../components/CopyBlock.tsx";
import { PlatformMark } from "../components/PlatformMark.tsx";
import { APP_NOTES } from "../data/app-notes.ts";
import { BLOB } from "../data/content.ts";
import { DOWNLOAD } from "../data/download.ts";
import { PLATFORMS, type Platform } from "../data/platforms.ts";
import { PREVIOUS } from "../data/previous-download.ts";
import { HOST } from "../lib/newsroom.ts";
import { detectOs } from "../lib/platform.ts";
import { ISSUES } from "./Legal.tsx";
import "../download.css";

/** Decimal megabytes, the way Finder shows a file size. */
export const megabytes = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB`;

export const VERIFY = `shasum -a 256 ~/Downloads/${DOWNLOAD.file}`;
export const ALLOW = 'xattr -dr com.apple.quarantine "/Applications/OpenDiag Pro.app"';
export const GUIDE = `${HOST}/coder/#library/guide/history-and-backup`;
export const PROTOCOL = `${BLOB}/docs/design/pro-first-car-protocol.md`;

/** The soft light on a card follows the pointer. CSS does the moving. */
function follow(e: PointerEvent<HTMLElement>) {
  const box = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty("--dl-x", `${Math.round(e.clientX - box.left)}px`);
  e.currentTarget.style.setProperty("--dl-y", `${Math.round(e.clientY - box.top)}px`);
}

function PlatformCard({ p, yours }: { p: Platform; yours: boolean }) {
  return (
    <li className="dl-slot">
      <article className={`dl-card${yours ? " is-yours" : ""}${p.available ? "" : " is-off"}`} data-platform={p.id} onPointerMove={follow}>
        <span className="dl-light" aria-hidden="true" />
        {yours && p.available && <span className="dl-glint" aria-hidden="true" />}
        <div className="dl-head">
          <PlatformMark os={p.os} />
          <h2>{p.name}<span>{p.chip}</span></h2>
          {yours && <Badge>{p.os === "mac" ? "You're on a Mac" : "Your system"}</Badge>}
        </div>
        {p.available ? (
          <>
            <p className="dl-meta">{p.build.version} · {megabytes(p.build.bytes)} · {p.build.released}</p>
            <Button variant="primary" size="lg" full href={p.build.url} icon="download">Download for {p.chip}</Button>
            <details>
              <summary>Checksum</summary>
              <p>SHA-256 of {p.build.file}</p>
              <CopyBlock text={p.build.sha256} label={`SHA-256 for ${p.name} ${p.chip}`} />
              <p>Run this in Terminal. The code it prints must match. If not, delete the file.</p>
              <CopyBlock text={VERIFY} label="Command that prints the checksum" />
            </details>
          </>
        ) : (
          <p className="dl-wait">Not ready yet</p>
        )}
      </article>
    </li>
  );
}

export function Download() {
  const os = typeof navigator === "undefined" ? null : detectOs(navigator.userAgent, navigator.maxTouchPoints);
  const [latest, ...older] = APP_NOTES;
  return (
    <>
      <header className="dl-top">
        <span className="dl-logo"><Logo size={36} /></span>
        <div>
          <h1>Download OpenDiag Pro</h1>
          <p>Read and code a BMW F-series car. Unsigned beta, and it has not been tried on a real car.</p>
        </div>
      </header>

      <ul className="dl-cards">
        {PLATFORMS.map((p) => <PlatformCard key={p.id} p={p} yours={p.os === os} />)}
      </ul>
      <p className="dl-pick">Which Mac? Apple menu, About This Mac. “Chip: Apple” is Apple silicon. “Processor: Intel” is Intel.</p>

      <div className="dl-cols">
        <section id="first-open">
          <h2>Open it the first time</h2>
          <h3><PlatformMark os="mac" />Mac</h3>
          <p>The app is unsigned (no Apple developer account), so macOS blocks it until you allow it. Open it only if you trust this page and the checksum matched.</p>
          <ol>
            <li>Unzip, then drag OpenDiag Pro into Applications.</li>
            <li>Open it, then choose Done on the warning.</li>
            <li>System Settings, Privacy &amp; Security: choose Open Anyway, confirm, then Open.</li>
          </ol>
          <details>
            <summary>Still blocked?</summary>
            <p>On macOS 13 and 14, Control-click the app and choose Open twice. As a last resort, this Terminal command stops macOS checking the app. Run it only if the checksum matched.</p>
            <CopyBlock text={ALLOW} label="Command that removes the download mark" />
          </details>
          <h3><PlatformMark os="windows" />Windows</h3>
          <p>Not ready yet.</p>
        </section>

        <section id="new">
          <h2>Patch notes</h2>
          {latest && (
            <>
              <h3>{latest.version} <small>{latest.released}</small></h3>
              <ul>{latest.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            </>
          )}
          {older.map((r) => (
            <details key={r.version}>
              <summary>{r.version} <small>{r.released}</small></summary>
              <ul>{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            </details>
          ))}
          <p className="dl-links"><a href="/changelog/">All patch notes</a><a href={GUIDE}>History and backup guide</a></p>
          <p className="dl-small">The guide is on this website. The Mac app does not contain it.</p>
        </section>

        <div>
          <section id="needs">
            <h2>You need</h2>
            <ul>
              <li>A Mac with Apple silicon (M1 or newer), macOS 13 or newer.</li>
              <li>For a real car: an ENET cable or adapter. Nothing for the simulator.</li>
            </ul>
          </section>
          <section id="beta">
            <h2>Before you connect a car</h2>
            <ul>
              <li>A real car stays read-only until you switch on Real car mode.</li>
              <li>A wrong coding change can leave a module unable to start. Use your own car and keep a charger on.</li>
              <li>It does not flash software, hide emissions faults or turn off emissions equipment.</li>
              <li>Check for updates is switched off in this beta and sends nothing.</li>
            </ul>
            <p className="dl-links"><a href={PROTOCOL}>First-car protocol</a><a href={ISSUES}>Report a problem</a><a href="/support/">Support</a></p>
            <p className="dl-small">Leave your VIN out of a problem report.</p>
          </section>
          <section id="previous">
            <h2>Previous version</h2>
            <p className="dl-links"><a href={PREVIOUS.url}>OpenDiag Pro {PREVIOUS.version}, Apple silicon</a></p>
            <details>
              <summary>Checksum</summary>
              <CopyBlock text={PREVIOUS.sha256} label="SHA-256 for the previous version" />
            </details>
          </section>
        </div>
      </div>
    </>
  );
}
