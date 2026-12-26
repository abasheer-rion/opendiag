import { useState, type ReactNode } from "react";
import { Button } from "@opendiag/ui";
import { dismiss, wasDismissed } from "../lib/notice.ts";

/**
 * A quiet bar under the header. It reads its saved state before the first paint, so nothing moves when the page loads.
 * Dismissing removes it and remembers that for this id. Change the id to bring it back for a new message.
 */
export function StatusNotice({ id, children }: { id: string; children: ReactNode }) {
  const [gone, setGone] = useState(() => wasDismissed(id));
  if (gone) return null;
  const close = () => {
    dismiss(id);
    setGone(true);
    // The button is about to disappear: keep the keyboard's place on the page instead of dropping it.
    document.getElementById("main")?.focus({ preventScroll: true });
  };
  return (
    <section className="notice-wrap wrap" aria-label="Notice">
      <div className="notice">
        <p><strong>Notice:</strong> {children}</p>
        <Button variant="ghost" size="sm" onClick={close} aria-label="Dismiss notice">Dismiss</Button>
      </div>
    </section>
  );
}
