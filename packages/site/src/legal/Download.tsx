import { Badge, Button, Grid, KeyValues, Panel } from "@opendiag/ui";
import { CopyBlock } from "../components/CopyBlock.tsx";
import { BLOB } from "../data/content.ts";
import { DOWNLOAD } from "../data/download.ts";
import { PREVIOUS } from "../data/previous-download.ts";
import { HOST } from "../lib/newsroom.ts";
import { ISSUES } from "./Legal.tsx";

/** Decimal megabytes, the way Finder shows a file size. */
export const megabytes = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB`;
const grouped = (n: number): string => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");

export const VERIFY = `shasum -a 256 ~/Downloads/${DOWNLOAD.file}`;
export const ALLOW = 'xattr -dr com.apple.quarantine "/Applications/OpenDiag Pro.app"';
export const GUIDE = `${HOST}/coder/#library/guide/history-and-backup`;
export const PROTOCOL = `${BLOB}/docs/design/pro-first-car-protocol.md`;

export function Download() {
  return (
    <>
      <h1>OpenDiag Pro</h1>
      <p className="dl-badges">
        <Badge icon="car">Mac (Apple silicon) beta</Badge>
        <Badge tone="warn" icon="lock">Unsigned</Badge>
      </p>
      <p>A Mac app for reading and coding a BMW F-series car, starting with the F30. This is an early beta, and it has not been tried on a real car yet.</p>

      <div className="dl-box">
        <Panel icon="download" title={`Version ${DOWNLOAD.version}`}>
          <KeyValues cols={2} items={[
            ["For", "Mac with Apple silicon"],
            ["Released", DOWNLOAD.released],
            ["Size", `${megabytes(DOWNLOAD.bytes)} (${grouped(DOWNLOAD.bytes)} bytes)`],
            ["File", DOWNLOAD.file],
          ]} />
          <p className="dl-hash-label">SHA-256</p>
          <p className="dl-hash"><code>{DOWNLOAD.sha256}</code></p>
          <p className="dl-go">
            <Button variant="primary" size="lg" href={DOWNLOAD.url} icon="download">Download for Apple silicon</Button>
          </p>
          <p className="dl-small">The file is hosted as a pre-release on GitHub. Intel Macs: not available yet.</p>
        </Panel>
      </div>

      <h2 id="new">What is new in this version</h2>
      <ul>
        <li>Sensor recording: record sensor values, play a recording back, and run threshold tests on it. Recordings are never edited.</li>
        <li>A secured car link: the app remembers your adapter and car, and refuses strangers.</li>
        <li>Retries and clear errors: when a request fails the app tries again with care and says plainly what went wrong. This was tried with simulated failures, not a real car.</li>
        <li>A printable car report: after a finished scan, save one web page you can print or save as a PDF.</li>
      </ul>
      <p>Not new, but worth knowing: a mechanic guide, <a href={GUIDE}>History and backup</a>, is on the OpenDiag website, in the Library under How to. The Mac app does not contain it.</p>
      <p className="dl-small">Still unsigned, and still not tried on a real car.</p>

      <h2 id="verify">Verify it</h2>
      <p>Before you open the download, check that it is the file we made. Run this in Terminal.</p>
      <CopyBlock text={VERIFY} label="Command that prints the checksum" />
      <p>The long code it prints must match the SHA-256 above, character for character. If it does not, delete the file and do not open it.</p>

      <h2 id="first-open">Open it the first time</h2>
      <p>macOS will warn you the first time. The app is not signed with an Apple developer certificate yet, because the project has no Apple developer account. macOS cannot check who made an unsigned app, so it blocks it until you allow it. The warning says nothing about what is inside. Open it only if you trust this page and the checksum matched.</p>
      <ol>
        <li>Double-click the zip to unpack it, then drag OpenDiag Pro into Applications.</li>
        <li>Open it. macOS shows a message that it cannot check the app. Choose Done.</li>
        <li>Open System Settings, then Privacy &amp; Security. Scroll to Security. Next to the message about OpenDiag Pro, choose Open Anyway, confirm with your password or Touch ID, then choose Open.</li>
        <li>On macOS 13 and 14 you can instead Control-click the app, choose Open, then choose Open again. Newer macOS removed that shortcut, so use the steps above.</li>
      </ol>
      <p>Last resort, and your own choice: this Terminal command removes the mark macOS puts on downloaded files, so it stops checking the app. Run it only on a file whose checksum matched.</p>
      <CopyBlock text={ALLOW} label="Command that removes the download mark" />

      <h2 id="does">What it does and does not do</h2>
      <Grid cols={2}>
        <Panel icon="obd" title="Reads">
          <p>Fault codes, live data and each computer in the car. It starts on a simulated car, so you can look around with nothing plugged in.</p>
        </Panel>
        <Panel icon="wrench" title="Guarded coding">
          <p>Changes are tried on the simulated car by default, with a backup and a check before and after each step.</p>
        </Panel>
        <Panel icon="shield" title="A real car stays read-only">
          <p>Until you switch on Real car mode. You switch it on for each connection, and it asks you to confirm an F-series car and its body module first.</p>
        </Panel>
        <Panel icon="wrenchOff" title="What it will not do">
          <p>It does not flash software. It does not hide emissions faults or turn off emissions equipment.</p>
        </Panel>
        <Panel icon="refresh" title="No updates yet">
          <p>The Check for updates button is switched off in this beta and sends nothing. New versions will be posted on this page.</p>
        </Panel>
        <Panel icon="carOff" title="Not tried on a real car">
          <p>Every result so far comes from the simulator. The first time it meets a real car, expect it to stop and tell you why.</p>
        </Panel>
      </Grid>

      <h2 id="needs">What you need</h2>
      <ul>
        <li>A Mac with Apple silicon (M1 or newer), running macOS 13 or newer.</li>
        <li>For a real car: an ENET cable or adapter, and a BMW F-series car with the ENET port.</li>
        <li>Nothing for the simulator.</li>
        <li>Intel Mac: not available yet. Windows: not available yet.</li>
      </ul>

      <h2 id="beta">Before you use it</h2>
      <p>This is a beta. It can crash, show wrong values or stop in the middle of a job. Coding changes how a car behaves, and a wrong change can leave a module unable to start. Nobody has tried this app on a real car, so you would be the first. Only use it on a car you own, keep a charger connected, and read the <a href={PROTOCOL}>first-car protocol</a> before the first connection. It lays out six stages, and the first four only read.</p>
      <p>If something goes wrong, <a href={ISSUES}>open an issue</a>. Do not put your VIN in it.</p>
      <h2 id="previous">Previous version</h2>
      <p><a href={PREVIOUS.url}>OpenDiag Pro {PREVIOUS.version}</a> ({PREVIOUS.file}). Same unsigned beta, without sensor recording, the secured car link or the printable report. Its SHA-256 is <code>{PREVIOUS.sha256}</code>.</p>
      <p className="legal-go"><a href="/changelog/">Patch notes</a><a href="/support/">Support</a></p>
    </>
  );
}
