/**
 * Plain-language pull request titles.
 *
 *   pnpm check:pr-title "Add a download page for the Mac app"      (try a title by hand)
 *   node scripts/check-pr-title.ts --event                           (CI: reads the pull request from GITHUB_EVENT_PATH)
 *
 * The title is what the owner reads in the list of merged work, so it must say what changed for a person, in ordinary words.
 * Technical depth goes in the description and in later comments. The rules and the reasons are in docs/ops/review-process.md.
 *
 * Fail-closed: on a pull request, a missing or unreadable event or title fails. The only way past a bad title is the label
 * "title-exempt", which only someone with triage access or above can put on a pull request (the owner, by policy: GitHub does not enforce owner-only).
 */
import { readFileSync } from "node:fs";

export const EXEMPT_LABEL = "title-exempt";
export const MIN_LENGTH = 12;
export const MAX_LENGTH = 72;

/** Words a person would not say. Matched whole, case-insensitive, with a plain "s" or "ed/ing" tail where it is listed. */
export const JARGON: readonly string[] = [
  "refactor", "refactors", "refactored", "refactoring",
  "ipc", "wasm", "webassembly", "asar", "dtc", "dtcs", "ecu", "ecus",
  "mutant", "mutants", "shard", "shards", "sharding", "sharded",
  "ci", "cd", "lint", "linter", "linting", "typecheck", "typechecking", "transpile", "polyfill", "monorepo", "idempotent", "regex",
  "boilerplate", "rebase", "rebased", "cherry-pick", "lockfile", "bikeshed",
  "wip", "chore", "misc", "fixup", "tmp", "stuff", "tweaks", "nits",
];
/** Phrases (more than one word) that are jargon. */
export const JARGON_PHRASES: readonly string[] = ["hash chain", "ci pipeline", "race condition", "dead code", "tech debt", "edge case", "edge cases", "code path", "call site", "call sites"];

/** Names that look like code but are plain: product and brand names. Compared whole, case-sensitive. */
export const NAME_ALLOW: readonly string[] = ["OpenDiag", "iPhone", "iPad", "macOS", "iOS", "iCloud", "GitHub", "OBDLink", "BimmerLink", "BimmerCode", "TypeScript", "JavaScript", "DoIP", "HSFZ", "CarPlay", "WiFi", "YouTube", "LinkedIn"];
/** All-capital words that are ordinary: names and short standard terms. */
export const CAPS_ALLOW: readonly string[] = ["BMW", "OBD", "OBD-II", "ELM327", "USB", "VIN", "PDF", "CSV", "JSON", "UI", "FAQ", "SRS", "ABS", "DPF", "ENET", "CAN", "UDS", "MB", "OK", "AM", "PM", "US", "UK", "AI", "DIY", "MIT", "ISO", "II", "F"];
/** Words with two hyphens that people really say. */
export const HYPHEN_ALLOW: readonly string[] = ["end-to-end", "step-by-step", "up-to-date", "out-of-date", "built-in", "one-click", "read-only", "state-of-the-art", "day-to-day", "by-the-book", "on-the-fly", "check-in", "two-step", "three-step", "up-to-the-minute", "mac-to-phone", "plug-and-play"];

/** Verbs a title may start with. "Show", "Make" and "Add" are the model. The list is long on purpose and easy to extend. */
export const START_VERBS: readonly string[] = [
  "accept", "add", "allow", "answer", "ask", "avoid", "back", "block", "bring", "build", "change", "check", "choose", "clean", "clear", "close", "collect",
  "combine", "compare", "connect", "correct", "count", "create", "cut", "debug", "decide", "delete", "describe", "detect", "disable",
  "document", "drop", "enable", "end", "ensure", "explain", "export", "extend", "fill", "find", "finish", "fix", "follow", "format", "gather",
  "get", "give", "group", "guard", "hide", "highlight", "hold", "import", "improve", "include", "keep", "launch", "let", "limit",
  "load", "lock", "look", "make", "mark", "match", "measure", "merge", "move", "open", "pick", "place", "prepare", "prevent",
  "print", "protect", "publish", "put", "read", "reduce", "refuse", "register", "release", "remember", "remove", "rename", "reorder", "repair",
  "replace", "require", "reset", "resolve", "restore", "retry", "return", "reword", "run", "save", "scan", "search", "send", "separate", "set",
  "settle", "share", "shorten", "show", "shrink", "simplify", "skip", "sort", "speed", "split", "start", "stop", "store", "stretch", "suggest",
  "support", "swap", "switch", "take", "talk", "teach", "tell", "tidy", "track", "treat", "trim", "try", "turn", "undo", "unify", "update",
  "upgrade", "use", "verify", "warn", "wait", "write", "rewrite", "redo", "reorganise", "reorganize", "organise", "organize", "sharpen",
  // Verbs only: words that are also common nouns (download, design, report, plan, test, list) are left out on purpose, so "Download page for..." still fails.
  "rebuild", "redesign", "capture", "expand", "approve", "install", "upload", "recover", "reject", "reuse", "strip", "raise", "grow",
  "smooth", "soften", "slow", "steady", "tighten", "widen", "fit", "pause", "play", "refresh", "rework", "separate", "stick", "wrap", "explain",
];

const FILE_EXTENSIONS = "ts|tsx|js|jsx|mjs|cjs|json|jsonl|md|mdx|yml|yaml|py|rs|toml|lock|css|scss|html|htm|sh|txt|plist|swift|sql|env|cfg|ini|png|jpg|jpeg|svg|dmg|zip";

export interface TitleContext {
  /** The pull request's branch name, when known. A title that repeats it is a branch name in disguise. */
  branch?: string;
}

export interface TitleVerdict {
  ok: boolean;
  problems: string[];
}

function words(title: string): string[] {
  return title.split(/\s+/).filter(Boolean);
}

function bare(w: string): string {
  return w.replace(/^[("'\u201c\u2018]+|[)"',.;:!?\u201d\u2019]+$/g, "");
}

/** Judge one title. Every problem is a plain sentence that says what to change. */
export function checkTitle(raw: string, ctx: TitleContext = {}): TitleVerdict {
  const problems: string[] = [];
  const add = (p: string): void => {
    problems.push(p);
  };
  if (typeof raw !== "string" || raw.length === 0) return { ok: false, problems: ["The title is empty."] };
  const title = raw;
  if (title !== title.trim()) add("Remove the spaces at the start or end of the title.");
  const t = title.trim();
  if (/[\r\n\t]/.test(t)) add("The title must be one line.");
  if (t.length < MIN_LENGTH) add(`The title is too short (${t.length} characters, at least ${MIN_LENGTH}). Say what changed for a person.`);
  if (t.length > MAX_LENGTH) add(`The title is too long (${t.length} characters, at most ${MAX_LENGTH}). Keep the detail for the description.`);
  // Characters a reader cannot see or cannot tell apart from plain ones. They would let a jargon word or a file name slip past the word lists below.
  if (/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}]/u.test(t)) add("Remove hidden or control characters (zero-width spaces, direction marks, soft hyphens) from the title.");
  if (t.normalize("NFKC") !== t) add("Use ordinary characters: no full-width letters, ligatures, odd spaces or other look-alike forms.");
  if (/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(t)) add("Write the title in Latin letters. Letters from other alphabets can look like English ones.");
  if (/[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(t)) add("Remove emoji from the title. Say it in words.");
  if (!/^\p{Lu}/u.test(t)) add("Start the title with a capital letter.");
  if (/[.!:;,]$/.test(t)) add("Do not end the title with punctuation (a full stop, colon, comma or similar).");
  if (/[`$<>{}|\\~^=_@*[\]]/.test(t)) add("Remove code symbols from the title (backticks, underscores, brackets, asterisks, slashes, equals signs). Say it in words.");
  if (t.includes("/")) add("Remove file paths and slashes from the title. Say what the change is for, not where it lives.");
  if (new RegExp(`\\b[\\w-]+\\.(?:${FILE_EXTENSIONS})\\b`, "i").test(t)) add("Remove file names from the title (anything ending in .ts, .json, .md and so on).");
  if (/\b(?:pnpm|npm|npx|git|sudo|node)\b/i.test(t) || /(?:^|\s)--?[a-z][\w-]*/i.test(t)) add("Remove commands and flags from the title.");
  if (/#\d+/.test(t)) add("Remove pull request and issue numbers from the title.");
  const dashed = t.replace(/[\u2010-\u2015\u2212]/g, "-");
  if (/\b[A-Za-z]{1,6}-\d{1,5}\b/.test(dashed) || /\b[A-Z]{2,}-[A-Z]\b/.test(dashed)) add("Remove ticket or item ids (such as H-019, SR-070 or M-123) from the title. Put them in the description.");
  if (/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/i.test(t) || /\b0x[0-9a-f]+\b/i.test(t)) add("Remove hex codes and commit ids from the title.");
  if (/^\s*(?:feat|fix|docs|chore|refactor|test|ci|build|perf|style|revert)(?:\([^)]*\))?!?:/i.test(t)) add("Do not use a conventional-commit label such as fix: or feat:.");
  else if (/^\[[^\]]*\]/.test(t) || /^[^:]{1,30}:\s/.test(t)) add('Do not start with a label and a colon (like "Pro:" or "CI:"). Write one sentence that starts with what you did.');
  if (/^(?:merge|revert)\b/i.test(t)) add("A title says what changed for a person, not that branches were merged or reverted.");

  const ws = words(t);
  if (ws.length < 3) add("Use at least three words, so it reads like a sentence.");

  let snake = false;
  let camel = false;
  let hyphen = false;
  let allCaps = 0;
  for (const w0 of ws) {
    const w = bare(w0);
    if (!w) continue;
    if (/[a-z0-9]_[a-z0-9]/i.test(w)) snake = true;
    const nameOk = NAME_ALLOW.includes(w);
    if (!nameOk && (/^[a-z]+[A-Z]/.test(w) || /^[A-Z][a-z0-9]+[A-Z]/.test(w) || /^[A-Z]{2,}[a-z]/.test(w))) camel = true;
    if (/-.*-/.test(w) && !HYPHEN_ALLOW.includes(w.toLowerCase())) hyphen = true;
    if (/^[A-Z]{3,}$/.test(w) && !CAPS_ALLOW.includes(w)) allCaps++;
  }
  if (snake) add("Remove names written with underscores (snake_case). Say it in words.");
  if (camel) add("Remove names written like fooBar or FooBar. Say it in words (product names such as OpenDiag are fine).");
  if (hyphen) add("Remove names joined by hyphens (like a branch name, pro-history-backup). Say it in words.");
  const letters = t.replace(/[^A-Za-z]/g, "");
  const upper = t.replace(/[^A-Z]/g, "");
  if (allCaps >= 2 || (letters.length >= 8 && upper.length / letters.length > 0.5)) add("Do not shout: too many words in capital letters.");

  const lower = ` ${t.toLowerCase().replace(/[^a-z0-9' -]+/g, " ")} `;
  const hits = new Set<string>();
  for (const j of JARGON) if (new RegExp(`(?:^|[^a-z0-9])${j.replace(/[-]/g, "[- ]")}(?![a-z0-9])`).test(lower)) hits.add(j);
  for (const j of JARGON_PHRASES) if (lower.includes(` ${j} `)) hits.add(j);
  if (hits.size > 0) add(`Replace jargon with plain words: ${[...hits].map((h) => `"${h}"`).join(", ")}.`);

  const branch = (ctx.branch ?? "").trim().toLowerCase();
  if (branch.length >= 4) {
    const forms = [branch, branch.replace(/[-_/]+/g, " ")];
    if (forms.some((x) => t.toLowerCase().includes(x))) add("The title repeats the branch name. Say what changed in ordinary words instead.");
  }

  const first = bare(ws[0] ?? "").toLowerCase();
  if (ws.length >= 1 && /^\p{Lu}/u.test(t) && !START_VERBS.includes(first) && problems.length === 0) {
    add(`Start with what you did, as a verb (Add, Fix, Make, Show, Stop, Let, Remove...), not "${bare(ws[0] ?? "")}". Example: "Show warning-lamp codes as failing, not stored".`);
  }
  return { ok: problems.length === 0, problems };
}

interface PullRequestEvent {
  pull_request?: { title?: unknown; head?: { ref?: unknown }; labels?: unknown };
}

/** What CI does with the pull request event. Returns the exit code and what to print. */
export function judgeEvent(eventName: string | undefined, eventJson: string | undefined): { code: number; lines: string[] } {
  // pull_request_target is judged too, so a later change of trigger cannot turn the check into a silent pass.
  if (eventName !== "pull_request" && eventName !== "pull_request_target") return { code: 0, lines: [`not a pull request (${eventName ?? "no event"}): no title to check`] };
  let ev: PullRequestEvent;
  try {
    ev = JSON.parse(eventJson ?? "") as PullRequestEvent;
  } catch {
    return { code: 1, lines: ["FAIL: the pull request event is missing or is not JSON, so the title cannot be checked"] };
  }
  const pr = ev.pull_request;
  if (!pr || typeof pr.title !== "string") return { code: 1, lines: ["FAIL: the pull request event has no title"] };
  const labels = Array.isArray(pr.labels) ? (pr.labels as { name?: unknown }[]).map((l) => l?.name) : [];
  const branch = typeof pr.head?.ref === "string" ? pr.head.ref : undefined;
  const v = checkTitle(pr.title, { branch });
  if (v.ok) return { code: 0, lines: [`ok: "${pr.title}"`] };
  const lines = [`The title "${pr.title}" is not plain language:`, ...v.problems.map((p) => `  - ${p}`), "See docs/ops/review-process.md, the section on titles."];
  if (labels.includes(EXEMPT_LABEL)) return { code: 0, lines: [...lines, `Passing anyway: the "${EXEMPT_LABEL}" label is on this pull request (the owner sets it).`] };
  return { code: 1, lines: ["FAIL: " + lines[0], ...lines.slice(1)] };
}

export function main(argv: string[], env: NodeJS.ProcessEnv): number {
  let result: { code: number; lines: string[] };
  if (argv[0] === "--event") {
    let json: string | undefined;
    try {
      json = env.GITHUB_EVENT_PATH ? readFileSync(env.GITHUB_EVENT_PATH, "utf8") : undefined;
    } catch {
      json = undefined;
    }
    result = judgeEvent(env.GITHUB_EVENT_NAME, json);
  } else {
    const bi = argv.indexOf("--branch");
    const branch = bi >= 0 ? argv[bi + 1] : undefined;
    const rest = bi < 0 ? argv : argv.filter((_, i) => i !== bi && i !== bi + 1);
    const title = rest.join(" ");
    if (!title) {
      console.log('usage: pnpm check:pr-title "Add a download page for the Mac app" [--branch name]');
      return 2;
    }
    const v = checkTitle(title, { branch });
    result = v.ok ? { code: 0, lines: [`ok: "${title}"`] } : { code: 1, lines: [`FAIL: "${title}"`, ...v.problems.map((p) => `  - ${p}`)] };
  }
  for (const l of result.lines) console.log(l);
  return result.code;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) process.exitCode = main(process.argv.slice(2), process.env);
