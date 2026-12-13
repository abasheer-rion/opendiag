import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, CommandPalette, Icon, IconButton, Menu, Shell, Status, Toaster, flattenNav, getTheme, setTheme, usePaletteHotkey } from "@opendiag/ui";
import type { NavNode, PaletteItem, Theme } from "@opendiag/ui";
import { SimSession } from "./data/session.ts";
import type { ModuleRow, ScanProgress } from "./data/session.ts";
import { getBridge } from "./data/bridge.ts";
import type { OpenDiagApi } from "./data/bridge.ts";
import { linkWord } from "./data/desktop-source.ts";
import type { DiagSource } from "./data/source.ts";
import { plainError } from "./data/errors.ts";
import { Page, ScanBar } from "./bits.tsx";
import type { Loaded } from "./bits.tsx";
import { Backups, Coding, Compare, DesktopConnect, Doctor, FaultDetail, Faults, Home, ModuleScreen, Modules, Prefs, Readiness, Vehicle } from "./screens.tsx";
import type { Nav, Scan } from "./screens.tsx";
import { Live } from "./Live.tsx";
import type { Recorder } from "./Live.tsx";
import { Report } from "./Report.tsx";
import { adapterStatus, buildNav, hex, navIdFor, screenForNav, shortName } from "./screen.ts";
import type { Screen } from "./screen.ts";

export function App() {
  // In the Mac app the page gets window.opendiag. In a browser it does not, and the simulator runs in the page.
  const [bridge] = useState<OpenDiagApi | undefined>(() => getBridge());
  const [source, setSource] = useState<DiagSource | undefined>(() => (bridge ? undefined : new SimSession()));
  const [stack, setStack] = useState<Screen[]>([bridge ? { name: "connect" } : { name: "home" }]);
  const [theme, setThemeState] = useState<Theme>(getTheme);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const screen = stack[stack.length - 1] as Screen;
  const [again, setAgain] = useState(0);
  const scan = useScan(source, again);
  // Kept above the screens so a recording is not lost by looking elsewhere.
  const [recorder] = useState<Recorder>({});
  const link = useLinkWord(source?.kind === "enet" ? bridge : undefined);

  const go = (s: Screen) => {
    setStack((st) => [...st, s]);
    window.scrollTo(0, 0);
  };
  /** A sidebar choice starts a new trail: the back button is for going into a detail and out again. */
  const jump = (s: Screen) => {
    setStack([s]);
    window.scrollTo(0, 0);
  };
  const back = stack.length > 1 ? () => setStack((st) => st.slice(0, -1)) : undefined;
  const disconnect = () => {
    // Closing the link frees the adapter again.
    if (source) void source.disconnect();
    setSource(undefined);
    setStack([{ name: "connect" }]);
  };
  const changeTheme = (t: Theme) => {
    setTheme(t);
    setThemeState(t);
  };

  const nav = useMemo(() => buildNav({ desktop: bridge !== undefined, caps: source?.caps, mods: scan.mods.data, enet: source?.kind === "enet" }), [bridge, source, scan.mods.data]);
  const onNavigate = (n: NavNode) => {
    const s = screenForNav(n.id, scan.mods.data);
    if (s) jump(s);
  };

  // Move focus to the new screen's title so keyboard and screen reader users are not left on a removed control.
  const first = useRef(true);
  const key = `${screen.name}:${"mod" in screen ? screen.mod.address : ""}:${"fault" in screen ? screen.fault.code : ""}`;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const h = document.querySelector<HTMLElement>(".ui-main h1");
    if (!h) return;
    h.tabIndex = -1;
    h.focus({ preventScroll: true });
  }, [key]);

  const items: PaletteItem[] = useMemo(() => {
    const out: PaletteItem[] = flattenNav(nav)
      .filter(({ node }) => !node.id.startsWith("faults:"))
      .map(({ node }) => ({ id: node.id, title: node.label, kind: "Screen", ...(node.icon ? { icon: node.icon } : {}), run: () => onNavigate(node) }));
    for (const m of scan.mods.data ?? []) {
      out.push({ id: `mod:${m.address}`, title: shortName(m.name), kind: "Module", sub: `0x${hex(m.address)}`, icon: "module", run: () => jump({ name: "module", mod: m }) });
    }
    out.push({ id: "theme", title: theme === "dark" ? "Switch to the light theme" : "Switch to the dark theme", kind: "Action", icon: theme === "dark" ? "sun" : "moon", run: () => changeTheme(theme === "dark" ? "light" : "dark") });
    return out;
  }, [nav, scan.mods.data, theme]);
  usePaletteHotkey(() => setPaletteOpen(true));

  const st = adapterStatus(source?.kind, link);

  return (
    <>
      <Shell
        brand={{ name: "OpenDiag", onClick: () => (source ? jump({ name: "home" }) : undefined) }}
        workspace={<Workspace source={source} desktop={bridge !== undefined} onDisconnect={disconnect} />}
        nav={nav}
        activeId={navIdFor(screen)}
        onNavigate={onNavigate}
        search={{ label: "Search screens and modules", onOpen: () => setPaletteOpen(true) }}
        topRight={
          <>
            <Status value={st.word} tone={st.tone} />
            <Badge tone="neutral" icon="eye">Read only</Badge>
            <IconButton icon={theme === "dark" ? "sun" : "moon"} label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} variant="plain" onClick={() => changeTheme(theme === "dark" ? "light" : "dark")} />
          </>
        }
        sidebarFooter={<p className="app-foot">Read only. Not tried on a real car.</p>}
      >
        <Body
          bridge={bridge}
          source={source}
          screen={screen}
          scan={scan}
          recorder={recorder}
          theme={theme}
          onTheme={changeTheme}
          go={go}
          back={back}
          onSource={(x) => {
            setSource(x);
            jump({ name: "home" });
          }}
          onDisconnect={disconnect}
          onRescan={() => setAgain((n) => n + 1)}
        />
      </Shell>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={items} />
      <Toaster />
    </>
  );
}

interface BodyProps extends Nav {
  bridge: OpenDiagApi | undefined;
  source: DiagSource | undefined;
  screen: Screen;
  scan: Scan;
  recorder: Recorder;
  theme: Theme;
  onTheme: (t: Theme) => void;
  onSource: (s: DiagSource) => void;
  onDisconnect: () => void;
  onRescan: () => void;
}

function Body({ bridge, source: s, screen, scan, recorder, theme, onTheme, go, back, onSource, onDisconnect, onRescan }: BodyProps) {
  if (screen.name === "prefs") return <Prefs theme={theme} onTheme={onTheme} canDisconnect={bridge !== undefined} connected={s !== undefined} onDisconnect={onDisconnect} />;
  if (screen.name === "doctor" && bridge) return <Doctor bridge={bridge} host={screen.host} back={back} />;
  // Only the Mac app gets here without a car. The browser starts on Car with the simulator already running.
  if (!s) return bridge ? <DesktopConnect bridge={bridge} go={go} onSource={onSource} /> : null;
  switch (screen.name) {
    case "home": return <Home s={s} scan={scan} go={go} />;
    case "vehicle": return <Vehicle s={s} back={back} />;
    case "modules": return <Modules s={s} scan={scan} go={go} back={back} onRescan={onRescan} />;
    case "faults": return <Faults s={s} scan={scan} go={go} back={back} />;
    case "module": return <ModuleScreen s={s} mod={screen.mod} go={go} back={back} />;
    case "fault": return <FaultDetail s={s} mod={screen.mod} fault={screen.fault} back={back} />;
    case "readiness": return s.sim ? <Readiness s={s.sim} back={back} /> : null;
    case "settings": return s.sim ? <Coding s={s.sim} mod={screen.mod} back={back} /> : null;
    case "live": return <Live s={s} recorder={recorder} back={back} />;
    case "report":
      return scan.mods.data ? <Report s={s} mods={scan.mods.data} back={back} /> : <Page title="Report" back={back}>{scan.mods.error ? null : <ScanBar p={scan.progress} />}</Page>;
    case "backups": return s.sim ? <Backups s={s.sim} go={go} back={back} /> : null;
    case "compare": return s.sim ? <Compare s={s.sim} a={screen.a} b={screen.b} back={back} /> : null;
    default: return bridge ? <DesktopConnect bridge={bridge} go={go} onSource={onSource} /> : null;
  }
}

/** The car row at the top of the sidebar: what is connected, and a menu to disconnect in the Mac app. */
function Workspace({ source, desktop, onDisconnect }: { source: DiagSource | undefined; desktop: boolean; onDisconnect: () => void }) {
  const body = (
    <>
      <span className="app-ws-ico"><Icon name={source ? "car" : "ethernet"} size={16} /></span>
      <span className="app-ws-txt">
        <span className="app-ws-name">{source ? source.label : "No adapter"}</span>
        <span className="app-ws-sub">{source ? (source.kind === "enet" ? "Real adapter, read only" : "Pretend car") : "Pick one"}</span>
      </span>
    </>
  );
  if (!source || !desktop) return <div className="app-ws">{body}</div>;
  return (
    <Menu
      placement="bottom-start"
      trigger={(open) => (
        <button type="button" className="app-ws app-ws-btn" aria-haspopup="menu" aria-expanded={open}>
          {body}
          <Icon name="chevronDown" size={13} />
        </button>
      )}
      items={[{ label: "Disconnect", icon: "close", onSelect: onDisconnect }]}
    />
  );
}

/** One scan per connection. Car, Faults, Modules and Report all read it. */
function useScan(source: DiagSource | undefined, again: number): Scan {
  const [progress, setProgress] = useState<ScanProgress>();
  const [mods, setMods] = useState<Loaded<ModuleRow[]>>({ data: undefined, error: undefined });
  useEffect(() => {
    setProgress(undefined);
    setMods({ data: undefined, error: undefined });
    if (!source) return;
    let live = true;
    source.scan((p) => live && setProgress(p)).then(
      (data) => live && setMods({ data, error: undefined }),
      (e: unknown) => live && setMods({ data: undefined, error: plainError(e) }),
    );
    return () => {
      live = false;
    };
  }, [source, again]);
  return { mods, progress };
}

/** Poll the link status. It is answered from memory, so nothing is sent to the car. */
function useLinkWord(bridge: OpenDiagApi | undefined): { word: string; tone: "ok" | "bad" } | null {
  const [link, setLink] = useState<{ word: string; tone: "ok" | "bad" } | null>(null);
  useEffect(() => {
    if (!bridge) return setLink(null);
    let live = true;
    const tick = () =>
      void bridge.linkStatus().then(
        (s) => live && setLink(linkWord(s)),
        () => live && setLink(null),
      );
    tick();
    const timer = setInterval(tick, 1500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [bridge]);
  return link;
}
