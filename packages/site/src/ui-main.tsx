import { StrictMode, useCallback, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { CommandPalette, Icon, Shell, Toaster, UIGallery, usePaletteHotkey, type NavGroup, type NavNode, type PaletteItem } from "@opendiag/ui";
import "@opendiag/ui/styles.css";
import "./site.css";
import { Crash } from "./components/Crash.tsx";
import { REPO } from "./data/content.ts";

const GALLERY = ["Tokens", "Text", "Buttons", "Inputs", "Filters and table", "Panels", "Status", "Overlays", "Motion", "Charts", "Icons", "Frame"];
const slug = (s: string) => `gal-${s.toLowerCase().replace(/[^a-z]+/g, "-")}`;

const NAV: NavGroup[] = [
  { id: "lib", label: "Library", items: [{ id: "gallery", label: "Gallery", icon: "palette", href: "#gal-tokens", children: GALLERY.map((s) => ({ id: slug(s), label: s, href: `#${slug(s)}` })) }] },
  {
    id: "site",
    label: "OpenDiag",
    items: [
      { id: "home", label: "Back to the site", icon: "home", href: "/" },
      { id: "repo", label: "Source on GitHub", icon: "external", href: REPO },
    ],
  },
];

function Page() {
  const [palette, setPalette] = useState(false);
  const open = useCallback(() => setPalette(true), []);
  usePaletteHotkey(open);
  const items = useMemo<PaletteItem[]>(
    () => [
      ...GALLERY.map((s) => ({ id: slug(s), title: s, icon: "palette", kind: "Gallery", run: () => void document.getElementById(slug(s))?.scrollIntoView() })),
      { id: "home", title: "Back to the site", icon: "home", kind: "Page", run: () => void (window.location.href = "/") },
    ],
    [],
  );
  const go = (n: NavNode) => {
    if (n.href?.startsWith("#")) document.getElementById(n.href.slice(1))?.scrollIntoView();
    else if (n.href) window.location.href = n.href;
  };
  return (
    <>
      <Shell
        brand={{ name: "OpenDiag", href: "/", badge: "UI" }}
        workspace={<span className="ui-label">Components and rules, live</span>}
        nav={NAV}
        activeId="gallery"
        onNavigate={go}
        search={{ label: "Search the library", onOpen: open }}
        sidebarFooter={<span className="ui-label"><Icon name="info" size={12} /> Readings here are simulated.</span>}
        wide
      >
        <UIGallery />
      </Shell>
      <CommandPalette open={palette} onClose={() => setPalette(false)} items={items} placeholder="Jump to a part of the library" />
      <Toaster />
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
const app = createRoot(root);
// Drawn before this script ends, so the first frame (held back for it) already has the page in it.
flushSync(() => app.render(
  <StrictMode>
    <Crash>
      <Page />
    </Crash>
  </StrictMode>,
));
