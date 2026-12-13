import { useSyncExternalStore } from "react";
import { Icon } from "@opendiag/ui";
import { Term } from "./Term.tsx";

const subscribe = (on: () => void) => {
  window.addEventListener("online", on);
  window.addEventListener("offline", on);
  return () => {
    window.removeEventListener("online", on);
    window.removeEventListener("offline", on);
  };
};

/** What the browser reports. It is not a reachability test. */
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine);

/** Red is off, amber is connecting, green is on. The car shows green while the pages hold a connection. */
export type Link = "off" | "wait" | "on";

/** Icons only; the words are in the card. A cable cannot be used, so it never changes. */
export function Status({ car = "disconnected" }: { car?: "disconnected" | "connecting" | "connected" }) {
  const online = useOnline();
  const items = [
    ["internet", online ? "on" : "off", online ? "wifi" : "wifiOff", online ? "Online" : "Offline", `Internet: ${online ? "online" : "offline"}`],
    ["cable", "off", "ethernetOff", "ENET cables cannot be used from a browser", "Cable: ENET cannot be used from a browser"],
    car === "connected" ? ["car", "on", "car", "Connected", "Car: connected"]
      : car === "connecting" ? ["car", "wait", "car", "Connecting", "Car: connecting"]
      : ["car", "off", "carOff", "Not connected", "Car: not connected"],
  ] as const satisfies readonly (readonly [string, Link, string, string, string])[];
  return (
    <div className="coder-status" role="group" aria-label="Connections">
      {items.map(([id, link, icon, state, label]) => (
        <Term key={id} id={id} state={state} label={label} className={`bare coder-stat ${link}`}>
          <Icon name={icon} size={18} />
        </Term>
      ))}
    </div>
  );
}
