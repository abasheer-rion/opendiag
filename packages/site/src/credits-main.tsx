import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyStoredTheme } from "@opendiag/ui";
import "@opendiag/ui/styles.css";
import "./site.css";
import { Crash } from "./components/Crash.tsx";
import { PICTURES } from "./components/CarImage.tsx";

applyStoredTheme();
const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(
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
    </Crash>
  </StrictMode>,
);
