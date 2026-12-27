//! `Number(text)` against values Node gives.
use opendiag_link::js::string_to_number;

#[test]
fn a_long_hex_octal_or_binary_number_is_rounded_once_as_javascript_does() {
    // 2^57 + 17 is above the halfway point, so it rounds up. Rounding at every digit gave 2^57.
    assert_eq!(string_to_number("0x200000000000011"), 144_115_188_075_855_904.0);
    // Exactly halfway: to the even one.
    assert_eq!(string_to_number("0x200000000000010"), 144_115_188_075_855_872.0);
    assert_eq!(string_to_number("0x20000000000001"), 9_007_199_254_740_992.0);
    assert_eq!(string_to_number("0x20000000000003"), 9_007_199_254_740_996.0);
    assert_eq!(string_to_number(&format!("0b1{}10001", "0".repeat(52))), 144_115_188_075_855_904.0);
    assert_eq!(string_to_number("0o10000000000000000021"), 144_115_188_075_855_904.0);
    assert_eq!(string_to_number(&format!("0x{}", "f".repeat(300))), f64::INFINITY);
    assert_eq!(string_to_number(&format!("0x{}", "0".repeat(300))), 0.0);
}

#[test]
fn digits_past_the_first_64_bits_still_decide_a_tie() {
    let down = 36_893_488_147_419_103_232.0; // 2^65
    let up = 36_893_488_147_419_111_424.0; // 2^65 + 2^13
                                           // Exactly halfway with only zeros after: to the even one.
    assert_eq!(string_to_number("0x20000000000001000"), down);
    // A one far below the halfway point makes it more than half.
    assert_eq!(string_to_number("0x20000000000001001"), up);
    // More than half already, with something dropped as well.
    assert_eq!(string_to_number("0x20000000000001011"), up);
    assert_eq!(string_to_number("0x200000000000010100"), up * 16.0);
}
