import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@opendiag/ui/styles.css";
import "./pro.css";
import "./srs.css";
import { App } from "./App.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
