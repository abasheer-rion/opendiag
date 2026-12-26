//! Kani proofs (`cargo kani -p opendiag-link`). Compiled to nothing otherwise.
//!
//! Proved on the pieces the state machines are built from, not on the whole machines (those use growing lists and text, which Kani
//! cannot bound usefully; the property tests and the fuzzer drive the whole machines). Bounds: frames up to 6 bytes, one block of
//! 2 bytes, any clock and expiry (NaN and infinities included), any lease times.

use crate::armed::{expired, restore_spec, DidSpec, GrantSpec, OwnGrant};
use crate::lock::{foreign_lease, ForeignLease};
use opendiag_ceiling::{decide, Decision, Frame, Mode, Security};

fn frame() -> ([u8; 6], usize) {
    let data: [u8; 6] = kani::any();
    let len: usize = kani::any();
    kani::assume(len <= 6);
    (data, len)
}

/// Unarmed, the only frames that pass are reads, the keep-alive and the default session. No write, clear, unlock or other session.
#[kani::proof]
#[kani::unwind(8)]
fn no_write_when_unarmed() {
    let (data, len) = frame();
    let target: f64 = kani::any();
    let v = decide(Frame { target, data: &data[..len] }, &Mode::Safe);
    kani::cover!(v == Decision::Accept);
    if v == Decision::Accept {
        let sid = data[0];
        assert!(matches!(sid, 0x01 | 0x02 | 0x03 | 0x07 | 0x09 | 0x0a | 0x19 | 0x22 | 0x3e | 0x10));
        if sid == 0x10 {
            assert!(len == 2 && data[1] == 0x01);
        }
    }
}

/// After a disarm the grant in force is the restore grant: the only write it passes is the saved copy, byte for byte, in time; no clear.
#[kani::proof]
#[kani::unwind(8)]
fn after_a_disarm_only_the_saved_copy_can_be_written() {
    let saved: [u8; 2] = kani::any();
    let did: u16 = kani::any();
    let spec = GrantSpec {
        target: kani::any(),
        dids: vec![DidSpec { did, len: 2, mask: kani::any::<[u8; 2]>().to_vec(), saved: saved.to_vec() }],
        security: Security::None,
        clear: None,
    };
    let r = restore_spec(&spec);
    let expires_at: f64 = kani::any();
    let grant = OwnGrant { target: r.target, dids: r.dids, security: r.security, clear: r.clear, expires_at };
    let (data, len) = frame();
    let now: f64 = kani::any();
    let v = grant.decide(kani::any(), &data[..len], now);
    kani::cover!(v == Decision::Accept && data[0] == 0x2e);
    if v == Decision::Accept {
        assert!(data[0] != 0x14);
        if data[0] == 0x2e {
            assert!(len == 5 && data[1..3] == did.to_be_bytes() && data[3..5] == saved);
            assert!(now < expires_at);
        }
    }
}

/// Expiry always counts: any time at or past the end, or any time that is not a number, has run out.
#[kani::proof]
fn expiry_always_counts() {
    let now: f64 = kani::any();
    let end: f64 = kani::any();
    kani::cover!(!expired(now, end));
    if now >= end || now.is_nan() || end.is_nan() {
        assert!(expired(now, end));
    }
}

/// One holder: a window that is running (and of this start of the computer) is never taken over, whatever the clocks and limits say.
#[kani::proof]
fn a_live_holder_is_never_pushed_out() {
    let v = foreign_lease(true, kani::any(), kani::any(), kani::any(), kani::any(), kani::any());
    assert!(v == ForeignLease::Live);
}

/// A takeover needs a dead holder and a lease that has run out and does not come from the future. The clock here is any number
/// but NaN (Kani rejects arithmetic on NaN outright; a NaN clock is driven by the property tests).
#[kani::proof]
fn a_takeover_needs_a_dead_holder_and_an_old_lease() {
    let beat: f64 = kani::any();
    let expires: f64 = kani::any();
    let now: f64 = kani::any();
    let ttl: f64 = kani::any();
    let skew: f64 = kani::any();
    // `parse_lease` only lets finite lease times through.
    kani::assume(beat.is_finite() && expires.is_finite());
    kani::assume(!now.is_nan() && ttl.is_finite() && skew.is_finite());
    let v = foreign_lease(false, beat, expires, now, ttl, skew);
    kani::cover!(v == ForeignLease::Stale);
    assert!(v != ForeignLease::Live);
    if v == ForeignLease::Stale {
        assert!(now > expires && !(beat > now + skew) && !(expires > now + ttl + skew));
    }
}
