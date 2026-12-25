// The passphrase rules, with no imports, so the window and the main process apply the same ones.

export const MIN_PASSPHRASE = 12;

export interface PassphraseCheck {
  ok: boolean;
  score: 0 | 1 | 2 | 3;
  label: "too short" | "weak" | "fair" | "strong";
  hint: string;
  problems: string[];
}

const COMMON = ["password", "passphrase", "123456", "qwerty", "letmein", "opendiag", "iloveyou", "abcdef", "bmwbmw", "welcome"];

/**
 * Minimum length and a plain strength hint. The hint is a guess from length and variety, not a measure of how hard it is to
 * guess: a long phrase of your own words is stronger than a short one with symbols. A short or very repetitive passphrase is refused.
 */
export function passphraseCheck(p: string): PassphraseCheck {
  const s = typeof p === "string" ? p.normalize("NFKC") : "";
  const len = [...s].length;
  const problems: string[] = [];
  const distinct = new Set([...s.toLowerCase()]).size;
  if (len < MIN_PASSPHRASE) problems.push(`Use at least ${MIN_PASSPHRASE} characters. A few ordinary words in a row works well.`);
  else if (distinct < 5) problems.push("Too repetitive. Use more different characters or several words.");
  if (len > 256) problems.push("Keep it under 256 characters.");
  const lower = s.toLowerCase();
  const common = COMMON.some((c) => lower.includes(c));
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(s)).length;
  let score = 0;
  if (len >= MIN_PASSPHRASE && distinct >= 5) score = len >= 24 || (len >= 16 && classes >= 3) ? 3 : len >= 16 || classes >= 3 ? 2 : 1;
  if (common && score > 1) score = 1;
  const label = problems.length ? (len < MIN_PASSPHRASE ? "too short" : "weak") : (["weak", "weak", "fair", "strong"] as const)[score] ?? "weak";
  const hint =
    problems.length > 0
      ? (problems[0] as string)
      : score === 3
        ? "Strong. Write it down somewhere you will find it: if you lose it, the file cannot be opened by anyone, including us."
        : score === 2
          ? "Fair. A longer phrase of your own words is stronger."
          : "Weak. Anyone who gets this file could try guessing it, so add more words.";
  return { ok: problems.length === 0, score: score as 0 | 1 | 2 | 3, label, hint, problems };
}
