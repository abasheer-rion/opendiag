// Where a floating panel (tooltip, menu) goes, without a positioning library.
// Pure: takes rectangles, returns coordinates and the origin the pop animation grows from.

export type Side = "top" | "bottom" | "left" | "right";
export type Align = "start" | "center" | "end";
export type Placement = Side | `${Side}-${"start" | "end"}`;

export interface Rect { left: number; top: number; width: number; height: number }
export interface Size { width: number; height: number }

function split(p: Placement): [Side, Align] {
  const [side, align] = p.split("-") as [Side, Align | undefined];
  return [side, align ?? "center"];
}

const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };

function raw(anchor: Rect, float: Size, side: Side, align: Align, gap: number): { x: number; y: number } {
  const cx = anchor.left + anchor.width / 2, cy = anchor.top + anchor.height / 2;
  let x: number, y: number;
  if (side === "top" || side === "bottom") {
    y = side === "top" ? anchor.top - float.height - gap : anchor.top + anchor.height + gap;
    x = align === "start" ? anchor.left : align === "end" ? anchor.left + anchor.width - float.width : cx - float.width / 2;
  } else {
    x = side === "left" ? anchor.left - float.width - gap : anchor.left + anchor.width + gap;
    y = align === "start" ? anchor.top : align === "end" ? anchor.top + anchor.height - float.height : cy - float.height / 2;
  }
  return { x, y };
}

export interface Placed { x: number; y: number; side: Side; origin: string }

/** Flip to the other side if the first choice overflows, then shift inside the viewport. */
export function place(anchor: Rect, float: Size, viewport: Size, placement: Placement = "bottom", gap = 6, margin = 8): Placed {
  let [side, align] = split(placement);
  let p = raw(anchor, float, side, align, gap);
  const overflows = (q: { x: number; y: number }, s: Side) =>
    s === "top" ? q.y < margin : s === "bottom" ? q.y + float.height > viewport.height - margin : s === "left" ? q.x < margin : q.x + float.width > viewport.width - margin;
  if (overflows(p, side)) {
    const flipped = raw(anchor, float, OPPOSITE[side], align, gap);
    if (!overflows(flipped, OPPOSITE[side])) { side = OPPOSITE[side]; p = flipped; }
  }
  const x = Math.max(margin, Math.min(p.x, viewport.width - float.width - margin));
  const y = Math.max(margin, Math.min(p.y, viewport.height - float.height - margin));
  return { x, y, side, origin: originFor(side, align) };
}

/** The transform-origin for the pop animation: the corner or edge nearest the trigger. */
export function originFor(side: Side, align: Align): string {
  if (side === "bottom" || side === "top") {
    const v = side === "bottom" ? "top" : "bottom";
    const h = align === "start" ? "left" : align === "end" ? "right" : "center";
    return `${h} ${v}`;
  }
  const h = side === "right" ? "left" : "right";
  const v = align === "start" ? "top" : align === "end" ? "bottom" : "center";
  return `${h} ${v}`;
}

/** The tallest a card can be without covering its word: the larger space above or below it. */
export function cardMaxHeight(anchor: { top: number; height: number }, viewportHeight: number, gap = 6, margin = 8): number {
  const above = anchor.top - gap - margin;
  const below = viewportHeight - anchor.top - anchor.height - gap - margin;
  return Math.max(0, Math.floor(Math.max(above, below)));
}
