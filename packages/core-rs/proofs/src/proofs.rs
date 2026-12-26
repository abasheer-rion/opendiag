//! The harnesses. Bounds: frames of 0 to `MAX_FRAME` bytes, a grant with up to 2 listed blocks of up to 2 bytes each
//! (the block length field itself is any number), up to 2 clear modules, and any target, clock and expiry (NaN and infinities included).
use opendiag_ceiling::{decide, Decision, DidGrant, Frame, Grant, Mode, Security};

/// Longest frame the harnesses cover. A write with a 2-byte block is 5 bytes, a clear is 4.
const MAX_FRAME: usize = 6;

fn any_security() -> Security {
    let n: u8 = kani::any();
    kani::assume(n < 3);
    match n {
        0 => Security::None,
        1 => Security::Seed,
        _ => Security::SimKey,
    }
}

/// Everything symbolic. Built into caller-owned storage so the borrows live long enough.
struct Store {
    mask: [[u8; 2]; 2],
    saved: [[u8; 2]; 2],
    clear: [u16; 2],
}

fn any_store() -> Store {
    Store { mask: kani::any(), saved: kani::any(), clear: kani::any() }
}

fn make_dids<'a>(s: &'a Store) -> [DidGrant<'a>; 2] {
    [
        DidGrant { did: kani::any(), len: kani::any(), mask: &s.mask[0], saved: &s.saved[0] },
        DidGrant { did: kani::any(), len: kani::any(), mask: &s.mask[1], saved: &s.saved[1] },
    ]
}

fn make_grant<'a>(s: &'a Store, dids: &'a [DidGrant<'a>; 2]) -> Grant<'a> {
    let nd: usize = kani::any();
    kani::assume(nd <= 2);
    let has_clear: bool = kani::any();
    let nc: usize = kani::any();
    kani::assume(nc <= 2);
    Grant {
        target: kani::any(),
        dids: &dids[..nd],
        security: any_security(),
        clear: if has_clear { Some(&s.clear[..nc]) } else { None },
        expires_at: kani::any(),
    }
}

fn any_frame() -> ([u8; MAX_FRAME], usize, f64) {
    let data: [u8; MAX_FRAME] = kani::any();
    let len: usize = kani::any();
    kani::assume(len <= MAX_FRAME);
    (data, len, kani::any())
}

/// Services that must never be accepted, in any mode, for any bytes after the first.
fn is_forbidden(sid: u8) -> bool {
    matches!(sid, 0x34..=0x38 | 0x3d | 0x23 | 0x31 | 0x11 | 0x28 | 0x83 | 0x85 | 0x87 | 0x2f | 0x2a)
}

/// P1: forbidden services (flash 0x34 to 0x38, memory 0x23 and 0x3d, routine 0x31, reset, bus control, IO control, periodic) are never accepted.
#[kani::proof]
#[kani::unwind(4)]
fn forbidden_services_are_never_accepted() {
    let (data, len, target) = any_frame();
    kani::assume(len >= 1 && is_forbidden(data[0]));
    let store = any_store();
    let dids = make_dids(&store);
    let grant = make_grant(&store, &dids);
    let now: f64 = kani::any();
    let armed: bool = kani::any();
    let mode = if armed { Mode::Armed { grant, now } } else { Mode::Safe };
    assert!(!decide(Frame { target, data: &data[..len] }, &mode).is_accept());
}

/// P2: the programming session request (0x10 0x02) is never accepted, whatever follows it, in any mode.
#[kani::proof]
#[kani::unwind(4)]
fn programming_session_is_never_accepted() {
    let (data, len, target) = any_frame();
    kani::assume(len >= 2 && data[0] == 0x10 && data[1] == 0x02);
    let store = any_store();
    let dids = make_dids(&store);
    let grant = make_grant(&store, &dids);
    let now: f64 = kani::any();
    let armed: bool = kani::any();
    let mode = if armed { Mode::Armed { grant, now } } else { Mode::Safe };
    assert!(!decide(Frame { target, data: &data[..len] }, &mode).is_accept());
}

/// P3: the security KEY (0x27, even sub-function) is accepted only for an armed grant that says simulator key, for the right module, in time.
/// In the read-only mode, and for every other grant, it is never accepted.
#[kani::proof]
#[kani::unwind(4)]
fn security_key_only_for_a_simulator_grant() {
    let (data, len, target) = any_frame();
    kani::assume(len >= 2 && data[0] == 0x27 && data[1] % 2 == 0);
    let store = any_store();
    let dids = make_dids(&store);
    let grant = make_grant(&store, &dids);
    let now: f64 = kani::any();
    let armed: bool = kani::any();
    let mode = if armed { Mode::Armed { grant, now } } else { Mode::Safe };
    let accepted = decide(Frame { target, data: &data[..len] }, &mode).is_accept();
    // Not vacuous: some frame of this kind IS accepted, so the assertions below are really checked on something.
    kani::cover!(accepted, "an accepted frame of this kind exists");
    if accepted {
        assert!(armed);
        assert!(data[1] == 0x02);
        assert!(matches!(grant.security, Security::SimKey));
        assert!(grant.clear.is_none());
        assert!(target == grant.target as f64);
        assert!(now < grant.expires_at);
    }
}

/// P4: a write (0x2e) is accepted only inside the grant: armed, right module, before expiry, a listed block, the exact length, and only
/// the bits the mask allows to differ from the saved copy.
#[kani::proof]
#[kani::unwind(5)]
fn writes_only_inside_the_grant() {
    let (data, len, target) = any_frame();
    kani::assume(len >= 1 && data[0] == 0x2e);
    let store = any_store();
    let dids = make_dids(&store);
    let grant = make_grant(&store, &dids);
    let now: f64 = kani::any();
    let armed: bool = kani::any();
    let mode = if armed { Mode::Armed { grant, now } } else { Mode::Safe };
    let accepted = decide(Frame { target, data: &data[..len] }, &mode).is_accept();
    // Not vacuous: some frame of this kind IS accepted, so the assertions below are really checked on something.
    kani::cover!(accepted, "an accepted frame of this kind exists");
    if accepted {
        assert!(armed);
        assert!(grant.clear.is_none());
        assert!(target == grant.target as f64);
        assert!(now < grant.expires_at);
        assert!(len >= 4);
        let did = ((data[1] as u16) << 8) | data[2] as u16;
        let mut found = false;
        for e in grant.dids {
            if e.did == did {
                found = true;
                assert!(len - 3 == e.len && e.mask.len() == e.len && e.saved.len() == e.len);
                let mut i = 0;
                while i < e.len {
                    assert!((data[3 + i] ^ e.saved[i]) & !e.mask[i] == 0);
                    i += 1;
                }
                break;
            }
        }
        assert!(found);
    }
}

/// P5: a clear (0x14) is accepted only as "all codes of one listed module", with a clear grant, in time.
#[kani::proof]
#[kani::unwind(4)]
fn clears_only_all_codes_of_a_listed_module() {
    let (data, len, target) = any_frame();
    kani::assume(len >= 1 && data[0] == 0x14);
    let store = any_store();
    let dids = make_dids(&store);
    let grant = make_grant(&store, &dids);
    let now: f64 = kani::any();
    let armed: bool = kani::any();
    let mode = if armed { Mode::Armed { grant, now } } else { Mode::Safe };
    let accepted = decide(Frame { target, data: &data[..len] }, &mode).is_accept();
    // Not vacuous: some frame of this kind IS accepted, so the assertions below are really checked on something.
    kani::cover!(accepted, "an accepted frame of this kind exists");
    if accepted {
        assert!(armed);
        assert!(len == 4 && data[1] == 0xff && data[2] == 0xff && data[3] == 0xff);
        assert!(now < grant.expires_at);
        let mods = grant.clear.unwrap();
        let mut hit = false;
        for m in mods {
            if *m as f64 == target {
                hit = true;
            }
        }
        assert!(hit);
    }
}

/// P6: the allowlist. Whatever is accepted starts with a service on the short list, and in the read-only mode with a smaller one still.
/// Any other first byte is refused, in every mode.
#[kani::proof]
#[kani::unwind(4)]
fn only_listed_services_are_ever_accepted() {
    let (data, len, target) = any_frame();
    let store = any_store();
    let dids = make_dids(&store);
    let grant = make_grant(&store, &dids);
    let now: f64 = kani::any();
    let armed: bool = kani::any();
    let mode = if armed { Mode::Armed { grant, now } } else { Mode::Safe };
    let accepted = decide(Frame { target, data: &data[..len] }, &mode).is_accept();
    // Not vacuous: some frame of this kind IS accepted, so the assertions below are really checked on something.
    kani::cover!(accepted, "an accepted frame of this kind exists");
    if accepted {
        assert!(len >= 1);
        let sid = data[0];
        let looking = matches!(sid, 0x01 | 0x02 | 0x03 | 0x07 | 0x09 | 0x0a | 0x19 | 0x22);
        assert!(looking || matches!(sid, 0x3e | 0x10 | 0x27 | 0x2e | 0x14));
        if !armed {
            let keepalive = sid == 0x3e && len == 2 && (data[1] == 0x00 || data[1] == 0x80);
            let default_session = sid == 0x10 && len == 2 && data[1] == 0x01;
            assert!(looking || keepalive || default_session);
        }
    }
}

/// P7: totality. For every frame and mode of the bounded shape, `decide` returns (no panic, no overflow, no out-of-range index, no
/// unreachable code), and the answer is either accept or a refusal that carries a reason.
#[kani::proof]
#[kani::unwind(5)]
fn decide_is_total() {
    let (data, len, target) = any_frame();
    let store = any_store();
    let dids = make_dids(&store);
    let grant = make_grant(&store, &dids);
    let now: f64 = kani::any();
    let armed: bool = kani::any();
    let mode = if armed { Mode::Armed { grant, now } } else { Mode::Safe };
    match decide(Frame { target, data: &data[..len] }, &mode) {
        Decision::Accept => {}
        Decision::Refuse(r) => assert!(r.reason.code() >= 1 && r.reason.code() <= 25),
    }
}

/// P8: a frame whose target is not a whole number from 0 to 65535 is refused (NaN, infinities, fractions, negatives, 65536 and up).
#[kani::proof]
#[kani::unwind(4)]
fn a_bad_target_is_never_accepted() {
    let (data, len, target) = any_frame();
    kani::assume(!(target >= 0.0 && target <= 65535.0 && target.fract() == 0.0));
    let store = any_store();
    let dids = make_dids(&store);
    let grant = make_grant(&store, &dids);
    let now: f64 = kani::any();
    let armed: bool = kani::any();
    let mode = if armed { Mode::Armed { grant, now } } else { Mode::Safe };
    assert!(!decide(Frame { target, data: &data[..len] }, &mode).is_accept());
}
