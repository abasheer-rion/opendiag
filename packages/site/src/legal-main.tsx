import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "@opendiag/ui/styles.css";
import "./site.css";
import { Crash } from "./components/Crash.tsx";
import { Legal } from "./legal/Legal.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
const app = createRoot(root);
// Drawn before this script ends, so the first frame (held back for it) already has the page in it.
flushSync(() => app.render(
  <StrictMode>
    <Crash>
      <Legal page={document.body.dataset.page} />
    </Crash>
  </StrictMode>,
));
