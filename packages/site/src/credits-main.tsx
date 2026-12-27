import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "@opendiag/ui/styles.css";
import "./site.css";
import { SiteBottom } from "./components/SiteBottom.tsx";
import { Crash } from "./components/Crash.tsx";
import { PICTURES } from "./components/CarImage.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
const app = createRoot(root);
// Drawn before this script ends, so the first frame (held back for it) already has the page in it.
flushSync(() => app.render(
  <StrictMode>
    <Crash>
      <main className="credits">
        <p><a href="/">OpenDiag</a></p>
        <h1>Photo credits</h1>
        <p>From Wikimedia Commons. Each was changed: background removed, cropped and resized. Changed CC BY-SA pictures stay under the same licence. No author endorses this project.</p>
        <ul>
          {Object.entries(PICTURES)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([code, p]) => (
              <li key={code}>
                <strong>{code}</strong>: <a href={p.source} rel="noreferrer">{p.title}</a> by {p.author}, {p.licenseUrl ? <a href={p.licenseUrl} rel="noreferrer">{p.license}</a> : p.license}, background removed
              </li>
            ))}
        </ul>
      </main>
      <SiteBottom />
    </Crash>
  </StrictMode>,
));
