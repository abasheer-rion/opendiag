//! Kani proofs of one small decision: the two length bytes of the checksum. The hashing and the JSON are not proved.

use crate::checksum::length_prefix;

/// Every length a DID can have reads back from its two bytes.
#[kani::proof]
fn length_prefix_is_big_endian_for_every_real_length() {
    let len: u16 = kani::any();
    assert!(length_prefix(f64::from(len)) == len.to_be_bytes());
}
