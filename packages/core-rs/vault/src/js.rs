//! JSON as JavaScript holds it. The vault hashes the text `JSON.stringify` makes of what `JSON.parse` read, so this keeps the two things
//! the other crates' readers do not need together: JavaScript's property order (array-index keys first, ascending, then the others as
//! first written; a repeated key keeps its first place and its last value) and strings as UTF-16 code units (a lone surrogate survives).

use opendiag_link::js::{num_to_string, string_to_number};
use std::collections::HashMap;

/// Deepest nesting read. Real entries are under 10 deep. The TypeScript reads further; past this the Rust calls the file unreadable.
pub const MAX_DEPTH: usize = 512;

#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Num(f64),
    Str(Vec<u16>),
    Arr(Vec<Value>),
    /// Already in JavaScript's property order, each key once.
    Obj(Vec<(Vec<u16>, Value)>),
}

/// JavaScript would throw a `TypeError` here (turning an object with its own `toString` member into a primitive).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TypeError;

pub fn u16s(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

impl Value {
    pub fn str(s: &str) -> Value {
        Value::Str(u16s(s))
    }
    /// The member `key` of an object. `None` is JavaScript's `undefined`.
    pub fn get(&self, key: &str) -> Option<&Value> {
        match self {
            Value::Obj(m) => m.iter().find(|(k, _)| k.iter().copied().eq(key.encode_utf16())).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn str_is(&self, s: &str) -> bool {
        matches!(self, Value::Str(v) if v.iter().copied().eq(s.encode_utf16()))
    }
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

/// An array-index property name: a canonical decimal below 2^32 - 1. JavaScript lists these first, in number order.
fn array_index(k: &[u16]) -> Option<u32> {
    if k.is_empty() || k.len() > 10 || (k.len() > 1 && k[0] == u16::from(b'0')) {
        return None;
    }
    let mut n: u64 = 0;
    for &c in k {
        let d = c.checked_sub(u16::from(b'0')).filter(|d| *d < 10)?;
        n = n * 10 + u64::from(d);
    }
    u32::try_from(n).ok().filter(|n| *n != u32::MAX)
}

/// Members in the order written, turned into a JavaScript object.
pub fn object(members: Vec<(Vec<u16>, Value)>) -> Value {
    let mut at: HashMap<Vec<u16>, usize> = HashMap::new();
    let mut out: Vec<(Vec<u16>, Value)> = Vec::new();
    for (k, v) in members {
        match at.get(&k) {
            Some(&i) => out[i].1 = v,
            None => {
                at.insert(k.clone(), out.len());
                out.push((k, v));
            }
        }
    }
    // A stable sort: index keys by number, every other key after them in the order first written.
    out.sort_by_key(|(k, _)| array_index(k).map_or((1, 0), |n| (0, n)));
    Value::Obj(out)
}

/// `JSON.parse`. `None` where JavaScript throws, and past [`MAX_DEPTH`].
pub fn parse(text: &str) -> Option<Value> {
    let mut p = P { s: text, i: 0 };
    p.ws();
    let v = p.value(0)?;
    p.ws();
    (p.i == p.s.len()).then_some(v)
}

struct P<'a> {
    s: &'a str,
    i: usize,
}

impl P<'_> {
    fn peek(&self) -> Option<u8> {
        self.s.as_bytes().get(self.i).copied()
    }
    fn ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.i += 1;
        }
    }
    fn take(&mut self, c: u8) -> bool {
        let hit = self.peek() == Some(c);
        self.i += usize::from(hit);
        hit
    }
    fn word(&mut self, w: &str, v: Value) -> Option<Value> {
        self.s.as_bytes()[self.i..].starts_with(w.as_bytes()).then(|| {
            self.i += w.len();
            v
        })
    }
    fn value(&mut self, depth: usize) -> Option<Value> {
        if depth > MAX_DEPTH {
            return None;
        }
        match self.peek()? {
            b'n' => self.word("null", Value::Null),
            b't' => self.word("true", Value::Bool(true)),
            b'f' => self.word("false", Value::Bool(false)),
            b'"' => self.string().map(Value::Str),
            b'[' => {
                self.i += 1;
                let mut a = Vec::new();
                self.ws();
                if self.take(b']') {
                    return Some(Value::Arr(a));
                }
                loop {
                    self.ws();
                    a.push(self.value(depth + 1)?);
                    self.ws();
                    if self.take(b']') {
                        return Some(Value::Arr(a));
                    }
                    if !self.take(b',') {
                        return None;
                    }
                }
            }
            b'{' => {
                self.i += 1;
                let mut m = Vec::new();
                self.ws();
                if self.take(b'}') {
                    return Some(object(m));
                }
                loop {
                    self.ws();
                    if self.peek() != Some(b'"') {
                        return None;
                    }
                    let k = self.string()?;
                    self.ws();
                    if !self.take(b':') {
                        return None;
                    }
                    self.ws();
                    m.push((k, self.value(depth + 1)?));
                    self.ws();
                    if self.take(b'}') {
                        return Some(object(m));
                    }
                    if !self.take(b',') {
                        return None;
                    }
                }
            }
            b'-' | b'0'..=b'9' => self.number(),
            _ => None,
        }
    }
    fn digits(&mut self) -> usize {
        let st = self.i;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.i += 1;
        }
        self.i - st
    }
    fn number(&mut self) -> Option<Value> {
        let st = self.i;
        self.take(b'-');
        if !self.take(b'0') && self.digits() == 0 {
            return None;
        }
        if self.take(b'.') && self.digits() == 0 {
            return None;
        }
        if self.take(b'e') || self.take(b'E') {
            if !self.take(b'+') {
                self.take(b'-');
            }
            if self.digits() == 0 {
                return None;
            }
        }
        self.s.get(st..self.i)?.parse::<f64>().ok().map(Value::Num)
    }
    fn string(&mut self) -> Option<Vec<u16>> {
        self.i += 1; // the opening quote
        let mut out = Vec::new();
        loop {
            let c = self.s.get(self.i..)?.chars().next()?;
            self.i += c.len_utf8();
            match c {
                '"' => return Some(out),
                '\u{0}'..='\u{1f}' => return None,
                '\\' => {
                    let e = self.peek()?;
                    self.i += 1;
                    out.push(match e {
                        b'"' => 0x22,
                        b'\\' => 0x5c,
                        b'/' => 0x2f,
                        b'b' => 8,
                        b'f' => 12,
                        b'n' => 10,
                        b'r' => 13,
                        b't' => 9,
                        b'u' => {
                            let h = self.s.get(self.i..self.i + 4)?;
                            if !h.bytes().all(|b| b.is_ascii_hexdigit()) {
                                return None;
                            }
                            self.i += 4;
                            u16::from_str_radix(h, 16).ok()?
                        }
                        _ => return None,
                    });
                }
                c => out.extend_from_slice(c.encode_utf16(&mut [0; 2])),
            }
        }
    }
}

fn write_string(out: &mut String, s: &[u16]) {
    out.push('"');
    for c in char::decode_utf16(s.iter().copied()) {
        match c {
            Ok('"') => out.push_str("\\\""),
            Ok('\\') => out.push_str("\\\\"),
            Ok('\u{8}') => out.push_str("\\b"),
            Ok('\u{c}') => out.push_str("\\f"),
            Ok('\n') => out.push_str("\\n"),
            Ok('\r') => out.push_str("\\r"),
            Ok('\t') => out.push_str("\\t"),
            Ok(c) if u32::from(c) < 0x20 => out.push_str(&format!("\\u{:04x}", u32::from(c))),
            Ok(c) => out.push(c),
            Err(e) => out.push_str(&format!("\\u{:04x}", e.unpaired_surrogate())),
        }
    }
    out.push('"');
}

fn write(out: &mut String, v: &Value, indent: usize, level: usize) {
    let line = |out: &mut String, level: usize| {
        if indent > 0 {
            out.push('\n');
            out.extend(std::iter::repeat_n(' ', indent * level));
        }
    };
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Num(n) if n.is_finite() => out.push_str(&num_to_string(*n)),
        Value::Num(_) => out.push_str("null"),
        Value::Str(s) => write_string(out, s),
        Value::Arr(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                line(out, level + 1);
                write(out, x, indent, level + 1);
            }
            if !a.is_empty() {
                line(out, level);
            }
            out.push(']');
        }
        Value::Obj(m) => {
            out.push('{');
            for (i, (k, x)) in m.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                line(out, level + 1);
                write_string(out, k);
                out.push(':');
                if indent > 0 {
                    out.push(' ');
                }
                write(out, x, indent, level + 1);
            }
            if !m.is_empty() {
                line(out, level);
            }
            out.push('}');
        }
    }
}

/// `JSON.stringify(v)`.
pub fn stringify(v: &Value) -> String {
    let mut s = String::new();
    write(&mut s, v, 0, 0);
    s
}

/// `JSON.stringify(v, null, 2)`.
pub fn stringify_pretty(v: &Value) -> String {
    let mut s = String::new();
    write(&mut s, v, 2, 0);
    s
}

enum Primitive {
    Str(Vec<u16>),
    Num(f64),
}

/// `String(x)` of a parsed value inside `Array.prototype.join` or `ToPrimitive`.
fn to_text(v: &Value) -> Result<Vec<u16>, TypeError> {
    Ok(match v {
        Value::Null => u16s("null"),
        Value::Bool(b) => u16s(if *b { "true" } else { "false" }),
        Value::Num(n) => u16s(&num_to_string(*n)),
        Value::Str(s) => s.clone(),
        Value::Arr(a) => {
            let mut out = Vec::new();
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(u16::from(b','));
                }
                if !matches!(x, Value::Null) {
                    out.extend(to_text(x)?);
                }
            }
            out
        }
        // A parsed `toString` member is data, not a function, and `valueOf` returns the object: JavaScript throws.
        Value::Obj(_) if v.get("toString").is_some() => return Err(TypeError),
        Value::Obj(_) => u16s("[object Object]"),
    })
}

fn primitive(v: Option<&Value>) -> Result<Primitive, TypeError> {
    Ok(match v {
        None => Primitive::Num(f64::NAN),
        Some(Value::Null) => Primitive::Num(0.0),
        Some(Value::Bool(b)) => Primitive::Num(f64::from(u8::from(*b))),
        Some(Value::Num(n)) => Primitive::Num(*n),
        Some(v) => Primitive::Str(to_text(v)?),
    })
}

fn text_number(s: &[u16]) -> f64 {
    // A lone surrogate becomes U+FFFD, which is not part of any number either.
    string_to_number(&String::from_utf16_lossy(s))
}

/// `Number(v)`. `None` is `undefined`.
pub fn to_number(v: Option<&Value>) -> Result<f64, TypeError> {
    Ok(match primitive(v)? {
        Primitive::Num(n) => n,
        Primitive::Str(s) => text_number(&s),
    })
}

/// `a > b`.
pub fn greater(a: Option<&Value>, b: Option<&Value>) -> Result<bool, TypeError> {
    let (a, b) = (primitive(a)?, primitive(b)?);
    Ok(match (a, b) {
        (Primitive::Str(a), Primitive::Str(b)) => a > b,
        (a, b) => {
            let n = |p: Primitive| match p {
                Primitive::Num(n) => n,
                Primitive::Str(s) => text_number(&s),
            };
            n(a) > n(b)
        }
    })
}
