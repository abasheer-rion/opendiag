import { Button, Icon } from "@opendiag/ui";

/** Stands where readings would be. It says what is missing and offers the one step that can be taken today. */
export function NeedCar({ added, registered }: { added: boolean; registered: boolean }) {
  return (
    <div className="coder-need">
      <span className="coder-need-icon" aria-hidden><Icon name="car" size={56} /></span>
      <h2>Connect your car and register it</h2>
      <p>Nothing has been read yet. The website cannot connect to a car so far, but you can get yours ready now.</p>
      {!added ? <Button variant="primary" size="lg" href="#add-car">Add your car</Button>
        : !registered ? <Button variant="primary" size="lg" href="#account">Register your car</Button>
        : <p className="ui-label">Your car is registered.</p>}
      {!added && <Button variant="tertiary" href="#demo">Try the demo</Button>}
    </div>
  );
}
