import { useRef, useState } from "react";
import { Button } from "@opendiag/ui";
import { MS } from "../lib/motion.ts";

const RESET_MS = 1800;

/** A code block with a copy button. The label flips to "Copied" for a moment, then goes back. */
export function CopyBlock({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const code = useRef<HTMLElement>(null);
  const timer = useRef<number | undefined>(undefined);

  const copy = async () => {
    window.clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
    } catch {
      // No clipboard access: select the text so the reader can copy it by hand.
      const sel = window.getSelection();
      if (code.current && sel) sel.selectAllChildren(code.current);
      setState("failed");
    }
    timer.current = window.setTimeout(() => setState("idle"), RESET_MS + MS.fade);
  };

  return (
    <div className="copyblock">
      <pre className="code-block" tabIndex={0} aria-label={label}>
        <code ref={code}>{text}</code>
      </pre>
      <span className="copy-btn" role="status">
        <Button size="sm" variant="secondary" icon={state === "done" ? "check" : "copy"} onClick={copy}>
          {state === "done" ? "Copied" : state === "failed" ? "Selected" : "Copy"}
        </Button>
      </span>
    </div>
  );
}
