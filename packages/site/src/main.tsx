import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "@opendiag/ui/styles.css";
import "./site.css";
import "./showcase.css";
import "./dash.css";
import "./sections.css";
import { Crash } from "./components/Crash.tsx";
import { App } from "./App.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
const app = createRoot(root);
// Drawn before this script ends, so the first frame (held back for it) already has the page in it.
flushSync(() => app.render(
  <StrictMode>
    <Crash>
      <App />
    </Crash>
  </StrictMode>,
));
