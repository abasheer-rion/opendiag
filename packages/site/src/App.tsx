import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, CommandPalette, Hero, SiteFooter, SiteHeader, Kbd, usePaletteHotkey, type NavNode, type PaletteItem } from "@opendiag/ui";
import { startReveal } from "./lib/reveal.ts";
import { BLOB, REPO } from "./data/content.ts";
import { Features } from "./components/Features.tsx";
import { Signal, Why } from "./components/Why.tsx";
import { Adapters } from "./components/Adapters.tsx";
import { Cars } from "./components/Cars.tsx";
import { Tested } from "./components/Tested.tsx";
import { Download } from "./components/Download.tsx";
import { Faq } from "./components/Faq.tsx";
import { ThemeToggle } from "./components/ThemeToggle.tsx";

const LINKS: NavNode[] = [
  { id: "coder", label: "Web coder", href: "/coder/" },
  { id: "why", label: "Why", href: "#why" },
  { id: "cars", label: "Cars", href: "#cars" },
  { id: "tested", label: "Tested", href: "#tested" },
  { id: "faq", label: "FAQ", href: "#faq" },
];

const SECTIONS: readonly [id: string, title: string, icon: string][] = [
  ["why", "Why", "info"],
  ["features", "What it does", "sparkle"],
  ["adapters", "Adapters", "wifi"],
  ["cars", "Supported cars", "car"],
  ["tested", "What was tested", "checkCircle"],
  ["get", "Get the app", "download"],
  ["faq", "Questions", "info"],
];

export function App() {
  const [palette, setPalette] = useState(false);
  useEffect(() => startReveal(), []);
  const open = useCallback(() => setPalette(true), []);
  usePaletteHotkey(open);

  const items = useMemo<PaletteItem[]>(
    () => [
      ...SECTIONS.map(([id, title, icon]) => ({ id, title, icon, kind: "Section", run: () => void (window.location.hash = id) })),
      { id: "coder", title: "Web coder", icon: "wrench", kind: "Page", run: () => void (window.location.href = "/coder/") },
      { id: "ui", title: "UI library", icon: "palette", kind: "Page", run: () => void (window.location.href = "/ui/") },
      { id: "github", title: "OpenDiag on GitHub", icon: "external", kind: "Link", run: () => void (window.location.href = REPO) },
    ],
    [],
  );

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <SiteHeader
        brand={{ name: "OpenDiag", href: "#top", badge: "Early" }}
        links={LINKS}
        actions={
          <>
            <Button variant="tertiary" size="sm" icon="search" onClick={open} title="Search">
              Search <Kbd>{"⌘K"}</Kbd>
            </Button>
            <ThemeToggle />
            <Button variant="secondary" size="sm" href={REPO}>
              GitHub
            </Button>
          </>
        }
      />
      <main id="main" tabIndex={-1}>
        <span id="top" />
        <Hero
          eyebrow={<Badge tone="accent">Early: not yet tried on a real car</Badge>}
          title="It's your car. Read it yourself."
          lead="OpenDiag is a free, open-source tool for fault codes and live data."
          actions={
            <>
              <Button variant="primary" size="lg" href="/coder/" icon="wrench">
                Try the web coder
              </Button>
              <Button variant="secondary" size="lg" href="/coder/#demo" icon="eye">
                See a demo
              </Button>
              <Button variant="secondary" size="lg" href={REPO} icon="external">
                Read the code
              </Button>
            </>
          }
        />
        <Signal />
        <Why />
        <Features />
        <Adapters />
        <Cars />
        <Tested />
        <Download />
        <Faq />
      </main>
      <SiteFooter>
        <ul className="foot-links">
          <li><a href={REPO}>GitHub</a></li>
          <li><a href={`${BLOB}/LICENSE`}>Licence</a></li>
          <li><a href="/THIRD_PARTY_NOTICES.txt">Notices</a></li>
          <li><a href="/credits/">Photo credits</a></li>
          <li><a href="/coder/">Web coder</a></li>
        </ul>
        <p>Not affiliated with BMW, Mercedes-Benz, Toyota or Lexus. Use at your own risk.</p>
      </SiteFooter>
      <CommandPalette open={palette} onClose={() => setPalette(false)} items={items} placeholder="Jump to" />
    </>
  );
}
