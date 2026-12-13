import { useState, type FormEvent } from "react";
import { Button, Panel, toast } from "@opendiag/ui";
import { AuthFlow, type Step } from "./AuthFlow.tsx";
import { passwordProblem, passwordRules } from "./rules.ts";
import { AuthShell, Notice, PasswordField, Rules, Screen, Submit, TextButton } from "./ui.tsx";
import type { Vehicle } from "../garage.ts";
import { carName } from "../vin.ts";
import { linkClient, supabase } from "./client.ts";
import type { EmailLink } from "./link.ts";
import type { Account } from "./useAccount.ts";

const HOME = () => `${window.location.origin}/coder/`;
const say = (error: { status?: number } | null): string | undefined => (!error ? undefined : error.status === 429 ? "Too many tries. Wait a few minutes." : "That did not work. Try again.");

/** What an email link opened. Held in memory until the reader says it is theirs. */
interface Opened {
  client: ReturnType<typeof linkClient>;
  email: string;
  tokens: { access_token: string; refresh_token: string };
  recovering: boolean;
}
const drop = (o: Opened) => void o.client.auth.signOut({ scope: "local" });

/** A link can come from anyone: it never replaces a session, and says whose account it opens. */
function EmailedLink({ link, onDone }: { link: EmailLink; onDone: () => void }) {
  const [opened, setOpened] = useState<Opened>();
  const [note, setNote] = useState<string>();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const title = link.type === "recovery" ? "Reset your password" : "Confirm your email";

  const open = async () => {
    setBusy(true);
    const client = linkClient();
    const { data, error } = await client.auth.verifyOtp(link);
    const mine = (await supabase.auth.getSession()).data.session?.user.id;
    setBusy(false);
    if (error) return setNote("That link has expired or was already used. Ask for a new one.");
    if (!data.session) return setNote("Confirmed. Open the link sent to your other address to finish.");
    const found: Opened = { client, email: data.session.user.email ?? "", tokens: data.session, recovering: link.type === "recovery" };
    if (mine && mine !== data.session.user.id) {
      drop(found);
      return setNote(`That link is for ${found.email}, not the account you are signed in to. Nothing changed.`);
    }
    setOpened(found);
  };
  const accept = async (o: Opened) => {
    const { error } = await supabase.auth.setSession(o.tokens);
    if (error) return setNote("Could not sign you in. Ask for a new link.");
    onDone();
  };
  const save = async (e: FormEvent, o: Opened) => {
    e.preventDefault();
    const { error } = await o.client.auth.updateUser({ password });
    if (error) return setNote(say(error));
    // Anyone else holding a session for this account is signed out.
    await o.client.auth.signOut({ scope: "others" });
    toast("Password changed");
    await accept({ ...o, tokens: (await o.client.auth.getSession()).data.session ?? o.tokens });
  };

  return (
    <Screen title={title} lead={opened ? opened.email : "Press Continue to use the link from your email."}>
      {opened?.recovering ? (
        <form className="au-form" onSubmit={(e) => void save(e, opened)}>
          <PasswordField label="New password" fresh focus value={password} onChange={setPassword} />
          <Rules rules={passwordRules(password)} />
          <Submit disabled={passwordProblem(password) !== null}>Save password</Submit>
        </form>
      ) : (
        <form className="au-form" onSubmit={(e) => { e.preventDefault(); void (opened ? accept(opened) : open()); }}>
          {opened && <p className="au-small">Sign in as {opened.email}?</p>}
          {!note && <Submit busy={busy}>{opened ? "Yes, that is me" : "Continue"}</Submit>}
        </form>
      )}
      <Notice tone="info">{note}</Notice>
      <div className="au-alt"><TextButton onClick={() => { if (opened) drop(opened); onDone(); }}>{opened ? "Not my account" : note ? "Close" : "Cancel"}</TextButton></div>
    </Screen>
  );
}

function SignedIn({ email, account, cars }: { email: string; account: Account; cars: readonly Vehicle[] }) {
  const [sure, setSure] = useState(false);
  const register = async (v: Vehicle) => toast((await account.register(v)) ?? `${carName(v)} registered to your account`);
  const remove = async (v: Vehicle) => toast((await account.unregister(v.id)) ? `${carName(v)} taken off your account` : "Could not remove it. Try again.");
  const reset = async () => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: HOME() });
    toast(say(error) ?? "Check your email for the reset link");
  };
  const destroy = async () => {
    const { error } = await supabase.rpc("delete_own_account");
    if (error) return toast("Could not delete the account. Try again.");
    await supabase.auth.signOut({ scope: "local" });
    toast("Account deleted");
  };
  return (
    <>
      <Panel title="Account">
        <p>Signed in as {email}</p>
        <div className="coder-links">
          <Button onClick={() => void supabase.auth.signOut({ scope: "local" })}>Sign out</Button>
          <Button variant="tertiary" onClick={() => void reset()}>Change password</Button>
        </div>
      </Panel>
      <Panel title="Registered cars">
        {cars.length === 0 && <p>Add a car first.</p>}
        <ul>
          {cars.map((c) => {
            const on = account.ids.includes(c.id);
            return (
              <li className="coder-doc" key={c.id}>
                <div className="coder-doc-text">
                  <h2>{carName(c)}</h2>
                  <span className="ui-label">{c.vin ?? "VIN not added"} · {on ? "On your account" : "This browser only"}</span>
                </div>
                <Button size="sm" variant={on ? "tertiary" : "primary"} onClick={() => void (on ? remove(c) : register(c))}>{on ? "Take off account" : "Register"}</Button>
              </li>
            );
          })}
        </ul>
        <p className="ui-label">Registering sends the car's details and VIN to your account. Signing out removes registered cars from this browser.</p>
      </Panel>
      <Panel title="Delete account">
        <p>Removes your account and every car registered to it. This cannot be undone.</p>
        <div className="coder-links">
          {sure ? (
            <>
              <Button onClick={() => void destroy()}>Yes, delete it</Button>
              <Button variant="tertiary" onClick={() => setSure(false)}>Keep it</Button>
            </>
          ) : <Button variant="tertiary" icon="trash" onClick={() => setSure(true)}>Delete account</Button>}
        </div>
      </Panel>
    </>
  );
}

export function AccountPage({ account, cars, link, onLinkDone }: { account: Account; cars: readonly Vehicle[]; link: EmailLink | undefined; onLinkDone: () => void }) {
  const [step, setStep] = useState<Step>("email");
  if (link) return <AuthShell><EmailedLink link={link} onDone={onLinkDone} /></AuthShell>;
  // A reset by code signs the reader in first, so the new-password screen stays until saved.
  if (account.email && step !== "choose") return <div className="coder-stack"><SignedIn email={account.email} account={account} cars={cars} /></div>;
  return <AuthShell><AuthFlow step={step} setStep={setStep} /></AuthShell>;
}
