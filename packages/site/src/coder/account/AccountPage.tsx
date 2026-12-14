import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Icon, toast } from "@opendiag/ui";
import { AuthFlow, type Step } from "./AuthFlow.tsx";
import { CarImage } from "../../components/CarImage.tsx";
import { download } from "../../lib/download.ts";
import { emailProblem, passwordProblem, passwordRules } from "./rules.ts";
import { ThemePick } from "./ThemePick.tsx";
import { AuthShell, Notice, PasswordField, Rules, Screen, Submit, TextButton } from "./ui.tsx";
import type { Vehicle } from "../garage/garage.ts";
import { carName } from "../garage/vin.ts";
import { chassis } from "virtual:opendiag-data";
import { COLUMNS, exportData, fromRows } from "./cars.ts";
import { linkClient, supabase } from "./client.ts";
import type { EmailLink } from "./link.ts";
import type { Account } from "./useAccount.ts";
import { ACCOUNT_TABS, type AccountTab } from "../shell/route.ts";
import "./account.css";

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

const ICONS = { profile: "user", security: "lock", cars: "car", privacy: "shield" } as const;
const SECTIONS = ACCOUNT_TABS.map(([id, name]) => [id, name, ICONS[id]] as const);
type Section = AccountTab;
/** Matches the exit animation in account.css: a fifth shorter than the 200ms entrance. */
const EXIT_MS = 160;
const DELETE_WORD = "DELETE";

interface Said { text: string; ok?: boolean }

/** One action at a time, and what came of it. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>();
  const running = useRef(false);
  const run = async (work: () => Promise<Said | undefined>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setSaid(undefined);
    try {
      setSaid(await work());
    } catch {
      setSaid({ text: "We could not reach the account service. Check your connection and try again." });
    }
    running.current = false;
    setBusy(false);
  };
  return { busy, said, run, clear: () => setSaid(undefined) };
}

/** A live region that is always there, so what lands in it is read out. */
function Result({ said }: { said: Said | undefined }) {
  return (
    <div className="acc-result" role="status">
      {said && <p className={said.ok ? "ok" : "bad"} key={said.text}><Icon name={said.ok ? "check" : "alert"} size={16} />{said.text}</p>}
    </div>
  );
}

function Act({ children, onClick, busy, kind = "secondary", label }: { children: ReactNode; onClick: () => void; busy?: boolean; kind?: "primary" | "secondary" | "danger"; label?: string }) {
  return <button type="button" className={`ui-btn ui-btn-${kind} ui-btn-md`} aria-busy={busy || undefined} aria-label={label} onClick={onClick}>{children}</button>;
}

/** Label, value, one action. Anything the action opens goes underneath. */
function Row({ label, value, action, children }: { label: string; value: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="acc-row">
      <div className="acc-text"><span className="acc-label">{label}</span><span className="acc-value">{value}</span></div>
      {action}
      {children}
    </div>
  );
}

/** A row whose button opens a small panel below it. Focus goes in, and comes back on close or Escape. */
function Reveal({ label, value, open: word, name, kind, children, onClose }: {
  label: string; value: ReactNode; open: string; name?: string; kind?: "secondary" | "danger"; onClose?: () => void; children: (close: () => void) => ReactNode;
}) {
  const [state, setState] = useState<"shut" | "open" | "closing">("shut");
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const close = () => {
    setState("closing");
    trigger.current?.focus();
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setState("shut"); onClose?.(); }, EXIT_MS);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (state === "open") panel.current?.querySelector<HTMLElement>("input, button")?.focus();
  }, [state]);
  const show = () => { window.clearTimeout(timer.current); setState("open"); };
  return (
    <Row label={label} value={value} action={
      <button ref={trigger} type="button" className={`ui-btn ui-btn-${kind ?? "secondary"} ui-btn-md`} aria-expanded={state === "open"} aria-label={name} onClick={state === "open" ? close : show}>{word}</button>
    }>
      {state !== "shut" && (
        <div ref={panel} className="acc-reveal" role="group" aria-label={name ?? label} data-closing={state === "closing" || undefined} onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
          {children(close)}
        </div>
      )}
    </Row>
  );
}

function ChangeEmail({ email, close }: { email: string; close: () => void }) {
  const [next, setNext] = useState("");
  const act = useAction();
  const send = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      const to = next.trim();
      const problem = emailProblem(to) ?? (to.toLowerCase() === email.toLowerCase() ? "That is already your email." : null);
      if (problem) return { text: problem };
      const { error } = await supabase.auth.updateUser({ email: to }, { emailRedirectTo: HOME() });
      // An address that has its own account gets the same answer, so this cannot be used to find one.
      if (error && error.code !== "email_exists" && error.code !== "user_already_exists") return { text: say(error)! };
      return { ok: true, text: "If that address can be used, a link is on its way. Open the links in both inboxes to finish." };
    });
  };
  return (
    <form className="acc-form" onSubmit={send} noValidate>
      <label className="acc-field">
        <span>New email</span>
        <input className="ui-input" type="email" autoComplete="email" spellCheck={false} autoCapitalize="none" maxLength={254} value={next} aria-invalid={act.said && !act.said.ok ? true : undefined} onChange={(e) => { setNext(e.target.value); act.clear(); }} />
      </label>
      <div className="acc-actions">
        <button type="submit" className="ui-btn ui-btn-primary ui-btn-md" aria-busy={act.busy || undefined}>{act.busy ? "Sending" : "Send links"}</button>
        <Act onClick={close}>Close</Act>
      </div>
      <Result said={act.said} />
    </form>
  );
}

function DeleteAccount({ close }: { close: () => void }) {
  const [word, setWord] = useState("");
  const act = useAction();
  const destroy = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      if (word.trim() !== DELETE_WORD) return { text: `Type ${DELETE_WORD} in capitals to go on.` };
      const { error } = await supabase.rpc("delete_own_account");
      if (error) return { text: "Could not delete the account. Try again." };
      await supabase.auth.signOut({ scope: "local" });
      toast("Account deleted");
      return undefined;
    });
  };
  return (
    <form className="acc-form" onSubmit={destroy} noValidate>
      <p>This removes your account and every car registered to it. It cannot be undone.</p>
      <label className="acc-field">
        <span>Type {DELETE_WORD} to confirm</span>
        <input className="ui-input" autoComplete="off" spellCheck={false} autoCapitalize="characters" value={word} aria-invalid={act.said ? true : undefined} onChange={(e) => { setWord(e.target.value); act.clear(); }} />
      </label>
      <div className="acc-actions">
        <button type="submit" className="ui-btn ui-btn-danger ui-btn-md" aria-busy={act.busy || undefined}>Delete my account</button>
        <Act onClick={close}>Keep it</Act>
      </div>
      <Result said={act.said} />
    </form>
  );
}

function Cars({ account, cars, onManage }: { account: Account; cars: readonly Vehicle[]; onManage: (id: string) => void }) {
  const act = useAction();
  const heading = useRef<HTMLHeadingElement>(null);
  const remove = (v: Vehicle) => void act.run(async () => {
    if (!(await account.unregister(v.id))) return { text: "Could not remove it. Try again." };
    // The button that was pressed is gone now.
    heading.current?.focus();
    return { ok: true, text: `${carName(v)} taken off your account. It stays in this browser.` };
  });
  return (
    <>
      <h2 ref={heading} tabIndex={-1}>Your cars</h2>
      <Result said={act.said} />
      {cars.length === 0 ? (
        <div className="acc-empty">
          <span className="acc-empty-icon" aria-hidden><Icon name="car" size={48} /></span>
          <h3>No cars yet</h3>
          <p>A car is added to your account after its VIN is read over OBD.</p>
          <a className="ui-btn ui-btn-primary ui-btn-lg" href="#connect">Connect a car</a>
        </div>
      ) : (
        <>
          <ul className="acc-cars">
            {cars.map((c) => {
              const on = account.ids.includes(c.id);
              return (
                <li className="acc-car" key={c.id}>
                  <CarImage code={c.code} models={chassis.find((x) => x.code === c.code)?.models ?? []} thumb />
                  <div className="acc-text">
                    <h3>{carName(c)}</h3>
                    <span className="acc-value">{c.vin ? `VIN ${c.vin}` : "VIN not added"}</span>
                    <span className="acc-label">{on ? "On your account" : "This browser only"}</span>
                  </div>
                  {on ? (
                    <Reveal label="" value="" open="Remove" name={`Remove ${carName(c)}`} kind="secondary">
                      {(close) => (
                        <div className="acc-form">
                          <p>Take {carName(c)} off your account? It stays in this browser.</p>
                          <div className="acc-actions">
                            <Act onClick={close}>Keep it</Act>
                            <Act kind="danger" busy={act.busy} onClick={() => remove(c)}>Remove</Act>
                          </div>
                        </div>
                      )}
                    </Reveal>
                  ) : (
                    <div className="acc-actions">
                      <a className="ui-btn ui-btn-secondary ui-btn-md" href="#connect" aria-label={`Connect ${carName(c)}`}>Connect</a>
                      <a className="ui-btn ui-btn-tertiary ui-btn-md" href="#overview" aria-label={`Manage ${carName(c)} on Overview`} onClick={() => onManage(c.id)}>Manage</a>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="acc-foot">
            <a className="ui-btn ui-btn-primary ui-btn-md" href="#connect">Connect a car</a>
            <a className="acc-link" href="/credits/">Photo credits</a>
          </div>
        </>
      )}
    </>
  );
}

function SignedIn({ email, account, cars, section, onManage }: { email: string; account: Account; cars: readonly Vehicle[]; section: Section; onManage: (id: string) => void }) {
  const setSection = (id: Section) => { window.location.hash = `account/${id}`; };
  const top = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const password = useAction();
  const here = useAction();
  const everywhere = useAction();
  const data = useAction();
  // After signing in, the screen that had focus is gone.
  useEffect(() => {
    if (document.activeElement === document.body) top.current?.focus();
  }, []);

  const onKeys = (e: KeyboardEvent) => {
    const i = SECTIONS.findIndex(([id]) => id === section);
    const n = SECTIONS.length;
    const to = e.key === "ArrowDown" || e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowUp" || e.key === "ArrowLeft" ? (i + n - 1) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    setSection(SECTIONS[to]![0]);
    tabs.current?.querySelectorAll("button")[to]?.focus();
  };
  const reset = () => void password.run(async () => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: HOME() });
    return error ? { text: say(error)! } : { ok: true, text: "Check your email for the link." };
  });
  const signOut = (act: typeof here, scope: "local" | "global") => void act.run(async () => {
    const { error } = await supabase.auth.signOut({ scope });
    return error ? { text: "Could not sign out. Try again." } : undefined;
  });
  const save = () => void data.run(async () => {
    const { data: rows, error } = await supabase.from("vehicles").select(COLUMNS).order("created_at");
    if (error) return { text: "Could not read your account. Try again." };
    download("opendiag-my-data.json", exportData(email, fromRows(rows, chassis.map((c) => c.code)), cars, new Date()), "application/json");
    return { ok: true, text: "Download started." };
  });

  const panels: Record<Section, ReactNode> = {
    profile: (
      <>
        <h2>Profile</h2>
        <div className="acc-rows">
          <Reveal label="Email" value={email} open="Change" name="Change email">{(close) => <ChangeEmail email={email} close={close} />}</Reveal>
          {account.since && <Row label="Account created" value={new Date(account.since).toLocaleDateString(undefined, { dateStyle: "long" })} />}
          <Row label="Theme" value="For this browser. System follows your device." action={<ThemePick />} />
        </div>
      </>
    ),
    security: (
      <>
        <h2>Security</h2>
        <div className="acc-rows">
          <Row label="Password" value="We email you a link to set a new one." action={<Act busy={password.busy} onClick={reset} label="Change password, by emailed link">Email me a link</Act>}>
            <Result said={password.said} />
          </Row>
          <Row label="This browser" value="Registered cars are removed from this browser." action={<Act busy={here.busy} onClick={() => signOut(here, "local")}>Sign out</Act>}>
            <Result said={here.said} />
          </Row>
          <Row label="All devices" value="Ends every session. Another device may keep working for up to an hour." action={<Act busy={everywhere.busy} onClick={() => signOut(everywhere, "global")}>Sign out everywhere</Act>}>
            <Result said={everywhere.said} />
          </Row>
        </div>
      </>
    ),
    cars: <Cars account={account} cars={cars} onManage={onManage} />,
    privacy: (
      <>
        <h2>Privacy and data</h2>
        <div className="acc-rows">
          <Row label="Your data" value="Your email, registered cars and this browser's cars, as a JSON file." action={<Act busy={data.busy} onClick={save}>Download my data</Act>}>
            <Result said={data.said} />
          </Row>
          <ul className="acc-links">
            <li><a href="/privacy/">Privacy policy<Icon name="external" size={14} /></a></li>
            <li><a href="/terms/">Terms<Icon name="external" size={14} /></a></li>
            <li><a href="/accessibility/">Accessibility<Icon name="external" size={14} /></a></li>
          </ul>
          <Reveal label="Delete account" value="Removes your account and its registered cars." open="Delete" name="Delete account" kind="danger">{(close) => <DeleteAccount close={close} />}</Reveal>
        </div>
      </>
    ),
  };

  return (
    <div className="acc">
      <div className="acc-head" ref={top} tabIndex={-1}>
        <span className="acc-avatar" aria-hidden>{email.charAt(0).toUpperCase()}</span>
        <div className="acc-text">
          <p className="acc-email">{email}</p>
          <span className="acc-label">{account.ids.length === 1 ? "1 car on your account" : `${account.ids.length} cars on your account`}</span>
        </div>
      </div>
      <div className="acc-body">
        <div className="acc-tabs" role="tablist" aria-label="Account sections" ref={tabs} onKeyDown={onKeys}>
          {SECTIONS.map(([id, name, icon]) => (
            <button key={id} type="button" role="tab" id={`acc-tab-${id}`} aria-controls={`acc-panel-${id}`} aria-selected={id === section} tabIndex={id === section ? 0 : -1} onClick={() => setSection(id)}>
              <Icon name={icon} size={16} />{name}
            </button>
          ))}
        </div>
        {SECTIONS.map(([id]) => (
          <div key={id} className="acc-panel" role="tabpanel" id={`acc-panel-${id}`} aria-labelledby={`acc-tab-${id}`} hidden={id !== section}>{panels[id]}</div>
        ))}
      </div>
    </div>
  );
}

export function AccountPage({ account, cars, link, onLinkDone, section, onManage }: { account: Account; cars: readonly Vehicle[]; section: AccountTab | undefined; link: EmailLink | undefined; onLinkDone: () => void; onManage: (id: string) => void }) {
  const [step, setStep] = useState<Step>("email");
  if (link) return <AuthShell><EmailedLink link={link} onDone={onLinkDone} /></AuthShell>;
  // A reset by code signs the reader in first, so the new-password screen stays until saved.
  if (account.email && step !== "choose") return <SignedIn email={account.email} account={account} cars={cars} section={section ?? "profile"} onManage={onManage} />;
  return (
    <AuthShell>
      <AuthFlow step={step} setStep={setStep} />
      <div className="au-theme"><span aria-hidden>Theme</span><ThemePick /></div>
    </AuthShell>
  );
}
