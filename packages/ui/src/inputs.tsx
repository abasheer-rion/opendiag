// Form controls: text and search fields, selects, segmented choices, switches, checkboxes and tabs.
import { type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "./icons";

export function Input({ value, onChange, placeholder, type = "text", label, autoFocus }:
  { value: string; onChange: (v: string) => void; placeholder?: string; type?: string; label?: string; autoFocus?: boolean }) {
  const field = <input className="ui-input" type={type} value={value} placeholder={placeholder} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} aria-label={label ?? placeholder} />;
  return label ? <label className="ui-field"><span className="ui-field-label">{label}</span>{field}</label> : field;
}

export function SearchInput({ value, onChange, placeholder = "Search", autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
  return (
    <div className="ui-search">
      <Icon name="search" size={14} />
      <input type="search" value={value} placeholder={placeholder} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} aria-label={placeholder} />
      {value && <button className="ui-search-clear" aria-label="Clear" onClick={() => onChange("")}><Icon name="close" size={12} /></button>}
    </div>
  );
}

export function Select<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[]; label: string }) {
  return (
    <span className="ui-select">
      <select value={value} onChange={(e) => onChange(e.target.value as T)} aria-label={label}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <Icon name="chevronDown" size={13} />
    </span>
  );
}

/** Roving focus for a row of buttons: arrows, Home and End move and select. */
function rove(e: KeyboardEvent<HTMLElement>, select: (i: number) => void) {
  const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"];
  if (!keys.includes(e.key)) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const n = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (at + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
  e.preventDefault();
  items[n]?.focus();
  select(n);
}

export function Segmented<T extends string>({ value, onChange, options, label, size = "md" }:
  { value: T; onChange: (v: T) => void; options: readonly (readonly [T, ReactNode])[]; label?: string; size?: "sm" | "md" }) {
  return (
    <div className={`ui-seg ui-seg-${size}`} role="radiogroup" aria-label={label} onKeyDown={(e) => rove(e, (i) => options[i] && onChange(options[i][0]))}>
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} tabIndex={v === value || !options.some(([x]) => x === value) ? 0 : -1} className={v === value ? "on" : ""} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`ui-toggle ${on ? "on" : ""}`} onClick={() => onChange(!on)}><i /></button>;
}

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="ui-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="ui-check-box" aria-hidden><Icon name="check" size={11} /></span>
      <span>{label}</span>
    </label>
  );
}

/** Underlined choice buttons (pressed state, no panels), for ranges and views. Pass plain strings or [value, label] pairs. */
export function Tabs<T extends string>({ value, onChange, tabs, label }: { value: T; onChange: (v: T) => void; tabs: readonly (T | readonly [T, string])[]; label: string }) {
  const list = tabs.map((t) => (typeof t === "string" ? ([t, t] as const) : t));
  return (
    <div className="ui-tabs" role="group" aria-label={label}>
      {list.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={v === value} className={v === value ? "on" : ""} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}
