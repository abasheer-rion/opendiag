import { useEffect, useSyncExternalStore } from "react";
import { Button, KeyValues, Panel, toast } from "@opendiag/ui";
import { BUILD, reportDetails } from "../../components/build.ts";
import { BLOB, REPO } from "../../data/content.ts";
import { check, onUpdateState, updateState, watchForUpdates, type UpdateState } from "./update.ts";
import "./about.css";

const DEV = import.meta.env.DEV;
// Runs once, as the web app loads, so an update is noticed without opening this page.
if (!DEV) watchForUpdates();

const SAYS: Record<UpdateState, string> = { idle: "Not checked", checking: "Checking", latest: "Up to date", update: "Update ready", failed: "Could not check" };

const LINKS = [
  ["What's new", "/changelog/"],
  ["Support", "/support/"],
  ["GitHub", REPO],
  ["Licence", `${BLOB}/LICENSE`],
  ["Privacy", "/privacy/"],
  ["Terms", "/terms/"],
  ["Accessibility", "/accessibility/"],
  ["Photo credits", "/credits/"],
] as const;

const copy = async () => {
  try {
    await navigator.clipboard.writeText(reportDetails(navigator.userAgent));
    toast("Details copied");
  } catch {
    toast("Could not copy. The Support page shows the details.");
  }
};

export function About() {
  const state = useSyncExternalStore(onUpdateState, updateState);
  useEffect(() => {
    if (!DEV) void check();
  }, []);
  return (
    <Panel icon="info" title={<a className="set-link" href="#settings/about">About</a>}>
      <div className="about">
        <KeyValues cols={3} items={[
          ["Version", BUILD.version],
          ["Build", BUILD.build],
          ["Updates", <span key="s" className="about-state" role="status">{DEV ? "Live site only" : SAYS[state]}</span>],
        ]} />
        <div className="about-actions">
          {!DEV && <Button icon="refresh" onClick={() => void check()} disabled={state === "checking"}>Check for updates</Button>}
          <Button icon="copy" onClick={() => void copy()}>Copy details for a report</Button>
          {/* Keeps its place while hidden, so nothing moves when an update is found. */}
          {!DEV && <Button variant="primary" className={state === "update" ? "" : "about-hidden"} onClick={() => window.location.reload()}>Reload to update</Button>}
        </div>
        <ul className="about-links">
          {LINKS.map(([name, href]) => <li key={href}><a href={href}>{name}</a></li>)}
        </ul>
      </div>
    </Panel>
  );
}
