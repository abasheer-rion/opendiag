import { Button } from "@opendiag/ui";
import { useSignedIn } from "../lib/signedin.ts";
import { AccountButton } from "./AccountButton.tsx";

/** The app's top bar: the account circle, or the way to sign in. */
export function AppAccount() {
  const email = useSignedIn();
  return email === null ? <Button variant="tertiary" size="sm" href="#account">Sign in</Button> : <AccountButton email={email} />;
}
