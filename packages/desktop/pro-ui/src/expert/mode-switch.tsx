import type { Mode } from "./mode.ts";

/** Simple or Expert. Two buttons, one pressed. Changes what is shown, nothing the app may do. */
export function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (m: Mode) => void }) {
  return (
    <div className="ex-mode" role="group" aria-label="Screen style">
      {(["simple", "expert"] as const).map((m) => (
        <button key={m} type="button" aria-pressed={mode === m} className={mode === m ? "is-on" : ""} onClick={() => mode !== m && onChange(m)}>
          {m === "simple" ? "Simple" : "Expert"}
        </button>
      ))}
    </div>
  );
}
