import { CopyBlock } from "../components/CopyBlock.tsx";
import { reportDetails } from "../components/build.ts";
import { REPO } from "../data/content.ts";
import { ISSUES, REPORT } from "./Legal.tsx";

export function Support() {
  return (
    <>
      <h1>Support</h1>
      <p>Help comes through GitHub. There is no support email.</p>

      <h2>Adapter not found</h2>
      <ul>
        <li>USB cable: plug it into the computer, then choose USB cable.</li>
        <li>Bluetooth LE: no pairing needed. Turn Bluetooth on and keep the adapter powered in the car.</li>
        <li>Older Bluetooth adapter: pair it in your computer's settings first, then choose Paired Bluetooth.</li>
        <li>Close other apps that are using the adapter.</li>
        <li>ENET cables need the OpenDiag helper running on the same computer, or the desktop app.</li>
      </ul>

      <h2>Car not replying</h2>
      <ul>
        <li>Turn the ignition on. The engine can stay off.</li>
        <li>Push the adapter firmly into the port under the dash, driver side.</li>
        <li>Unplug the adapter, plug it back in and try again.</li>
        <li>Some older cars may not work yet. Nothing has been tried on a real car.</li>
      </ul>

      <h2>Browser not supported</h2>
      <p>Use Chrome or Edge on a computer. Safari, Firefox, iPhone and iPad cannot talk to adapters. The demo does not need an adapter.</p>

      <h2>Email not arriving</h2>
      <ul>
        <li>Wait a minute, then check spam.</li>
        <li>Check the address is spelled correctly.</li>
        <li>Use the button that sends the email again.</li>
      </ul>

      <h2>Report a problem</h2>
      <p>Issues are public, so never include a VIN, password or email address.</p>
      <p className="legal-go">
        <a href={`${REPO}/issues/new?template=bug.md`}>Report a bug</a>
        <a href={`${REPO}/issues/new?template=car-report.md`}>Report a car</a>
        <a href={ISSUES}>See open issues</a>
      </p>

      <h2>Details for a report</h2>
      <p>Paste these into your report.</p>
      <CopyBlock text={reportDetails(navigator.userAgent)} label="Details for a report" />

      <h2>Security problems</h2>
      <p>Do not open a public issue. <a href={REPORT}>Report it privately</a>.</p>
    </>
  );
}
