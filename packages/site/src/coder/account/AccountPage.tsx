import { useState, type FormEvent } from "react";
import { Button, Panel, Segmented, toast } from "@opendiag/ui";
import type { Vehicle } from "../garage.ts";
import { carName } from "../vin.ts";
import { linkClient, supabase } from "./client.ts";
import type { EmailLink } from "./link.ts";
import type { Account } from "./useAccount.ts";

const HOME = () => `${window.location.origin}/coder/`;
type Mode = "in" | "up" | "forgot";
const MODES = [["in", "Sign in"], ["up", "Create account"], ["forgot", "Forgot password"]] as const;

/** What the reader hears. Nothing here says whether an address has an account. */
const say = (error: { code?: string; status?: number } | null): string | undefined => {
  if (!error) return undefined;
  if (error.status === 429) return "Too many tries. Wait a few minutes.";
  if (error.code === "invalid_credentials") return "That email and password do not match.";
  if (error.code === "email_not_confirmed") return "Confirm your email first. Check your inbox.";
  if (error.code === "weak_password") return "Choose a longer password, 10 characters or more.";
  if (error.code === "same_password") return "That is already your password.";
  return "That did not work. Try again.";
};

function Field({ label, type, value, onChange, autoComplete, minLength }: { label: string; type: string; value: string; onChange: (v: string) => void; autoComplete: string; minLength?: number }) {
  return (
    <label>
      <span>{label}</span>
      <input className="ui-input" type={type} required value={value} autoComplete={autoComplete} minLength={minLength} maxLength={type === "password" ? 72 : 254} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function SignedOut() {
  const [mode, setMode] = useState<Mode>("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<string | undefined>) => {
    setBusy(true);
    setNote(undefined);
    try {
      setNote(await work());
    } catch {
      setNote("Could not reach the account service.");
    }
    setBusy(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (mode === "in") return say((await supabase.auth.signInWithPassword({ email, password })).error);
      if (mode === "up") return say((await supabase.auth.signUp({ email, password, options: { emailRedirectTo: HOME() } })).error) ?? "Check your email to confirm the address.";
      return say((await supabase.auth.resetPasswordForEmail(email, { redirectTo: HOME() })).error) ?? "If that address has an account, a reset link is on its way.";
    });
  };
  const sendLink = () => void run(async () => {
    const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: HOME() } });
    // An unknown address is answered the same way as a known one.
    return error?.status === 429 ? say(error) : "If that address has an account, a sign-in link is on its way.";
  });

  return (
    <Panel title="Account">
      <Segmented size="sm" label="Account action" value={mode} onChange={(m) => { setMode(m); setNote(undefined); }} options={MODES} />
      <form className="coder-account" onSubmit={submit}>
        <Field label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" />
        {mode !== "forgot" && <Field label="Password" type="password" value={password} onChange={setPassword} autoComplete={mode === "up" ? "new-password" : "current-password"} {...(mode === "up" ? { minLength: 10 } : {})} />}
        <div className="coder-links">
          <Button variant="primary" type="submit" disabled={busy}>{mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Send reset link"}</Button>
          {mode === "in" && <Button variant="tertiary" disabled={busy || !email.includes("@")} onClick={sendLink}>Email me a link instead</Button>}
        </div>
        {note && <p role="status">{note}</p>}
      </form>
      <p className="ui-label">You do not need an account. It keeps your cars and VINs with you on any device.</p>
    </Panel>
  );
}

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
    <Panel title={title}>
      {opened?.recovering ? (
        <form className="coder-account" onSubmit={(e) => void save(e, opened)}>
          <p>New password for {opened.email}</p>
          <Field label="New password" type="password" value={password} onChange={setPassword} autoComplete="new-password" minLength={10} />
          <Button variant="primary" type="submit">Save password</Button>
        </form>
      ) : opened && <p>Sign in as {opened.email}?</p>}
      <div className="coder-links">
        {!opened && !note && <Button variant="primary" disabled={busy} onClick={() => void open()}>Continue</Button>}
        {opened && !opened.recovering && <Button variant="primary" onClick={() => void accept(opened)}>Yes, that is me</Button>}
        <Button variant="tertiary" onClick={() => { if (opened) drop(opened); onDone(); }}>{opened ? "Not my account" : note ? "Close" : "Cancel"}</Button>
      </div>
      {note && <p role="status">{note}</p>}
    </Panel>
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
  return (
    <div className="coder-stack">
      {link ? <EmailedLink link={link} onDone={onLinkDone} />
        : account.email ? <SignedIn email={account.email} account={account} cars={cars} />
        : <SignedOut />}
    </div>
  );
}
