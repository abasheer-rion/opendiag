import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyStoredTheme } from "@opendiag/ui";
import "@opendiag/ui/styles.css";
import "./site.css";
import { Legal } from "./legal/Legal.tsx";

applyStoredTheme();
const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(
  <StrictMode>
    <Legal page={document.body.dataset.page} />
  </StrictMode>,
);
