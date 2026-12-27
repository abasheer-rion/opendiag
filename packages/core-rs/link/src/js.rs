//! JavaScript number and string behaviour that the TypeScript relies on, written out so the Rust gives the same text and the same answers.
//! Only what the link and the lock use: number to text, `toFixed(1)`, text to number, `Math.max`.

/// `String(n)` for a JavaScript number.
pub fn num_to_string(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x == 0.0 {
        return "0".into();
    }
    if x.is_infinite() {
        return if x < 0.0 { "-Infinity".into() } else { "Infinity".into() };
    }
    if x < 0.0 {
        return format!("-{}", num_to_string(-x));
    }
    // Shortest digits that read back to the same number, as "d.ddde<exp>".
    let mut e = format!("{:e}", x);
    // Where two shortest answers are equally near, JavaScript takes the even one; Rust's shortest form does not. Rounding to the
    // same number of digits does, so it is used when it still reads back as the same number.
    let places = e.split('e').next().unwrap_or("").chars().filter(char::is_ascii_digit).count().saturating_sub(1);
    let rounded = format!("{:.*e}", places, x);
    if rounded.parse() == Ok(x) {
        e = rounded;
    }
    let (mant, exp) = e.split_once('e').unwrap_or((&e, "0"));
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let exp10: i32 = exp.parse().unwrap_or(0);
    let k = digits.len() as i32;
    let n = exp10 + 1;
    if k <= n && n <= 21 {
        format!("{}{}", digits, "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{}", "0".repeat((-n) as usize), digits)
    } else {
        let e = n - 1;
        let sign = if e < 0 { '-' } else { '+' };
        if k == 1 {
            format!("{}e{}{}", digits, sign, e.abs())
        } else {
            format!("{}.{}e{}{}", &digits[..1], &digits[1..], sign, e.abs())
        }
    }
}

/// `x.toFixed(1)`. Ties go up in size (the larger of the two nearest, as the specification says); Rust's own formatter rounds ties to even.
pub fn to_fixed1(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x.abs() >= 1e21 || x.is_infinite() {
        return num_to_string(x);
    }
    if x < 0.0 {
        // toFixed(-0.04) is "-0.0", and -0 itself gives "0.0".
        return format!("-{}", to_fixed1(-x));
    }
    // Minus zero is not below zero, and `toFixed` writes it as "0.0".
    let x = x.abs();
    // The exact decimal expansion of a double is finite; 60 places holds every digit that matters here.
    let long = format!("{:.60}", x);
    let (int, frac) = long.split_once('.').unwrap_or((&long, ""));
    let mut digits: Vec<u8> = int.bytes().map(|b| b - b'0').collect();
    let first = frac.as_bytes().first().map(|b| b - b'0').unwrap_or(0);
    let round_up = frac.as_bytes().get(1).map(|b| b - b'0').unwrap_or(0) >= 5;
    digits.push(first);
    if round_up {
        let mut i = digits.len();
        loop {
            if i == 0 {
                digits.insert(0, 1);
                break;
            }
            i -= 1;
            if digits[i] == 9 {
                digits[i] = 0;
            } else {
                digits[i] += 1;
                break;
            }
        }
    }
    let last = digits.pop().unwrap_or(0);
    let mut s: String = digits.iter().map(|d| (b'0' + d) as char).collect();
    if s.is_empty() {
        s.push('0');
    }
    format!("{}.{}", s, last)
}

/// `Number.isInteger`.
pub fn is_integer(x: f64) -> bool {
    x.is_finite() && x.trunc() == x
}

fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\u{9}' | '\u{a}' | '\u{b}' | '\u{c}' | '\u{d}' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

/// Hex, octal or binary digits, rounded once to the nearest number (ties to even), as JavaScript does. Adding up in `f64` would round at
/// every digit and can end one step away. `radix` is 2, 8 or 16.
fn radix_number(digits: &str, radix: u32) -> f64 {
    let bits = radix.trailing_zeros();
    // The first digits, exactly; then how many binary places follow them, and whether any of those was not zero.
    let (mut top, mut dropped, mut sticky) = (0u64, 0usize, false);
    for c in digits.chars() {
        let Some(d) = c.to_digit(radix) else { return f64::NAN };
        if top >> (64 - bits) == 0 {
            top = (top << bits) | u64::from(d);
        } else {
            dropped = dropped.saturating_add(bits as usize);
            sticky |= d != 0;
        }
    }
    // Once a digit is dropped `top` has at least 61 bits, so its lowest bit is below the rounding place and can stand for the rest.
    let mut v = (top | u64::from(sticky)) as f64;
    // Doubling is exact until it overflows to infinity, which 1100 doublings of anything but zero do.
    for _ in 0..dropped.min(1100) {
        v *= 2.0;
    }
    v
}

/// `Number(text)`: the string-to-number rules (trim, empty is 0, hex, octal, binary, Infinity, decimal; anything else NaN).
pub fn string_to_number(s: &str) -> f64 {
    let t = s.trim_matches(is_js_space);
    if t.is_empty() {
        return 0.0;
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    let radix_of = |p: &str| match p {
        "0x" | "0X" => Some(16),
        "0o" | "0O" => Some(8),
        "0b" | "0B" => Some(2),
        _ => None,
    };
    if t.len() > 2 {
        if let Some(r) = t.get(..2).and_then(radix_of) {
            return radix_number(&t[2..], r);
        }
    }
    // StrDecimalLiteral. Over these characters Rust's parser accepts exactly what JavaScript does; the check keeps out "inf" and "nan".
    if !t.bytes().all(|c| c.is_ascii_digit() || b"+-.eE".contains(&c)) {
        return f64::NAN;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// Seconds in a day, in ms.
const DAY: f64 = 86_400_000.0;

/// `new Date(ms).toTimeString().slice(0, 5)` with the time zone fixed to UTC: "HH:MM", or "Inval" for a time JavaScript cannot make a date from.
pub fn clock_hhmm_utc(ms: f64) -> String {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return "Inval".into();
    }
    let t = ms.trunc();
    let in_day = t.rem_euclid(DAY);
    let minutes = (in_day / 60_000.0).floor() as u32;
    format!("{:02}:{:02}", minutes / 60, minutes % 60)
}
