import { ISSUES, UPDATED } from "./Legal.tsx";

export function Accessibility() {
  return (
    <>
      <h1>Accessibility</h1>
      <p>Last updated {UPDATED}. We want OpenDiag to work for everyone.</p>

      <h2>Our aim</h2>
      <p>We aim to meet the Web Content Accessibility Guidelines (WCAG) 2.1 at level AA. The site has not been independently audited, so some parts may fall short.</p>

      <h2>What we build in</h2>
      <ul>
        <li>Keyboard use with a visible focus outline.</li>
        <li>Labelled form controls and announced error messages.</li>
        <li>Light and dark themes.</li>
        <li>Less motion when your device asks for it.</li>
      </ul>

      <h2>Not yet checked</h2>
      <ul>
        <li>No full test with screen readers.</li>
        <li>Charts, gauges and tables in the web app may be hard to follow without sight.</li>
      </ul>

      <h2>Report a problem</h2>
      <p><a href={ISSUES}>Open an issue on GitHub</a>. Say which page, what happened, and which browser and assistive technology you use. Issues are public, so leave out personal details.</p>
    </>
  );
}
