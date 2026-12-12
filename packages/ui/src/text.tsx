// Text: headings, body text, labels, keys, values with units and changes.
// Numbers use tabular figures. A change always carries a sign and an arrow.
import type { ElementType, ReactNode } from "react";
import { Icon } from "./icons";
import { formatDelta, formatValue } from "./format";

export { MINUS, fmt } from "./format";

export type TextSize = "xs" | "sm" | "md" | "lg" | "xl" | "2xl" | "3xl";
export type TextTone = "default" | "secondary" | "muted" | "accent";

export function Heading({ level = 2, size, children, className = "" }: { level?: 1 | 2 | 3 | 4; size?: TextSize; children: ReactNode; className?: string }) {
  const Tag = `h${level}` as ElementType;
  const s = size ?? ({ 1: "2xl", 2: "xl", 3: "lg", 4: "md" } as const)[level];
  return <Tag className={`ui-h ui-fs-${s} ${className}`.trim()}>{children}</Tag>;
}

export function Text({ size = "md", tone = "default", as = "p", mono, tabular, children, className = "" }: {
  size?: TextSize; tone?: TextTone; as?: "p" | "span" | "div"; mono?: boolean; tabular?: boolean; children: ReactNode; className?: string;
}) {
  const Tag = as as ElementType;
  return <Tag className={`ui-text ui-fs-${size} ui-tone-${tone} ${mono ? "ui-mono" : ""} ${tabular ? "ui-tab" : ""} ${className}`.trim()}>{children}</Tag>;
}

/** A small label above a value. */
export function Label({ children }: { children: ReactNode }) {
  return <span className="ui-label">{children}</span>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="ui-kbd">{children}</kbd>;
}

/** A measured number with its unit, in tabular figures: 2 450 rpm, 92.4°C. The unit is quieter than the number. */
export function Value({ value, unit, digits = 0, className = "" }: { value: number | null | undefined; unit?: string; digits?: number; className?: string }) {
  const full = formatValue(value, unit, digits);
  if (value == null || !unit) return <span className={`ui-value ${className}`.trim()}>{full}</span>;
  const num = formatValue(value, undefined, digits);
  const tight = full === `${num}${unit}`;
  return (
    <span className={`ui-value ${className}`.trim()}>
      {num}<span className="ui-unit">{tight ? "" : " "}{unit}</span>
    </span>
  );
}

/** A change: always signed, with an arrow, never coloured as good or bad. Zero shows a flat bar and no sign. */
export function Delta({ value, digits = 1, unit, arrow = true, label }: { value: number | null | undefined; digits?: number; unit?: string; arrow?: boolean; label?: ReactNode }) {
  const d = formatDelta(value, digits, unit);
  if (value == null) return <span className="ui-delta flat">{d.text}</span>;
  return (
    <span className={`ui-delta ${d.dir}`}>
      {arrow && <Icon name={d.dir === "up" ? "arrowUpRight" : d.dir === "down" ? "arrowDownRight" : "flat"} size={13} />}
      {d.text}
      {label && <span className="ui-delta-label"> {label}</span>}
    </span>
  );
}
