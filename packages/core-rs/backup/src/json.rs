//! A small JSON reader and the canonical writer, made to behave like JavaScript's `JSON.parse` and `JSON.stringify` on the
//! shapes the history and backup files use. Written here, not taken from a crate, because the hash of a history record is the
//! hash of the exact text the TypeScript makes: key order by UTF-16 code unit, numbers as JavaScript prints them, a lone
//! surrogate kept as `\udXXX`. A crate that is right for JSON in general is wrong for this in small ways.
//!
//! Strings are kept as UTF-16 code units (`Vec<u16>`), as JavaScript holds them.
//! Numbers are `f64`, as in JavaScript (an integer above 2^53 loses its low digits here as it does there).
//! Where this differs from `JSON.parse` the difference is listed in `docs/design/rust-core-backup.md`: only a nesting depth over [`MAX_DEPTH`].

use std::collections::BTreeMap;

/// Deepest nesting this reads. Real records are under 12 deep.
pub const MAX_DEPTH: usize = 128;

#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Num(f64),
    Str(Vec<u16>),
    Arr(Vec<Value>),
    /// Keyed by UTF-16 code units, so the map's own order is the order `Array.prototype.sort` gives the keys. A repeated key keeps the last value, as in JavaScript.
    Obj(BTreeMap<Vec<u16>, Value>),
}

pub fn u16s(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

impl Value {
    /// The member `key` of an object. `None` for anything that is not an object, or has no such member (JavaScript's `undefined`).
    pub fn get(&self, key: &str) -> Option<&Value> {
        match self {
            Value::Obj(m) => m.get(&u16s(key)),
            _ => None,
        }
    }
    pub fn is_obj(&self) -> bool {
        matches!(self, Value::Obj(_))
    }
    pub fn is_arr(&self) -> bool {
        matches!(self, Value::Arr(_))
    }
    pub fn is_str(&self) -> bool {
        matches!(self, Value::Str(_))
    }
    pub fn is_num(&self) -> bool {
        matches!(self, Value::Num(_))
    }
    pub fn as_str16(&self) -> Option<&[u16]> {
        match self {
            Value::Str(s) => Some(s),
            _ => None,
        }
    }
    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Value::Num(n) => Some(*n),
            _ => None,
        }
    }
    pub fn str_is(&self, s: &str) -> bool {
        matches!(self, Value::Str(v) if v.iter().copied().eq(s.encode_utf16()))
    }
    /// JavaScript truthiness of a parsed value.
    pub fn truthy(&self) -> bool {
        match self {
            Value::Null => false,
            Value::Bool(b) => *b,
            Value::Num(n) => !(*n == 0.0 || n.is_nan()),
            Value::Str(s) => !s.is_empty(),
            Value::Arr(_) | Value::Obj(_) => true,
        }
    }
}

/// `Number.isInteger`.
pub fn is_integer(n: f64) -> bool {
    n.is_finite() && n.floor() == n
}

#[derive(Debug, PartialEq, Eq)]
pub struct ParseError;

/// Reads bytes as UTF-8 (bad bytes become U+FFFD, as `Buffer.toString("utf8")` does) and then as JSON, whole.
pub fn parse_bytes(b: &[u8]) -> Result<Value, ParseError> {
    parse(&String::from_utf8_lossy(b))
}

pub fn parse(text: &str) -> Result<Value, ParseError> {
    let mut p = P { s: text.as_bytes(), t: text, i: 0 };
    p.ws();
    let v = p.value(0)?;
    p.ws();
    if p.i != p.s.len() {
        return Err(ParseError);
    }
    Ok(v)
}

struct P<'a> {
    s: &'a [u8],
    t: &'a str,
    i: usize,
}

impl P<'_> {
    fn ws(&mut self) {
        while matches!(self.s.get(self.i), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.i += 1;
        }
    }
    fn eat(&mut self, lit: &[u8]) -> Result<(), ParseError> {
        if self.s[self.i..].starts_with(lit) {
            self.i += lit.len();
            Ok(())
        } else {
            Err(ParseError)
        }
    }
    fn value(&mut self, depth: usize) -> Result<Value, ParseError> {
        if depth > MAX_DEPTH {
            return Err(ParseError);
        }
        match self.s.get(self.i) {
            Some(b'n') => self.eat(b"null").map(|_| Value::Null),
            Some(b't') => self.eat(b"true").map(|_| Value::Bool(true)),
            Some(b'f') => self.eat(b"false").map(|_| Value::Bool(false)),
            Some(b'"') => self.string().map(Value::Str),
            Some(b'[') => {
                self.i += 1;
                let mut v = Vec::new();
                self.ws();
                if self.s.get(self.i) == Some(&b']') {
                    self.i += 1;
                    return Ok(Value::Arr(v));
                }
                loop {
                    self.ws();
                    v.push(self.value(depth + 1)?);
                    self.ws();
                    match self.s.get(self.i) {
                        Some(b',') => self.i += 1,
                        Some(b']') => {
                            self.i += 1;
                            return Ok(Value::Arr(v));
                        }
                        _ => return Err(ParseError),
                    }
                }
            }
            Some(b'{') => {
                self.i += 1;
                let mut m = BTreeMap::new();
                self.ws();
                if self.s.get(self.i) == Some(&b'}') {
                    self.i += 1;
                    return Ok(Value::Obj(m));
                }
                loop {
                    self.ws();
                    if self.s.get(self.i) != Some(&b'"') {
                        return Err(ParseError);
                    }
                    let k = self.string()?;
                    self.ws();
                    if self.s.get(self.i) != Some(&b':') {
                        return Err(ParseError);
                    }
                    self.i += 1;
                    self.ws();
                    let v = self.value(depth + 1)?;
                    m.insert(k, v);
                    self.ws();
                    match self.s.get(self.i) {
                        Some(b',') => self.i += 1,
                        Some(b'}') => {
                            self.i += 1;
                            return Ok(Value::Obj(m));
                        }
                        _ => return Err(ParseError),
                    }
                }
            }
            Some(b'-' | b'0'..=b'9') => self.number(),
            _ => Err(ParseError),
        }
    }
    fn digits(&mut self) -> usize {
        let st = self.i;
        while matches!(self.s.get(self.i), Some(b'0'..=b'9')) {
            self.i += 1;
        }
        self.i - st
    }
    fn number(&mut self) -> Result<Value, ParseError> {
        let st = self.i;
        if self.s.get(self.i) == Some(&b'-') {
            self.i += 1;
        }
        match self.s.get(self.i) {
            Some(b'0') => self.i += 1,
            Some(b'1'..=b'9') => {
                self.digits();
            }
            _ => return Err(ParseError),
        }
        if self.s.get(self.i) == Some(&b'.') {
            self.i += 1;
            if self.digits() == 0 {
                return Err(ParseError);
            }
        }
        if matches!(self.s.get(self.i), Some(b'e' | b'E')) {
            self.i += 1;
            if matches!(self.s.get(self.i), Some(b'+' | b'-')) {
                self.i += 1;
            }
            if self.digits() == 0 {
                return Err(ParseError);
            }
        }
        // ASCII only, so this is valid UTF-8; Rust's float parser is correctly rounded like V8's.
        let t = std::str::from_utf8(&self.s[st..self.i]).map_err(|_| ParseError)?;
        t.parse::<f64>().map(Value::Num).map_err(|_| ParseError)
    }
    fn hex4(&mut self) -> Result<u16, ParseError> {
        let mut n: u16 = 0;
        for _ in 0..4 {
            let d = match self.s.get(self.i) {
                Some(c @ b'0'..=b'9') => c - b'0',
                Some(c @ b'a'..=b'f') => c - b'a' + 10,
                Some(c @ b'A'..=b'F') => c - b'A' + 10,
                _ => return Err(ParseError),
            };
            n = n * 16 + d as u16;
            self.i += 1;
        }
        Ok(n)
    }
    fn string(&mut self) -> Result<Vec<u16>, ParseError> {
        self.i += 1; // the opening quote
        let mut out: Vec<u16> = Vec::new();
        loop {
            let c = *self.s.get(self.i).ok_or(ParseError)?;
            match c {
                b'"' => {
                    self.i += 1;
                    return Ok(out);
                }
                0..=0x1f => return Err(ParseError),
                b'\\' => {
                    self.i += 1;
                    let e = *self.s.get(self.i).ok_or(ParseError)?;
                    self.i += 1;
                    match e {
                        b'"' => out.push(0x22),
                        b'\\' => out.push(0x5c),
                        b'/' => out.push(0x2f),
                        b'b' => out.push(8),
                        b'f' => out.push(12),
                        b'n' => out.push(10),
                        b'r' => out.push(13),
                        b't' => out.push(9),
                        b'u' => out.push(self.hex4()?),
                        _ => return Err(ParseError),
                    }
                }
                _ => {
                    // The text is valid UTF-8 (it came from a `str`): take one whole character.
                    let ch = self.t.get(self.i..).and_then(|r| r.chars().next()).ok_or(ParseError)?;
                    let mut buf = [0u16; 2];
                    out.extend_from_slice(ch.encode_utf16(&mut buf));
                    self.i += ch.len_utf8();
                }
            }
        }
    }
}

// ---- writing -------------------------------------------------------------------------------------------------

/// `JSON.stringify` of a string: the same escapes, a lone surrogate as `\udxxx` in lower case.
pub fn write_string(out: &mut String, s: &[u16]) {
    out.push('"');
    let mut i = 0;
    while i < s.len() {
        let u = s[i];
        i += 1;
        match u {
            0x22 => out.push_str("\\\""),
            0x5c => out.push_str("\\\\"),
            8 => out.push_str("\\b"),
            12 => out.push_str("\\f"),
            10 => out.push_str("\\n"),
            13 => out.push_str("\\r"),
            9 => out.push_str("\\t"),
            0..=0x1f => out.push_str(&format!("\\u{:04x}", u)),
            0xd800..=0xdbff => {
                if i < s.len() && (0xdc00..=0xdfff).contains(&s[i]) {
                    let c = 0x10000 + (((u as u32) - 0xd800) << 10) + ((s[i] as u32) - 0xdc00);
                    out.push(char::from_u32(c).unwrap_or('\u{fffd}'));
                    i += 1;
                } else {
                    out.push_str(&format!("\\u{:04x}", u));
                }
            }
            0xdc00..=0xdfff => out.push_str(&format!("\\u{:04x}", u)),
            _ => out.push(char::from_u32(u as u32).unwrap_or('\u{fffd}')),
        }
    }
    out.push('"');
}

/// The fewest digits that read back as `n`, and of those the closest to `n`, a tie going to the even digit (the ECMAScript rule).
/// Rust's `{:e}` gives the fewest digits but breaks a tie upwards (1820163521915674.25 prints `.3` there, `.2` in JavaScript);
/// asking for that many digits explicitly rounds to even.
fn shortest(n: f64) -> String {
    let e = format!("{n:e}");
    let digits = e.split('e').next().unwrap_or("").chars().filter(char::is_ascii_digit).count();
    let rounded = format!("{n:.*e}", digits.saturating_sub(1));
    if rounded.parse::<f64>() == Ok(n) {
        rounded
    } else {
        e
    }
}

/// `String(n)` for a finite number, as ECMAScript prints it. `JSON.stringify` prints `null` for NaN and the infinities (see [`write_canon`]).
pub fn js_number(n: f64) -> String {
    if n.is_nan() {
        return "NaN".into();
    }
    if n == 0.0 {
        return "0".into();
    }
    if n.is_infinite() {
        return if n.is_sign_negative() { "-Infinity".into() } else { "Infinity".into() };
    }
    let neg = n.is_sign_negative();
    // The shortest digits that read back as the same number: "d.ddde<exp>".
    let e = shortest(n.abs());
    let (mant, exp) = e.split_once('e').unwrap_or((&e, "0"));
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let nn = exp.parse::<i32>().unwrap_or(0) + 1; // the decimal point sits after the first nn digits
    let mut s = String::new();
    if neg {
        s.push('-');
    }
    if k <= nn && nn <= 21 {
        s.push_str(&digits);
        for _ in 0..(nn - k) {
            s.push('0');
        }
    } else if 0 < nn && nn <= 21 {
        s.push_str(&digits[..nn as usize]);
        s.push('.');
        s.push_str(&digits[nn as usize..]);
    } else if -6 < nn && nn <= 0 {
        s.push_str("0.");
        for _ in 0..(-nn) {
            s.push('0');
        }
        s.push_str(&digits);
    } else {
        let ex = nn - 1;
        s.push_str(&digits[..1]);
        if k > 1 {
            s.push('.');
            s.push_str(&digits[1..]);
        }
        s.push('e');
        s.push(if ex.is_negative() { '-' } else { '+' });
        s.push_str(&ex.abs().to_string());
    }
    s
}

/// The TypeScript `canonJson`: keys sorted by UTF-16 code unit, no spaces, numbers as JavaScript prints them (`null` for a non-finite one).
pub fn write_canon(out: &mut String, v: &Value) {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(true) => out.push_str("true"),
        Value::Bool(false) => out.push_str("false"),
        Value::Num(n) => {
            if n.is_finite() {
                out.push_str(&js_number(*n));
            } else {
                out.push_str("null");
            }
        }
        Value::Str(s) => write_string(out, s),
        Value::Arr(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_canon(out, x);
            }
            out.push(']');
        }
        Value::Obj(m) => {
            out.push('{');
            for (i, (k, x)) in m.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_string(out, k);
                out.push(':');
                write_canon(out, x);
            }
            out.push('}');
        }
    }
}

pub fn canon(v: &Value) -> String {
    let mut s = String::new();
    write_canon(&mut s, v);
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_print_like_javascript() {
        for (n, want) in [
            (0.0, "0"),
            (-0.0, "0"),
            (1.0, "1"),
            (-1.5, "-1.5"),
            (100.0, "100"),
            (1e21, "1e+21"),
            (1e20, "100000000000000000000"),
            (123456789012345680000.0, "123456789012345680000"),
            (1.5e-7, "1.5e-7"),
            (0.000001, "0.000001"),
            (1e-7, "1e-7"),
            (0.1, "0.1"),
            (5e-324, "5e-324"),
            (1.7976931348623157e308, "1.7976931348623157e+308"),
            (9007199254740993.0, "9007199254740992"),
            (4.35, "4.35"),
            (0.30000000000000004, "0.30000000000000004"),
            // Exactly half way between two shortest forms: the even digit.
            (7_280_654_087_662_697.0 / 4.0, "1820163521915674.2"),
        ] {
            assert_eq!(js_number(n), want, "{n:e}");
        }
    }

    #[test]
    fn canon_sorts_by_utf16_unit_not_by_code_point() {
        // U+FF5E (BMP, above the surrogates' block) sorts after U+1F600 (surrogate pair D83D...) in UTF-16, before it in UTF-8.
        let v = parse("{\"\u{ff5e}\":1,\"\u{1f600}\":2,\"a\":3}").unwrap();
        assert_eq!(canon(&v), "{\"a\":3,\"\u{1f600}\":2,\"\u{ff5e}\":1}");
    }

    #[test]
    fn lone_surrogate_survives_as_an_escape() {
        let v = parse("\"\\ud800x\\udc00\"").unwrap();
        assert_eq!(canon(&v), "\"\\ud800x\\udc00\"");
        let v = parse("\"\\ud83d\\ude00\"").unwrap();
        assert_eq!(canon(&v), "\"\u{1f600}\"");
    }

    #[test]
    fn strictness_matches_json_parse() {
        for bad in [
            "",
            " ",
            "01",
            "1.",
            ".5",
            "+1",
            "[1,]",
            "{\"a\":1,}",
            "'a'",
            "\"\t\"",
            "\"\\x\"",
            "tru",
            "[1 2]",
            "{\"a\" 1}",
            "1e",
            "-",
            "NaN",
            "\u{feff}1",
            "[]x",
            "\"\\u12\"",
        ] {
            assert!(parse(bad).is_err(), "{bad:?} should be refused");
        }
        for good in ["0", "-0", "1e5", "1E+5", "[ ]", "{ }", " \t\r\n1 ", "\"\\/\"", "[[],{}]"] {
            assert!(parse(good).is_ok(), "{good:?} should be read");
        }
    }

    #[test]
    fn repeated_key_keeps_the_last() {
        assert_eq!(canon(&parse("{\"a\":1,\"a\":2}").unwrap()), "{\"a\":2}");
    }

    #[test]
    fn huge_exponent_is_infinity_and_prints_null() {
        assert_eq!(canon(&parse("[1e400,-1e400]").unwrap()), "[null,null]");
    }

    #[test]
    fn depth_is_capped() {
        let ok = format!("{}{}", "[".repeat(100), "]".repeat(100));
        assert!(parse(&ok).is_ok());
        let deep = format!("{}{}", "[".repeat(10_000), "]".repeat(10_000));
        assert!(parse(&deep).is_err());
    }
}
