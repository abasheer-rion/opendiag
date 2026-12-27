//! The part of `passphrase.ts` that decides whether a passphrase may seal a file: `passphraseCheck(p).ok`, and the first sentence of
//! `problems`. The strength label and hint are screen text and stay in TypeScript.
//!
//! Known small difference: "distinct characters" lower-cases the text. Rust and JavaScript both apply the final-sigma rule, but their Unicode
//! tables are of different versions, so a rare character could be counted differently. It matters only at exactly 4 or 5 distinct characters.

use std::collections::BTreeSet;
use unicode_normalization::UnicodeNormalization;

pub const MIN_PASSPHRASE: usize = 12;

/// NFKC, as `String.prototype.normalize("NFKC")`.
pub fn nfkc(p: &str) -> String {
    p.nfkc().collect()
}

/// The first problem, or `None` when the passphrase is accepted. Same words as the TypeScript.
pub fn first_problem(p: &str) -> Option<&'static str> {
    let s = nfkc(p);
    let len = s.chars().count();
    let distinct = s.to_lowercase().chars().collect::<BTreeSet<char>>().len();
    if len < MIN_PASSPHRASE {
        return Some("Use at least 12 characters. A few ordinary words in a row works well.");
    }
    if distinct < 5 {
        return Some("Too repetitive. Use more different characters or several words.");
    }
    if len > 256 {
        return Some("Keep it under 256 characters.");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rules() {
        assert!(first_problem("short").unwrap().starts_with("Use at least 12"));
        assert!(first_problem("aaaaaaaaaaaaaaaa").unwrap().starts_with("Too repetitive"));
        assert_eq!(first_problem("correct horse battery staple"), None);
        assert_eq!(first_problem(&"ab cd".repeat(60)), Some("Keep it under 256 characters."));
        // 12 code points exactly, and 11
        assert_eq!(first_problem("abcdefghijkl"), None);
        assert!(first_problem("abcdefghijk").is_some());
    }

    #[test]
    fn counts_after_normalising() {
        // "ﬁ" (U+FB01) becomes "fi": 6 of them make 12 characters but only 2 distinct, so it is too repetitive, not too short.
        assert!(first_problem(&"\u{fb01}".repeat(6)).unwrap().starts_with("Too repetitive"));
    }
}
