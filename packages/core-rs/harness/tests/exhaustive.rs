//! Exhaustive checks where random testing is too thin. Found by a hand mutation (`data[2]` read as `data[1]` in the clear group): random
//! clear frames hit the one family that tells the two apart (first byte 0xFF, last byte 0xFF, middle byte anything) about once in 65,536 draws.
//! So every one of the 16,777,216 clear groups is tried, and every one of the 65,536 block identifiers.
#![forbid(unsafe_code)]

use opendiag_ceiling::{decide, Decision, DidGrant, Frame, Grant, Mode, Reason, Security};

fn clear_grant(exp: f64) -> Grant<'static> {
    static MODULES: [u16; 2] = [0x12, 0x40];
    Grant { target: 0x12, dids: &[], security: Security::None, clear: Some(&MODULES), expires_at: exp }
}

#[test]
fn every_clear_group_is_refused_except_all_codes() {
    let mode = Mode::Armed { grant: clear_grant(1000.0), now: 10.0 };
    let mut accepted = 0u32;
    for group in 0u32..=0x00ff_ffff {
        let data = [0x14, (group >> 16) as u8, (group >> 8) as u8, group as u8];
        let d = decide(Frame { target: 18.0, data: &data }, &mode);
        let want_ok = group == 0x00ff_ffff;
        assert_eq!(d.is_accept(), want_ok, "group {group:06x}");
        if group == 0x00ff_ff33 {
            assert_eq!(d.reason(), Some(Reason::EmissionsHidden));
        } else if !want_ok {
            assert_eq!(d.reason(), Some(Reason::ClearGroup), "group {group:06x}");
        }
        accepted += d.is_accept() as u32;
    }
    assert_eq!(accepted, 1);
}

#[test]
fn clear_group_is_refused_at_every_clock_and_module_edge() {
    // The all-codes group, with each of the other conditions one step off.
    let all = [0x14, 0xff, 0xff, 0xff];
    let ok = |target: f64, now: f64, exp: f64| decide(Frame { target, data: &all }, &Mode::Armed { grant: clear_grant(exp), now }).is_accept();
    assert!(ok(18.0, 10.0, 1000.0));
    assert!(ok(64.0, 999.0, 1000.0));
    assert!(!ok(18.0, 1000.0, 1000.0), "at the expiry instant");
    assert!(!ok(18.0, f64::NAN, 1000.0));
    assert!(!ok(18.0, 10.0, f64::NAN));
    assert!(!ok(19.0, 10.0, 1000.0), "module not listed");
    assert!(!ok(0.0, 10.0, 1000.0), "module 0 not listed");
    assert!(ok(18.0, 1e300, f64::INFINITY));
    assert!(!ok(18.0, f64::INFINITY, f64::INFINITY));
}

#[test]
fn only_the_listed_block_identifier_is_writable() {
    static MASK: [u8; 2] = [0xff, 0x00];
    static SAVED: [u8; 2] = [0x10, 0x20];
    let dids = [DidGrant { did: 0x1234, len: 2, mask: &MASK, saved: &SAVED }, DidGrant { did: 0x00ff, len: 2, mask: &MASK, saved: &SAVED }];
    let mode = Mode::Armed { grant: Grant { target: 0x12, dids: &dids, security: Security::None, clear: None, expires_at: 1000.0 }, now: 10.0 };
    let mut accepted = Vec::new();
    for did in 0u32..=0xffff {
        let data = [0x2e, (did >> 8) as u8, did as u8, 0x77, 0x20];
        if matches!(decide(Frame { target: 18.0, data: &data }, &mode), Decision::Accept) {
            accepted.push(did);
        }
    }
    assert_eq!(accepted, vec![0x00ff, 0x1234]);
}

#[test]
fn every_two_byte_frame_in_safe_mode() {
    // Safe mode lets through exactly: the looking services (any second byte), 0x10 0x01, and the two keep-alives.
    for sid in 0u32..=0xff {
        for sub in 0u32..=0xff {
            let data = [sid as u8, sub as u8];
            let got = decide(Frame { target: 18.0, data: &data }, &Mode::Safe).is_accept();
            let want = matches!(sid, 0x01 | 0x02 | 0x03 | 0x07 | 0x09 | 0x0a | 0x19 | 0x22)
                || (sid == 0x10 && sub == 0x01)
                || (sid == 0x3e && (sub == 0x00 || sub == 0x80));
            assert_eq!(got, want, "{sid:02x} {sub:02x}");
        }
    }
}
