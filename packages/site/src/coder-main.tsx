import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyStoredTheme } from "@opendiag/ui";
import "@opendiag/ui/styles.css";
import "./site.css";
import { Crash } from "./components/Crash.tsx";
import "./coder/shell/coder.css";
import { Root } from "./coder/shell/Root.tsx";
import { startTextReveal } from "./lib/reveal.ts";

applyStoredTheme();
// Page headers fade in as they appear.
startTextReveal();
const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(
  <StrictMode>
    <Crash>
      <Root />
    </Crash>
  </StrictMode>,
);
