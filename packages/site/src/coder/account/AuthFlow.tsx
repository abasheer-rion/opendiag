// Sign-in, one step at a time: email first, then a password or a code from an email.
// The screens and their wording follow Parity's.
import { Fragment, useState } from "react";
import { supabase } from "./client.ts";
import { codeProblem, EMAIL_GAP, emailProblem, passwordProblem, passwordRules } from "./rules.ts";
import { Agree, Field, Notice, PasswordField, Rules, Screen, Submit, TextButton, useCooldown, useSubmit, Who } from "./ui.tsx";

export type Step = "email" | "password" | "code" | "signup" | "signup-password" | "check" | "reset" | "reset-sent" | "choose";

const HOME = () => `${window.location.origin}/coder/`;

/** What the reader hears. Nothing here says whether an address has an account. */
const explain = (error: { code?: string; status?: number } | null): string => {
  if (error?.status === 429) return "Too many tries. Wait a minute and try again.";
  if (error?.code === "invalid_credentials") return "That email and password do not match.";
  if (error?.code === "otp_expired") return "That code is wrong or has expired.";
  if (error?.code === "weak_password") return "Choose a stronger password: 10 characters with a letter and a number.";
  if (error?.code === "same_password") return "That is already your password.";
  return "Something went wrong. Try again.";
};

export function AuthFlow({ step, setStep }: { step: Step; setStep: (s: Step) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [code, setCode] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [resent, setResent] = useState(false);
  const form = useSubmit();
  const mail = useSubmit();
  const wait = useCooldown();
  const address = email.trim();

  const go = (s: Step) => {
    form.clear();
    mail.clear();
    setPassword("");
    setAgain("");
    setCode("");
    setAgreed(false);
    setResent(false);
    setStep(s);
  };
  const link = (to: Step, text: string, className?: string) => (
    <a className={className} href="#account" onClick={(e) => { e.preventDefault(); go(to); }}>{text}</a>
  );
  const needEmail = (next: Step) => form.run(async () => {
    const bad = emailProblem(email);
    if (bad) return { field: "email", message: bad };
    go(next);
    return undefined;
  });

  const logIn = form.run(async () => {
    if (!password) return { field: "password", message: "Type your password." };
    const { error } = await supabase.auth.signInWithPassword({ email: address, password });
    if (error?.code === "email_not_confirmed") {
      go("check");
      return undefined;
    }
    return error ? { field: "password", message: explain(error) } : undefined;
  });

  const sendCode = mail.run(async () => {
    if (wait.left) return undefined;
    const { error } = await supabase.auth.signInWithOtp({ email: address, options: { shouldCreateUser: false, emailRedirectTo: HOME() } });
    // An unknown address is answered the same way as a known one.
    if (error && error.code !== "otp_disabled") return explain(error);
    wait.start(EMAIL_GAP);
    go("code");
    return undefined;
  });

  const verify = (type: "email" | "recovery") => form.run(async () => {
    const bad = codeProblem(code);
    if (bad) return { field: "code", message: bad };
    // Set first: a right code signs the reader in, and this screen must stay.
    if (type === "recovery") setStep("choose");
    const { error } = await supabase.auth.verifyOtp({ email: address, token: code, type });
    if (!error) return undefined;
    if (type === "recovery") setStep("reset-sent");
    return { field: "code", message: explain(error) };
  });

  const newPassword = (): { field: string; message: string } | undefined => {
    const bad = passwordProblem(password);
    if (bad) return { field: "password", message: bad };
    return again === password ? undefined : { field: "again", message: "Passwords do not match." };
  };
  const create = form.run(async () => {
    const bad = newPassword();
    if (bad) return bad;
    if (!agreed) return { field: "agree", message: "Tick the box to agree before creating an account." };
    const { data, error } = await supabase.auth.signUp({ email: address, password, options: { emailRedirectTo: HOME() } });
    if (error) return explain(error);
    // Confirmation is on: the same answer whether or not the address already has an account.
    if (!data.session) go("check");
    return undefined;
  });
  const resend = mail.run(async () => {
    if (wait.left) return undefined;
    const { error } = await supabase.auth.resend({ type: "signup", email: address, options: { emailRedirectTo: HOME() } });
    if (error) return explain(error);
    wait.start(EMAIL_GAP);
    setResent(true);
    return undefined;
  });

  const sendReset = form.run(async () => {
    const bad = emailProblem(email);
    if (bad) return { field: "email", message: bad };
    const { error } = await supabase.auth.resetPasswordForEmail(address, { redirectTo: HOME() });
    if (error) return explain(error);
    wait.start(EMAIL_GAP);
    go("reset-sent");
    return undefined;
  });

  const save = form.run(async () => {
    const bad = newPassword();
    if (bad) return bad;
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return explain(error);
    // Anyone else holding a session for this account is signed out.
    await supabase.auth.signOut({ scope: "others" });
    go("email");
    return undefined;
  });

  const chooseFields = (label: string) => (
    <>
      <PasswordField label={label} fresh focus value={password} onChange={setPassword} error={form.errorFor("password")} />
      <Rules rules={passwordRules(password)} />
      <PasswordField label="Confirm password" fresh value={again} onChange={setAgain} error={form.errorFor("again")} />
      {again && <Rules rules={[{ label: again === password ? "Passwords match" : "Passwords do not match", ok: again === password }]} />}
    </>
  );
  const matched = again.length > 0 && again === password;
  const hidden = <input type="email" name="email" autoComplete="username" value={address} readOnly hidden />;

  const view = () => {
    switch (step) {
      case "password":
        return (
          <Screen title="Log in to OpenDiag" lead={<Who email={address} onChange={() => go("email")} />}>
            <form className="au-form" onSubmit={(e) => void logIn(e)} noValidate>
              {hidden}
              <PasswordField label="Password" focus value={password} onChange={setPassword} error={form.errorFor("password")} aside={link("reset", "Forgot password?", "au-aside")} />
              <Notice>{form.general ?? mail.general}</Notice>
              <Submit busy={form.busy}>Log in</Submit>
            </form>
            <div className="au-alt"><TextButton onClick={() => void sendCode()} disabled={mail.busy || wait.left > 0}>{mail.busy ? "Sending a code" : wait.left ? `Email me a code in ${wait.left}s` : "Email me a code instead"}</TextButton></div>
          </Screen>
        );
      case "code":
        return (
          <Screen title="Log in to OpenDiag" lead={<Who email={address} onChange={() => go("email")} />}>
            <form className="au-form" onSubmit={(e) => void verify("email")(e)} noValidate>
              <Notice tone="info">If <strong>{address}</strong> has an account, we sent it a 6-digit code. It works once and expires in 60 minutes.</Notice>
              <Field label="Code" type="code" value={code} onChange={setCode} error={form.errorFor("code")} />
              <Notice>{form.general ?? mail.general}</Notice>
              <Submit busy={form.busy}>Log in</Submit>
            </form>
            <div className="au-alt">
              <TextButton onClick={() => void sendCode()} disabled={mail.busy || wait.left > 0}>{mail.busy ? "Sending" : wait.left ? `Send a new code in ${wait.left}s` : "Send a new code"}</TextButton>
              <TextButton onClick={() => go("password")}>Use your password</TextButton>
            </div>
          </Screen>
        );
      case "signup":
        return (
          <Screen title="Create your account" lead="Free. Keeps your cars with you on any device.">
            <form className="au-form" onSubmit={(e) => void needEmail("signup-password")(e)} noValidate>
              <Field label="Email" value={email} onChange={setEmail} error={form.errorFor("email")} />
              <Submit busy={form.busy}>Continue</Submit>
            </form>
            <p className="au-switch">Already have an account? {link("email", "Log in")}</p>
          </Screen>
        );
      case "signup-password":
        return (
          <Screen title="Create your account" lead={<Who email={address} onChange={() => go("signup")} />}>
            <form className="au-form" onSubmit={(e) => void create(e)} noValidate>
              {hidden}
              {chooseFields("Choose a password")}
              <p className="au-small">Cars you register, and their VINs, are stored with your account.</p>
              <Agree checked={agreed} onChange={setAgreed} error={form.errorFor("agree")} />
              <Notice>{form.general}</Notice>
              <Submit busy={form.busy} disabled={!matched}>Create account</Submit>
            </form>
          </Screen>
        );
      case "check":
        return (
          <Screen title="Check your email" lead={<>We sent a link and a 6-digit code to <strong>{address}</strong>. Confirm your address to finish. You cannot log in until you do.</>}>
            <form className="au-form" onSubmit={(e) => void verify("email")(e)} noValidate>
              <Field label="Code from the email" type="code" value={code} onChange={setCode} error={form.errorFor("code")} />
              <p className="au-small">Not there after a minute? Check spam, or send it again.</p>
              <Notice>{form.general ?? mail.general}</Notice>
              <Notice tone="good">{resent ? "Sent again. The newest email is the one that works." : null}</Notice>
              <Submit busy={form.busy}>Confirm email</Submit>
            </form>
            <div className="au-alt">
              <TextButton onClick={() => void resend()} disabled={mail.busy || wait.left > 0}>{mail.busy ? "Sending" : wait.left ? `Send again in ${wait.left}s` : "Send the email again"}</TextButton>
              {link("email", "Back to log in", "au-text")}
            </div>
          </Screen>
        );
      case "reset":
        return (
          <Screen title="Reset your password" lead="Type your email. We will send you a link to choose a new password.">
            <form className="au-form" onSubmit={(e) => void sendReset(e)} noValidate>
              <Field label="Email" value={email} onChange={setEmail} error={form.errorFor("email")} />
              <Notice>{form.general}</Notice>
              <Notice tone="info">{wait.left ? `We just sent an email. You can send another in ${wait.left} seconds.` : null}</Notice>
              <Submit busy={form.busy} disabled={wait.left > 0}>{wait.left ? `Send again in ${wait.left}s` : "Send reset email"}</Submit>
            </form>
            <p className="au-switch">Remembered it? {link("email", "Back to log in")}</p>
          </Screen>
        );
      case "reset-sent":
        return (
          <Screen title="Check your email" lead={<>If an account exists for <strong>{address}</strong>, we sent it a link to choose a new password. The email also has a 6-digit code you can type here.</>}>
            <form className="au-form" onSubmit={(e) => void verify("recovery")(e)} noValidate>
              <Field label="Code from the email" type="code" value={code} onChange={setCode} error={form.errorFor("code")} />
              <Notice>{form.general}</Notice>
              <Submit busy={form.busy}>Continue</Submit>
            </form>
            <div className="au-alt">
              <TextButton onClick={() => go("reset")}>Use a different email</TextButton>
              {link("email", "Back to log in", "au-text")}
            </div>
          </Screen>
        );
      case "choose":
        return (
          <Screen title="Choose a new password" lead={address}>
            <form className="au-form" onSubmit={(e) => void save(e)} noValidate>
              {hidden}
              {chooseFields("New password")}
              <Notice>{form.general}</Notice>
              <Submit busy={form.busy} disabled={!matched}>Save password</Submit>
            </form>
          </Screen>
        );
      default:
        return (
          <Screen title="Log in to OpenDiag">
            <form className="au-form" onSubmit={(e) => void needEmail("password")(e)} noValidate>
              <Field label="Email" value={email} onChange={setEmail} error={form.errorFor("email")} />
              <Submit busy={form.busy}>Continue</Submit>
            </form>
            <div className="au-alt">{link("reset", "Forgot password?", "au-text")}</div>
            <p className="au-switch">New to OpenDiag? {link("signup", "Create an account")}</p>
          </Screen>
        );
    }
  };
  // Keyed by step, so each one is a new screen: it enters while the last one leaves.
  return <Fragment key={step}>{view()}</Fragment>;
}
