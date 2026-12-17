// Layout and display pieces: page headers, panels, stats, key-value grids, badges, status,
// meters, settings rows, empty and loading states. Nothing here uses red or green to say good or bad.
import type { ReactNode } from "react";
import { Icon } from "./icons";
import { Vx } from "./vars";
import { Art, Bubble } from "./tiles";

/** Page header: title, optional description and actions on the right. */
export function PageHeader({ title, description, actions, eyebrow, icon }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode; icon?: string }) {
  return (
    <header className="ui-pagehead">
      {eyebrow && <div className="ui-eyebrow">{eyebrow}</div>}
      <div className="ui-pagehead-row">
        {icon && <Bubble icon={icon} size="lg" />}
        <h1>{title}</h1>
        {actions && <div className="ui-pagehead-actions">{actions}</div>}
      </div>
      {description && <p className="ui-pagehead-desc">{description}</p>}
    </header>
  );
}

/** A card: a title row with optional actions, the body, an optional footer. */
export function Panel({ title, icon, actions, footer, children, span = 1, flush = false }:
  { title?: ReactNode; icon?: string; actions?: ReactNode; footer?: ReactNode; children: ReactNode; span?: 1 | 2 | 3; flush?: boolean }) {
  return (
    <section className={`ui-panel ${span > 1 ? `span${span}` : ""} ${flush ? "flush" : ""} ${icon ? "ui-has-art" : ""}`.replace(/\s+/g, " ").trim()}>
      {icon && <Art icon={icon} />}
      {(title || actions) && <div className="ui-panel-head">{title && <h2>{title}</h2>}{actions}</div>}
      {children}
      {footer && <div className="ui-panel-foot">{footer}</div>}
    </section>
  );
}

export function Grid({ cols = 3, children }: { cols?: 1 | 2 | 3 | 4; children: ReactNode }) {
  return <div className={`ui-grid ui-grid-${cols}`}>{children}</div>;
}

/** A reading: a small label, a large value, and an optional change or note below. */
export function Stat({ label, value, sub, size = "md" }: { label: ReactNode; value: ReactNode; sub?: ReactNode; size?: "sm" | "md" | "lg" }) {
  return (
    <div className={`ui-stat ui-stat-${size}`}>
      <div className="ui-stat-label">{label}</div>
      <div className="ui-stat-value">{value}</div>
      {sub && <div className="ui-stat-sub">{sub}</div>}
    </div>
  );
}

/** A grid of label over value. */
export function KeyValues({ items, cols = 4 }: { items: readonly (readonly [ReactNode, ReactNode])[]; cols?: 2 | 3 | 4 }) {
  return (
    <dl className={`ui-kv cols-${cols}`}>
      {items.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

/** A section with a heading and a hairline under it. */
export function Section({ title, children, actions }: { title: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="ui-section">
      <div className="ui-sec-head"><h2>{title}</h2>{actions}</div>
      {children}
    </section>
  );
}

export type BadgeTone = "neutral" | "accent" | "warn" | "alert" | "dark";

export function Badge({ children, tone = "neutral", icon }: { children: ReactNode; tone?: BadgeTone; icon?: string }) {
  return <span className={`ui-badge ui-badge-${tone}`}>{icon && <Icon name={icon} size={11} />}{children}</span>;
}

export type StatusTone = "ok" | "warn" | "alert" | "info" | "neutral";

/** A status word with a dot and a shape. The word carries the meaning; colour only helps. */
export function Status({ value, tone = "neutral" }: { value: ReactNode; tone?: StatusTone }) {
  return <span className={`ui-status ui-status-${tone}`}><i aria-hidden />{value}</span>;
}

export function Divider({ vertical }: { vertical?: boolean }) {
  return vertical ? <span className="ui-vsep" aria-hidden /> : <hr className="ui-divider" />;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** A filled bar out of 100%, with an optional marker (for example, the limit). */
export function Meter({ value, marker, label }: { value: number; marker?: number; label?: string }) {
  return (
    <Vx className="ui-meter" vars={{ "--ui-w": clamp01(value), "--ui-m": marker == null ? null : clamp01(marker) }} role="meter" aria-valuemin={0} aria-valuemax={1} aria-valuenow={value} aria-label={label}>
      <i />
      {marker != null && <b />}
    </Vx>
  );
}

/** A "share of total" bar: each row's share sits after the shares of the rows above it. */
export function ShareBar({ share, offset }: { share: number; offset: number }) {
  return (
    <span className="ui-share">
      <span className="ui-share-pct">{(share * 100).toFixed(1)}%</span>
      <Vx as="span" className="ui-share-track" vars={{ "--ui-w": Math.max(clamp01(share), 0.004), "--ui-m": clamp01(offset) }}><i /></Vx>
    </span>
  );
}

/** A settings row: label and help on the left, the control on the right. */
export function SettingsRow({ label, help, children }: { label: ReactNode; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="ui-srow">
      <div className="ui-srow-l">
        <div className="ui-srow-label">{label}</div>
        {help && <div className="ui-srow-help">{help}</div>}
      </div>
      <div className="ui-srow-r">{children}</div>
    </div>
  );
}

export function EmptyState({ title, children, action, icon = "info" }: { title: string; children?: ReactNode; action?: ReactNode; icon?: string }) {
  return (
    <div className="ui-empty">
      <span className="ui-empty-icon"><Icon name={icon} size={18} /></span>
      <div className="ui-empty-title">{title}</div>
      {children && <div className="ui-empty-body">{children}</div>}
      {action}
    </div>
  );
}

/** A grey placeholder block while data loads. Size it with the width and height props (set from script). */
export function Skeleton({ width = "100%", height = 14, round }: { width?: number | string; height?: number; round?: boolean }) {
  return <Vx as="span" className={`ui-skel ${round ? "round" : ""}`.trim()} vars={{ "--ui-width": typeof width === "number" ? `${width}px` : width, "--ui-size": `${height}px` }} aria-hidden />;
}
