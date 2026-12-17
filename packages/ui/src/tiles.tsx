// Small dashboard pieces: a plain icon for rows, and a widget tile that is a link when it leads somewhere.
import type { ReactNode } from "react";
import { Icon } from "./icons";

/** A plain line icon beside a row or a page title, with no box. Decoration only: the words next to it carry the meaning. */
export function Bubble({ icon, size = "md" }: { icon: string; size?: "sm" | "md" | "lg" }) {
  return <span className={`ui-bubble ui-bubble-${size}`} aria-hidden><Icon name={icon} size={size === "sm" ? 18 : size === "lg" ? 24 : 20} /></span>;
}

/** The colour family a widget washes itself in, by its icon. */
const TINTS: Record<string, string> = {
  engine: "red", alert: "red",
  calendar: "violet", wrench: "violet", cards: "violet",
  battery: "green", bolt: "green",
  road: "blue", gauge: "blue", obd: "blue", car: "blue",
  fuel: "clay", megaphone: "clay",
  chip: "teal", sliders: "teal", module: "teal", chart: "teal",
  report: "rose", file: "rose", palette: "rose",
};

/** A widget's icon, built into its top-left corner: large, cut off by the edge and fading out over a wash of its colour.
    Goes first inside an element with the class `ui-has-art`. */
export function Art({ icon }: { icon: string }) {
  return <span className={`ui-art ui-art-${TINTS[icon] ?? "slate"}`} aria-hidden><Icon name={icon} /></span>;
}

/** One widget: an icon, a label and one value. With `href` the whole tile is the link. */
export function Tile({ icon, label, href, warn = false, wide = false, children }:
  { icon: string; label: ReactNode; href?: string; warn?: boolean; wide?: boolean; children?: ReactNode }) {
  const cls = `ui-tile ui-has-art${wide ? " wide" : ""}${warn ? " warn" : ""}${children === undefined ? " action" : ""}`;
  const inner = (
    <>
      <Art icon={icon} />
      <span className="ui-tile-label">{label}</span>
      {children !== undefined && <span className="ui-tile-value">{children}</span>}
    </>
  );
  return href ? <a className={cls} href={href}>{inner}</a> : <div className={cls}>{inner}</div>;
}
