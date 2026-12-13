import { Button, Icon } from "@opendiag/ui";

/** Stands where readings would be. It says what is missing and offers the one step that can be taken today. */
export function NeedCar({ added, registered }: { added: boolean; registered: boolean }) {
  return (
    <div className="coder-need">
      <span className="coder-need-icon" aria-hidden><Icon name="car" size={56} /></span>
      <h2>Connect your car and register it</h2>
      <p>Nothing is being read. Plug in an adapter and we will read the VIN.</p>
      {registered && <p className="ui-label">Your car is registered.</p>}
      <Button variant="primary" size="lg" href="#connect">Connect your car</Button>
      {!added && <Button variant="tertiary" href="#add-car">Add without connecting</Button>}
      {!added && <Button variant="tertiary" href="#demo">Try the demo</Button>}
    </div>
  );
}
