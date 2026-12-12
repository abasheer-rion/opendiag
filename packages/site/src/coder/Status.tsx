import { useSyncExternalStore } from "react";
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

/** A browser cannot see an Ethernet adapter or a car, so those two never change. */
export function Status() {
  const online = useOnline();
  return (
    <div className="coder-status" role="group" aria-label="Connections">
      <Term id="internet" className="bare coder-stat"><i className={online ? "on" : ""} aria-hidden />{online ? "Online" : "Offline"}</Term>
      <Term id="cable" className="bare coder-stat"><i aria-hidden /><span className="coder-long">Cable: Mac app only</span><span className="coder-short">Cable ?</span></Term>
      <Term id="car" className="bare coder-stat"><i aria-hidden /><span className="coder-long">Car: not connected</span><span className="coder-short">No car</span></Term>
    </div>
  );
}
