// The connect step shared by the Scan and Sensors pages. Each picker is called straight from a click.
import { Button, Panel } from "@opendiag/ui";
import { pickBluetooth, pickSerial, support } from "../car/index.ts";
import type { CarSource, CarState } from "../scan/car-ui.ts";

export function ConnectCar({ source, state }: { source: CarSource; state: CarState }) {
  const busy = state.link.status === "connecting";
  const can = support();
  const pick = (choose: typeof pickSerial) => () => void choose().then((o) => source.connect(o), () => source.setProblem("Could not open the adapter."));
  const connected = state.link.status === "connected";
  // One region that stays mounted, so both "Connecting" and "Connected" are read out.
  const said = <p className="coder-sr" role="status">{busy ? "Connecting…" : connected ? "Connected" : ""}</p>;
  if (connected) {
    return (
      <>
      {said}
      <div className="coder-log-bar">
        <span className="coder-link on">{source.simulated ? "Connected to the simulated car" : `Connected: ${state.link.adapter ?? "adapter"}`}</span>
        <span className="spacer" />
        <Button size="sm" variant="tertiary" onClick={() => void source.disconnect()}>Disconnect</Button>
      </div>
      </>
    );
  }
  return (
    <>
    {said}
    <Panel icon="obd" title={source.simulated ? "Connect the simulated car" : "Connect your car"}>
      {source.simulated ? (
        <>
          <p>Everything read here is made up. Nothing comes from a real car.</p>
          <div className="coder-links"><Button variant="primary" loading={busy} onClick={() => void source.connectSimulated()}>Connect simulated car</Button></div>
        </>
      ) : (
        <>
          <p>Plug the adapter into the port under the dash and turn the ignition on. It only reads. Not yet tried on a real car.</p>
          {!can.serial && !can.bluetooth && <p>This browser cannot reach a car. Use Chrome or Edge on a computer.</p>}
          <div className="coder-links">
            <Button variant="primary" disabled={!can.serial || busy} onClick={pick(pickSerial)}>USB or paired Bluetooth</Button>
            <Button disabled={!can.bluetooth || busy} onClick={pick(pickBluetooth)}>Bluetooth LE</Button>
          </div>
        </>
      )}
      <p className="coder-status-line">{busy ? "Connecting…" : <span role="alert">{state.problem}</span>}</p>
    </Panel>
    </>
  );
}
