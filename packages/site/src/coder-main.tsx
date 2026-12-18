import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "@opendiag/ui/styles.css";
import "./site.css";
import { Crash } from "./components/Crash.tsx";
import "./coder/shell/coder.css";
import { Root } from "./coder/shell/Root.tsx";
import { startTextReveal } from "./lib/reveal.ts";
import { startSettle } from "./lib/settle.ts";
import "./coder/logs/logs.css";
// Last, so it also covers the styles each page brings with it.
import "./coder/shell/widgets.css";

// Page headers fade in as they appear.
startTextReveal();
startSettle();
const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
const app = createRoot(root);
// Drawn before this script ends, so the first frame (held back for it) already has the page in it.
flushSync(() => app.render(
  <StrictMode>
    <Crash>
      <Root />
    </Crash>
  </StrictMode>,
));
