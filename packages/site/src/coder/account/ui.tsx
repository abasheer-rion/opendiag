import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Icon } from "@opendiag/ui";

/** The whole screen: logo in the corner, one narrow column, small links at the bottom. */
export function AuthShell({ children }: { children: ReactNode }) {
  // The app behind cannot be tabbed into while this is up.
  useEffect(() => {
    const app = document.getElementById("root");
    app?.setAttribute("inert", "");
    return () => app?.removeAttribute("inert");
  }, []);
  // Outside the app's moving screens, so it covers the whole window.
  return createPortal(
    <div className="au" role="dialog" aria-modal="true" aria-label="Sign in">
      <a className="au-logo" href="#overview"><img src="/favicon.svg" alt="" width={20} height={20} />OpenDiag</a>
      <div className="au-main">{children}</div>
      <footer className="au-foot">
        <p><a href="/privacy/">Privacy</a><a href="/terms/">Terms</a><a href="/accessibility/">Accessibility</a></p>
        <p><a href="https://github.com/abasheer-rion/opendiag">GitHub</a><a href="https://github.com/abasheer-rion/opendiag/blob/main/LICENSE">Licence</a><a href="/credits/">Photo credits</a></p>
        <p>Not affiliated with BMW, Mercedes-Benz, Toyota or Lexus. Use at your own risk.</p>
      </footer>
    </div>,
    document.body,
  );
}

/** The outgoing step stays for its exit, on top of the incoming one, so there is never a blank frame. */
function useGhost() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    return () => {
      const parent = node?.parentElement;
      if (!node || !parent) return;
      const ghost = node.cloneNode(true) as HTMLDivElement;
      // Runs after React has finished, before the browser paints.
      queueMicrotask(() => {
        if (node.isConnected) return;
        ghost.classList.add("au-ghost");
        ghost.setAttribute("aria-hidden", "true");
        ghost.setAttribute("inert", "");
        ghost.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
        ghost.querySelectorAll<HTMLInputElement>("input[type=password]").forEach((n) => n.removeAttribute("value"));
        parent.appendChild(ghost);
        window.setTimeout(() => ghost.remove(), 200);
      });
    };
  }, []);
  return ref;
}

export function Screen({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  const ref = useGhost();
  return (
    <div className="au-screen" ref={ref}>
      <h1>{title}</h1>
      {lead && <div className="au-lead">{lead}</div>}
      {children}
    </div>
  );
}

export function Field({ label, value, onChange, type = "email", aside, error }: { label: string; value: string; onChange: (v: string) => void; type?: "email" | "code"; aside?: ReactNode; error?: string | undefined }) {
  const id = useId();
  const code = type === "code";
  return (
    <div className="au-field">
      <div className="au-label"><label htmlFor={id}>{label}</label>{aside}</div>
      <input id={id} className={code ? "au-input au-code" : "au-input"} type={code ? "text" : "email"} value={value} required autoFocus
        autoComplete={code ? "one-time-code" : "username"} inputMode={code ? "numeric" : "email"} maxLength={code ? 10 : 254}
        spellCheck={false} autoCapitalize="none" aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => onChange(code ? e.target.value.replace(/\D/g, "") : e.target.value)} />
      {error && <span className="au-error" id={`${id}-error`} role="alert">{error}</span>}
    </div>
  );
}

export function PasswordField({ label, value, onChange, fresh, focus, aside, error }: { label: string; value: string; onChange: (v: string) => void; fresh?: boolean; focus?: boolean; aside?: ReactNode; error?: string | undefined }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="au-field">
      <div className="au-label"><label htmlFor={id}>{label}</label>{aside}</div>
      <div className="au-pw">
        <input id={id} className="au-input" type={shown ? "text" : "password"} value={value} required autoFocus={focus}
          autoComplete={fresh ? "new-password" : "current-password"} spellCheck={false} autoCapitalize="none" aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="au-show" aria-controls={id} aria-pressed={shown} aria-label={shown ? "Hide password" : "Show password"} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>
      </div>
      {error && <span className="au-error" id={`${id}-error`} role="alert">{error}</span>}
    </div>
  );
}

export function Rules({ rules }: { rules: readonly { label: string; ok: boolean }[] }) {
  return (
    <ul className="au-rules">
      {rules.map((r) => <li key={r.label} className={r.ok ? "ok" : ""}><Icon name="check" size={14} />{r.label}<span className="coder-sr">{r.ok ? ", done" : ", not yet"}</span></li>)}
    </ul>
  );
}

/** Required before an account is made. The links open in a new tab so the form is not lost. */
export function Agree({ checked, onChange, error }: { checked: boolean; onChange: (v: boolean) => void; error?: string | undefined }) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (error) ref.current?.focus();
  }, [error]);
  const page = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noopener">{text}<span className="coder-sr"> (opens in a new tab)</span></a>
  );
  return (
    <div className="au-field">
      <div className="au-agree">
        <input ref={ref} id={id} type="checkbox" checked={checked} required aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} onChange={(e) => onChange(e.target.checked)} />
        <label htmlFor={id}>I agree to the {page("/terms/", "terms")} and {page("/privacy/", "privacy policy")}</label>
      </div>
      {error && <span className="au-error" id={`${id}-error`} role="alert">{error}</span>}
    </div>
  );
}

export function Submit({ busy, disabled, children }: { busy?: boolean; disabled?: boolean; children: ReactNode }) {
  return <Button variant="primary" size="lg" full type="submit" className="au-submit" aria-busy={busy || undefined} disabled={busy || disabled}>{children}</Button>;
}

export function TextButton({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return <Button variant="tertiary" size="sm" onClick={onClick} disabled={disabled}>{children}</Button>;
}

export function Notice({ tone = "bad", children }: { tone?: "bad" | "good" | "info"; children: ReactNode }) {
  return <div role={tone === "bad" ? "alert" : "status"}>{children ? <div className={`au-notice ${tone}`}>{children}</div> : null}</div>;
}

export function Who({ email, onChange }: { email: string; onChange: () => void }) {
  return (
    <div className="au-who">
      <span>{email}</span>
      <Button variant="tertiary" size="sm" onClick={onChange}>Change</Button>
    </div>
  );
}

export interface Problem { field?: string; message: string }

/** Busy state and where to show what went wrong. */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>();
  const run = (work: () => Promise<Problem | string | undefined>) => async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const out = await work();
      if (out) setProblem(typeof out === "string" ? { message: out } : out);
    } catch {
      setProblem({ message: "We could not reach the sign-in service. Check your connection and try again." });
    }
    setBusy(false);
  };
  return { busy, run, clear: () => setProblem(undefined), errorFor: (f: string) => (problem?.field === f ? problem.message : undefined), general: problem && !problem.field ? problem.message : undefined };
}

/** Counts down before another email can be asked for. */
export function useCooldown() {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const t = window.setTimeout(() => setLeft(left - 1), 1000);
    return () => window.clearTimeout(t);
  }, [left]);
  return { left, start: setLeft };
}
