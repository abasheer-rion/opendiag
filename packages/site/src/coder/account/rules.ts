// Form rules for the sign-in pages. They match the account service's settings.
export const PASSWORD_MIN = 10;

export const passwordRules = (p: string) => [
  { label: `At least ${PASSWORD_MIN} characters`, ok: p.length >= PASSWORD_MIN },
  { label: "A letter", ok: /[a-zA-Z]/.test(p) },
  { label: "A number", ok: /\d/.test(p) },
];

export function passwordProblem(p: string): string | null {
  if (!p) return "Choose a password.";
  if (p.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (new TextEncoder().encode(p).length > 72) return "Use no more than 72 characters.";
  return /[a-zA-Z]/.test(p) && /\d/.test(p) ? null : "Use both letters and numbers.";
}

export function emailProblem(email: string): string | null {
  const v = email.trim();
  if (!v) return "Enter your email.";
  return v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : "Enter a full email address, like name@example.com.";
}

export const codeProblem = (c: string): string | null => (!c ? "Type the code." : /^\d{6,10}$/.test(c) ? null : "The code is 6 digits.");

/** Seconds between emails to one address. */
export const EMAIL_GAP = 30;
