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

/** Icons only; the words are in the card. A browser cannot see an Ethernet adapter or a car, so those two never change. */
export function Status() {
  const online = useOnline();
  const items = [
    ["internet", online ? "wifi" : "wifiOff", online ? "Online" : "Offline", `Internet: ${online ? "online" : "offline"}`],
    ["cable", "ethernetOff", "Not available on the web. Mac app only", "Cable: not available, Mac app only"],
    ["car", "carOff", "Not connected", "Car: not connected"],
  ] as const;
  return (
    <div className="coder-status" role="group" aria-label="Connections">
      {items.map(([id, icon, state, label]) => (
        <Term key={id} id={id} state={state} label={label} className={`bare coder-stat ${id === "internet" && online ? "on" : ""}`.trim()}>
          <Icon name={icon} size={18} />
        </Term>
      ))}
    </div>
  );
}
