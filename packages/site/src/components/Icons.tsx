// Line icons on a 24px grid. Decorative: the text next to each one carries the meaning.
import type { ReactNode } from "react";
import type { TileId } from "../data/content.ts";

function Svg({ children, size = 28 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export function TileIcon({ id, size }: { id: TileId; size?: number }) {
  switch (id) {
    case "faults":
      return (<Svg size={size}><path d="M12 3.5 21 19H3z" /><path d="M12 10v4" /><path d="M12 16.6v.2" /></Svg>);
    case "modules":
      return (<Svg size={size}><rect x="6" y="6" width="12" height="12" rx="2.5" /><path d="M9.5 3v3M14.5 3v3M9.5 18v3M14.5 18v3M3 9.5h3M3 14.5h3M18 9.5h3M18 14.5h3" /></Svg>);
    case "live":
      return (<Svg size={size}><path d="M3 12h4l2.5-6 4 12 2.5-6H21" /></Svg>);
    case "vehicle":
      return (<Svg size={size}><path d="M3.5 15.5v-3l2-4.5h11l3 4.5h1v3z" /><path d="M7.5 8v4.5h9" /><circle cx="7.5" cy="16.5" r="1.8" /><circle cx="16.5" cy="16.5" r="1.8" /></Svg>);
    case "readiness":
      return (<Svg size={size}><circle cx="12" cy="12" r="8.5" /><path d="m8.2 12.3 2.6 2.6 5-5.4" /></Svg>);
    case "backups":
      return (<Svg size={size}><rect x="3.5" y="4.5" width="17" height="5" rx="1.5" /><path d="M5.5 9.5V18a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5V9.5" /><path d="M10 13.5h4" /></Svg>);
    case "report":
      return (<Svg size={size}><path d="M6 3.5h8.5L18.5 8v12.5H6z" /><path d="M14 3.5V8.5h4.5" /><path d="M9 12.5h6.5M9 16h6.5" /></Svg>);
    case "link":
      return (<Svg size={size}><path d="M4 9.5a11 11 0 0 1 16 0" /><path d="M7 12.8a6.6 6.6 0 0 1 10 0" /><path d="M10 16a2.4 2.4 0 0 1 4 0" /><path d="M12 19.2v.2" /></Svg>);
  }
}

export function Chevron() {
  return (<Svg size={18}><path d="m6 9.5 6 6 6-6" /></Svg>);
}
