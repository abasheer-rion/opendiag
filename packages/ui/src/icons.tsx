// A small stroke icon set, 16px, drawn on a 16 grid, currentColor throughout.
// The generic icons follow Parity; the car and diagnostic ones are OpenDiag's own drawings.
import { useState, type ReactNode } from "react";

const paths: Record<string, ReactNode> = {
  // generic
  home: <path d="M2.5 7 8 2.5 13.5 7v6a.5.5 0 0 1-.5.5H10v-4H6v4H3a.5.5 0 0 1-.5-.5z" />,
  chart: <path d="M2 13.5h12M3.5 11 6.5 7l2.5 2.5L13 4.5" />,
  list: <path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01" />,
  compare: <path d="M4 2.5v11M12 2.5v11M4 5.5h4M8 10.5h4" />,
  flask: <path d="M6 2.5h4M6.5 2.5v4L3 12.5a1 1 0 0 0 .9 1.5h8.2a1 1 0 0 0 .9-1.5L9.5 6.5v-4M4.8 9.5h6.4" />,
  compass: <><circle cx="8" cy="8" r="5.5" /><path d="m10.5 5.5-1.5 3.5-3.5 1.5 1.5-3.5z" /></>,
  signal: <path d="M3 13V10M6.3 13V7.5M9.7 13V5M13 13V2.5" />,
  catalog: <path d="M3 2.5h7.5L13 5v8.5H3zM10.5 2.5V5H13M5.5 8h5M5.5 10.5h5" />,
  database: <><ellipse cx="8" cy="4" rx="5" ry="1.8" /><path d="M3 4v8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V4M3 8c0 1 2.2 1.8 5 1.8S13 9 13 8" /></>,
  pulse: <path d="M1.5 8.5h3l1.5-3 2.5 6 1.5-3h4.5" />,
  book: <path d="M8 4.2C6.8 3.2 4.8 2.8 2.5 3v9.5c2.3-.2 4.3.2 5.5 1.2 1.2-1 3.2-1.4 5.5-1.2V3c-2.3-.2-4.3.2-5.5 1.2zM8 4.2v9.5" />,
  gear: <><circle cx="8" cy="8" r="2" /><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M3.6 12.4l1.2-1.2M11.2 4.8l1.2-1.2" /></>,
  search: <><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></>,
  bookmark: <path d="M4 2.5h8v11L8 10.5l-4 3z" />,
  chevronLeft: <path d="M10 3.5 5.5 8l4.5 4.5" />,
  chevronRight: <path d="M6 3.5 10.5 8 6 12.5" />,
  chevronDown: <path d="M4 6l4 4 4-4" />,
  menu: <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />,
  arrowUp: <path d="M8 13V3.5M4 7.5l4-4 4 4" />,
  arrowDown: <path d="M8 3v9.5M4 8.5l4 4 4-4" />,
  arrowRight: <path d="M3 8h10M9 4l4 4-4 4" />,
  arrowUpRight: <path d="M5 11 11 5M6 5h5v5" />,
  arrowDownRight: <path d="M5 5l6 6M11 6v5H6" />,
  flat: <path d="M3 8h10" />,
  graph: <path d="M2 12.5 6 8l3 2.5 5-6" />,
  table: <path d="M2.5 3h11v10h-11zM2.5 6.5h11M2.5 10h11M7 3v10" />,
  user: <><circle cx="8" cy="5.5" r="2.7" /><path d="M2.8 13.5c.8-2.4 2.8-3.7 5.2-3.7s4.4 1.3 5.2 3.7" /></>,
  moon: <path d="M12.8 9.8A5.3 5.3 0 0 1 6.2 3.2a5.3 5.3 0 1 0 6.6 6.6z" />,
  sun: <><circle cx="8" cy="8" r="2.8" /><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" /></>,
  keyboard: <path d="M1.5 4.5h13v7h-13zM4 7h.01M6.5 7h.01M9 7h.01M11.5 7h.01M5 9.5h6" />,
  info: <><circle cx="8" cy="8" r="5.8" /><path d="M8 7.2v3.8M8 5h.01" /></>,
  alert: <path d="M8 2.5 14 13H2zM8 6.5v3M8 11.3h.01" />,
  pencil: <path d="M10.8 2.7a1.4 1.4 0 0 1 2 2L5.5 12l-3 1 1-3zM9.5 4l2 2" />,
  eye: <path d="M1.5 8c1-2.4 3.6-4.5 6.5-4.5s5.5 2.1 6.5 4.5c-1 2.4-3.6 4.5-6.5 4.5S2.5 10.4 1.5 8zM8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z" />,
  eyeOff: <path d="M2 2l12 12M6.6 6.7A2 2 0 0 0 9.3 9.4M4.3 4.4C2.9 5.4 2 6.8 1.5 8c1 2.4 3.6 4.5 6.5 4.5 1.3 0 2.5-.4 3.5-1M7 3.6c.3 0 .7-.1 1-.1 2.9 0 5.5 2.1 6.5 4.5-.3.8-.8 1.6-1.4 2.3" />,
  check: <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />,
  checkCircle: <><circle cx="8" cy="8" r="6" /><path d="M5.5 8.2 7.2 9.9 10.5 6.3" /></>,
  filter: <path d="M2.5 4h11M4.5 8h7M6.5 12h3" />,
  calendar: <path d="M2.5 4h11v9.5h-11zM2.5 7h11M5.5 2.5v3M10.5 2.5v3" />,
  sort: <path d="M5 3v10M2.8 10.8 5 13l2.2-2.2M11 13V3M8.8 5.2 11 3l2.2 2.2" />,
  plus: <path d="M8 3v10M3 8h10" />,
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  download: <path d="M8 2.5v8M4.8 7.5 8 10.7l3.2-3.2M3 13.5h10" />,
  copy: <path d="M5.5 5.5h7v8h-7zM3.5 10.5v-8h7" />,
  dots: <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />,
  sparkle: <path d="M8 2.5 9.3 6.7 13.5 8 9.3 9.3 8 13.5 6.7 9.3 2.5 8 6.7 6.7z" />,
  palette: <><circle cx="8" cy="8" r="5.8" /><path d="M5.2 7.2h.01M7.2 5h.01M10.2 5.6h.01M8.5 11c0-1 .8-1.7 1.8-1.7H13" /></>,
  external: <path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4" />,
  refresh: <path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3" />,
  lock: <path d="M4 7h8v6.5H4zM5.5 7V5a2.5 2.5 0 0 1 5 0v2" />,
  play: <path d="M5 3.5v9l7.5-4.5z" />,
  stop: <path d="M4 4h8v8H4z" />,
  pause: <path d="M4.5 3.5h2.5v9H4.5zM9 3.5h2.5v9H9z" />,
  record: <circle cx="8" cy="8" r="4" />,
  trash: <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.6 9.5h6.8L12 4M6.5 6.5v4.5M9.5 6.5v4.5" />,
  upload: <path d="M8 10.5v-8M4.8 5.7 8 2.5l3.2 3.2M3 13.5h10" />,
  image: <path d="M2.5 3h11v10h-11zM2.5 11 6 7.5l3 3 2-2 2.5 2.5M10.5 6h.01" />,
  cards: <path d="M2.5 3h4.5v4H2.5zM9 3h4.5v4H9zM2.5 9h4.5v4H2.5zM9 9h4.5v4H9z" />,
  rows: <path d="M2.5 3h11v4h-11zM2.5 9h11v4h-11z" />,
  dense: <path d="M2.5 3h11M2.5 6.3h11M2.5 9.7h11M2.5 13h11" />,
  wifiOff: <path d="M2 6.2a8 8 0 0 1 12 0M4.2 8.8a5 5 0 0 1 7.6 0M6.4 11.3a2 2 0 0 1 3.2 0M8 13.3h.01M2.5 2l11 12" />,
  ethernetOff: <path d="M2.5 3.5h11v6.5h-3v2h-5v-2h-3zM5.5 6v2M8 6v2M10.5 6v2M2 2l12 12" />,
  carOff: <path d="M2 10.5V8l1.2-3a1 1 0 0 1 .9-.5h7.8a1 1 0 0 1 .9.5L14 8v2.5M2 10.5h12M2 10.5v1.8M14 10.5v1.8M2 2l12 12" />,
  // car and diagnostics
  fuel: <path d="M3 13.5V3.5a1 1 0 0 1 1-1h4.5a1 1 0 0 1 1 1v10M2 13.5h8.5M5 5.5h2.5M9.5 7.5h1.5a1 1 0 0 1 1 1v2.7a1 1 0 0 0 2 0V5.5L12.2 3.7" />,
  road: <path d="M5.2 2.5 2.5 13.5M10.8 2.5l2.7 11M8 3v1.8M8 7.1v1.8M8 11.2V13" />,
  clock: <><circle cx="8" cy="8" r="5.8" /><path d="M8 4.8V8l2.3 1.5" /></>,
  megaphone: <path d="M2.5 6.5h2.2L12 3v10L4.7 9.5H2.5zM4.7 9.5l1 4h1.8l-.7-3.2M14 6.5v3" />,
  chip: <path d="M4 4h8v8H4zM6.5 6.5h3v3h-3zM6 4V2M10 4V2M6 14v-2M10 14v-2M4 6H2M4 10H2M14 6h-2M14 10h-2" />,
  sliders: <path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6M10 3v3M6 10v3" />,
  file: <path d="M4 2h5.5L12.5 5v9H4zM9.5 2v3h3" />,
  obd: <path d="M2.5 4.5h11l-1.4 6.5H3.9zM6 7h.01M8 7h.01M10 7h.01M7 9h.01M9 9h.01M8 11v3" />,
  gauge: <path d="M2.5 11.5a5.5 5.5 0 1 1 11 0M8 11.5l2.6-4.2M8 11.5h.01" />,
  engine: <path d="M3 6.5h2L6 5h3.5l1 1.5H12V8h1.5v2.5H12V12H9.5l-1 1.5h-3L4.5 12H3zM1.5 8.5H3" />,
  battery: <path d="M2 5h10.5v6H2zM12.5 7h1.5v2h-1.5M5 8h3M6.5 6.5v3" />,
  wrench: <path d="M9.8 2.3a3.2 3.2 0 0 0-3.4 4.2L2.5 10.4a1.4 1.4 0 0 0 2 2l3.9-3.9a3.2 3.2 0 0 0 4.2-3.4l-2 2-1.6-.4-.4-1.6z" />,
  wrenchOff: <path d="M9.8 2.3a3.2 3.2 0 0 0-3.4 4.2L2.5 10.4a1.4 1.4 0 0 0 2 2l3.9-3.9a3.2 3.2 0 0 0 4.2-3.4l-2 2-1.6-.4-.4-1.6zM2 2l12 12" />,
  shield: <path d="M8 2 3 4v4c0 3 2 5 5 6.2 3-1.2 5-3.2 5-6.2V4zM6 8l1.6 1.6L10.4 6.6" />,
  wifi: <path d="M2 6.2a8 8 0 0 1 12 0M4.2 8.8a5 5 0 0 1 7.6 0M6.4 11.3a2 2 0 0 1 3.2 0M8 13.3h.01" />,
  ethernet: <path d="M2.5 3.5h11v6.5h-3v2h-5v-2h-3zM5.5 6v2M8 6v2M10.5 6v2" />,
  bluetooth: <path d="M4.5 5l7 6-3.5 3V2l3.5 3-7 6" />,
  report: <path d="M3.5 2h6.5l2.5 2.5V14h-9zM10 2v2.5h2.5M5.5 6h2M5.5 8.5h5M5.5 11h5" />,
  bolt: <path d="M9 1.5 3.5 9h3.8L6.8 14.5 12.5 7H8.7z" />,
  car: <path d="M2 10.5V8l1.2-3a1 1 0 0 1 .9-.5h7.8a1 1 0 0 1 .9.5L14 8v2.5M2 10.5h12M2 10.5v1.8M14 10.5v1.8M4.5 8h.01M11.5 8h.01" />,
  thermometer: <path d="M7 9.5V3a1 1 0 0 1 2 0v6.5a2.5 2.5 0 1 1-2 0zM8 7v4" />,
  module: <path d="M3 3.5h10v9H3zM5.5 3.5V2M8 3.5V2M10.5 3.5V2M5.5 14v-1.5M8 14v-1.5M10.5 14v-1.5M6 7h4v2.5H6z" />,
  backup: <path d="M3 5.5 8 3l5 2.5v5L8 13l-5-2.5zM3 5.5 8 8l5-2.5M8 8v5" />,
  cap: <path d="M1.5 6 8 3l6.5 3L8 9zM4 7.2v3.3c1 .9 2.5 1.5 4 1.5s3-.6 4-1.5V7.2M14.5 6v3.5" />,
  quote: <path d="M3 9.5h3v3.5H3V9q0-3.5 3-5M10 9.5h3v3.5h-3V9q0-3.5 3-5" />,
  team: <><circle cx="6" cy="6" r="2.2" /><circle cx="11.2" cy="6.5" r="1.7" /><path d="M2 13c.6-2 2.2-3.2 4-3.2s3.4 1.2 4 3.2M10.5 9.8c1.6 0 2.9 1 3.5 2.7" /></>,
};

export function Icon({ name, size = 16, className }: { name: string; size?: number; className?: string }) {
  // An icon that changes where it stands scales and fades in. One that is merely mounted does not move.
  const [s, setS] = useState({ name, n: 0, swapping: false });
  if (s.name !== name) setS({ name, n: s.n + 1, swapping: true });
  return (
    <svg key={s.n} onAnimationEnd={s.swapping ? () => setS({ ...s, swapping: false }) : undefined} className={`icon ${s.swapping ? "ui-icon-swap" : ""} ${className ?? ""}`.replace(/\s+/g, " ").trim()} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[name] ?? null}
    </svg>
  );
}

export const ICON_NAMES = Object.keys(paths);
export const DIAGNOSTIC_ICONS = ["obd", "gauge", "engine", "battery", "wrench", "wrenchOff", "shield", "wifi", "ethernet", "bluetooth", "report", "bolt", "car", "thermometer", "module", "backup"] as const;
