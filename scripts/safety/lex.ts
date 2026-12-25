/**
 * A small JavaScript and TypeScript lexer, only good enough to tell code from comments, strings, template text and regular
 * expression literals. Every static scan of the safety gate runs on its output, so a call hidden after a quote that holds
 * "//" or "/*" cannot be blanked away (the old comment stripper had that hole).
 *
 * `mask(text)` returns a string of the SAME LENGTH where:
 *   - comments are blanked (newlines kept, so line numbers stay true),
 *   - the inside of strings, template text and regex literals is blanked (the quote marks stay),
 *   - code, including the code inside `${...}` of a template, is untouched.
 * `maskKeep(text)` is the same, but string and template text is kept (comments and regex literals are still blanked).
 * Anything it cannot decide is treated as code, never as a comment: when in doubt the scan sees more, not less.
 */

const KEYWORDS_BEFORE_REGEX = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);

function lex(text: string, keepStrings: boolean): string {
  const n = text.length;
  const out: string[] = new Array(n);
  const blank = (i: number): void => {
    out[i] = text[i] === "\n" ? "\n" : " ";
  };
  const put = (i: number): void => {
    out[i] = text[i] as string;
  };
  // Stack of template-literal expression depths: each entry is the brace depth inside one ${ ... }.
  const stack: number[] = [];
  let lastSig = ""; // last significant code character, to tell a regex from a division
  let lastWord = "";
  let i = 0;
  const strBody = (i0: number, q: string): number => {
    // i0 is the index after the opening quote. Returns the index of the closing quote, or of the newline or end when unterminated.
    let j = i0;
    while (j < n) {
      const c = text[j] as string;
      if (c === "\\") {
        keepStrings ? put(j) : blank(j);
        if (j + 1 < n) keepStrings ? put(j + 1) : blank(j + 1);
        j += 2;
        continue;
      }
      if (c === q || (q !== "`" && c === "\n")) return j;
      keepStrings ? put(j) : blank(j);
      j++;
    }
    return j;
  };
  const template = (i0: number): number => {
    // i0 is the index after the opening backtick. Scans template text; on "${" pushes a code frame and returns the index after it.
    let j = i0;
    while (j < n) {
      const c = text[j] as string;
      if (c === "\\") {
        keepStrings ? put(j) : blank(j);
        if (j + 1 < n) keepStrings ? put(j + 1) : blank(j + 1);
        j += 2;
        continue;
      }
      if (c === "`") {
        put(j);
        lastSig = "`";
        return j + 1;
      }
      if (c === "$" && text[j + 1] === "{") {
        put(j);
        put(j + 1);
        stack.push(0);
        lastSig = "{";
        return j + 2;
      }
      keepStrings ? put(j) : blank(j);
      j++;
    }
    return j;
  };
  while (i < n) {
    const c = text[i] as string;
    const d = text[i + 1];
    if (c === "/" && d === "/") {
      while (i < n && text[i] !== "\n") blank(i++);
      continue;
    }
    if (c === "/" && d === "*") {
      blank(i);
      blank(i + 1);
      i += 2;
      while (i < n && !(text[i] === "*" && text[i + 1] === "/")) blank(i++);
      if (i < n) {
        blank(i);
        blank(i + 1);
        i += 2;
      }
      continue;
    }
    if (c === "'" || c === '"') {
      put(i);
      const j = strBody(i + 1, c);
      if (text[j] === c) put(j);
      i = j + 1;
      lastSig = c;
      lastWord = "";
      continue;
    }
    if (c === "`") {
      put(i);
      i = template(i + 1);
      lastWord = "";
      continue;
    }
    if (c === "{" && stack.length > 0) {
      stack[stack.length - 1]!++;
      put(i++);
      lastSig = "{";
      continue;
    }
    if (c === "}" && stack.length > 0) {
      if (stack[stack.length - 1] === 0) {
        stack.pop();
        put(i);
        i = template(i + 1);
        continue;
      }
      stack[stack.length - 1]!--;
      put(i++);
      lastSig = "}";
      continue;
    }
    if (c === "/") {
      const regexOk = lastSig === "" || /[(,=:[!&|?{};+\-*%<>~^]/.test(lastSig) || (/[A-Za-z_$]/.test(lastSig) && KEYWORDS_BEFORE_REGEX.has(lastWord));
      if (regexOk) {
        // A regular expression literal: to the next unescaped "/" outside a class, on the same line.
        let j = i + 1;
        let cls = false;
        let closed = false;
        while (j < n && text[j] !== "\n") {
          const e = text[j] as string;
          if (e === "\\") j += 2;
          else {
            if (e === "[") cls = true;
            else if (e === "]") cls = false;
            else if (e === "/" && !cls) {
              closed = true;
              break;
            }
            j++;
          }
        }
        if (closed) {
          put(i);
          for (let k = i + 1; k < j; k++) blank(k);
          put(j);
          i = j + 1;
          while (i < n && /[a-z]/.test(text[i] as string)) put(i++);
          lastSig = "/";
          lastWord = "";
          continue;
        }
      }
      put(i++);
      lastSig = "/";
      lastWord = "";
      continue;
    }
    put(i);
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < n && /[\w$]/.test(text[j] as string)) put(j++);
      lastWord = text.slice(i, j);
      lastSig = text[j - 1] as string;
      i = j;
      continue;
    }
    lastSig = c;
    lastWord = "";
    i++;
  }
  for (let k = 0; k < n; k++) if (out[k] === undefined) out[k] = text[k] === "\n" ? "\n" : " ";
  return out.join("");
}

// The same file text is lexed many times in one run (every check, every attack of the red-team tests). Results are kept by text.
const cacheMask = new Map<string, string>();
const cacheKeep = new Map<string, string>();
const remember = (m: Map<string, string>, text: string, make: () => string): string => {
  const hit = m.get(text);
  if (hit !== undefined) return hit;
  const v = make();
  if (m.size > 1500) m.clear();
  m.set(text, v);
  return v;
};

/** Code only: comments, string text and regex bodies blanked. Same length as the input. */
export const mask = (text: string): string => remember(cacheMask, text, () => lex(text, false));
/** Code and string text: comments and regex bodies blanked. Same length as the input. */
export const maskKeep = (text: string): string => remember(cacheKeep, text, () => lex(text, true));

/** Index of the bracket that closes the one at `open` in masked text, or -1. */
export function matching(masked: string, open: number): number {
  const o = masked[open];
  const c = o === "(" ? ")" : o === "[" ? "]" : o === "{" ? "}" : "";
  if (!c) return -1;
  let depth = 0;
  for (let i = open; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === o) depth++;
    else if (ch === c && --depth === 0) return i;
  }
  return -1;
}

export interface TestCall {
  /** The call head as written: test, it, describe or suite, with any .skip, .only, .todo suffix. */
  head: string;
  /** The suffix words (skip, only, todo, ...). */
  mods: string[];
  title: string;
  /** Offset of the call in the text, and of the end of its argument list. */
  start: number;
  end: number;
  /** The text of the whole argument list, strings kept, comments blanked. */
  args: string;
  /** The same, strings blanked. */
  argsMasked: string;
}

/** Every test, it, describe or suite call in code (never in a comment or a string) whose first argument is a string. */
const cacheCalls = new Map<string, TestCall[]>();
export function testCalls(text: string): TestCall[] {
  const hit = cacheCalls.get(text);
  if (hit) return hit;
  if (cacheCalls.size > 600) cacheCalls.clear();
  const made = testCallsUncached(text);
  cacheCalls.set(text, made);
  return made;
}

function testCallsUncached(text: string): TestCall[] {
  const code = mask(text);
  const keep = maskKeep(text);
  const out: TestCall[] = [];
  const re = /(?<![\w$.])(test|it|describe|suite)((?:\s*\.\s*\w+)*)\s*\(\s*(["'`])/g;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    const q = m.index + m[0].length - 1;
    const quote = m[3] as string;
    // In the masked text the string body is blank, so the next quote of the same kind is the end.
    let e = q + 1;
    while (e < code.length && code[e] !== quote) e++;
    const open = code.indexOf("(", m.index + m[1]!.length);
    const close = matching(code, open);
    if (close < 0) continue;
    out.push({
      head: (m[1] as string) + (m[2] as string).replace(/\s+/g, ""),
      mods: [...(m[2] as string).matchAll(/\.\s*(\w+)/g)].map((x) => x[1] as string),
      title: keep.slice(q + 1, e),
      start: m.index,
      end: close,
      args: keep.slice(open + 1, close),
      argsMasked: code.slice(open + 1, close),
    });
  }
  return out;
}
