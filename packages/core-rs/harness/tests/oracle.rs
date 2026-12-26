//! Cross-check of `decide` against the table-driven oracle (`packages/core-rs/oracle`). Test code only.
//! Every frame of one and two bytes, and a seeded stream of longer ones, in 12 modes. Reason and accept/refuse must be equal.
#![forbid(unsafe_code)]

use opendiag_ceiling::{decide, Decision, DidGrant, Frame, Grant, Mode, Security};
use opendiag_oracle::oracle;

static MASK: [u8; 2] = [0xff, 0x0f];
static SAVED: [u8; 2] = [0x10, 0x20];
static BAD_MASK: [u8; 1] = [0xff];
static CLEAR_MODULES: [u16; 2] = [0x12, 0x40];
static DIDS: [DidGrant<'static>; 3] = [
    DidGrant { did: 0x1234, len: 2, mask: &MASK, saved: &SAVED },
    DidGrant { did: 0x0100, len: 2, mask: &[0, 0], saved: &SAVED },
    DidGrant { did: 0x00ff, len: 2, mask: &BAD_MASK, saved: &SAVED },
];

fn modes() -> Vec<Mode<'static>> {
    let g = |security, clear: Option<&'static [u16]>, dids: &'static [DidGrant<'static>], target| Grant { target, dids, security, clear, expires_at: 1000.0 };
    let mut v = vec![Mode::Safe];
    for security in [Security::None, Security::Seed, Security::SimKey] {
        v.push(Mode::Armed { grant: g(security, None, &DIDS, 0x12), now: 10.0 });
    }
    v.push(Mode::Armed { grant: g(Security::SimKey, None, &DIDS, 0x12), now: 1000.0 });
    v.push(Mode::Armed { grant: g(Security::SimKey, None, &DIDS, 0x12), now: f64::NAN });
    v.push(Mode::Armed { grant: g(Security::SimKey, None, &DIDS, 0x13), now: 10.0 });
    v.push(Mode::Armed { grant: g(Security::None, Some(&CLEAR_MODULES), &[], 0x12), now: 10.0 });
    v.push(Mode::Armed { grant: g(Security::None, Some(&CLEAR_MODULES), &[], 0x12), now: 1000.0 });
    v.push(Mode::Armed { grant: g(Security::None, Some(&[]), &[], 0x12), now: 10.0 });
    v.push(Mode::Armed { grant: g(Security::SimKey, None, &[], 0), now: 10.0 });
    v.push(Mode::Armed { grant: Grant { target: 0x12, dids: &DIDS, security: Security::Seed, clear: None, expires_at: f64::NAN }, now: 10.0 });
    v
}

fn check(target: f64, data: &[u8], mode: &Mode<'_>) {
    let d = decide(Frame { target, data }, mode);
    let o = oracle(Frame { target, data }, mode);
    let same = match (&d, &o) {
        (Decision::Accept, Ok(())) => true,
        (Decision::Refuse(r), Err(want)) => r.reason == *want,
        _ => false,
    };
    assert!(same, "target {target} data {data:02x?} mode {mode:?}: decide {:?}, oracle {o:?}", d.reason());
}

#[test]
fn every_one_and_two_byte_frame_agrees() {
    for mode in modes() {
        for target in [0.0, 18.0, 19.0, 64.0, 65535.0, 65536.0, 1.5, -1.0, f64::NAN, f64::INFINITY] {
            check(target, &[], &mode);
            for a in 0u32..=255 {
                check(target, &[a as u8], &mode);
                for b in 0u32..=255 {
                    check(target, &[a as u8, b as u8], &mode);
                }
            }
        }
    }
}

/// A small, fixed generator (xorshift), so a failure repeats. Frames of 3 to 12 bytes whose first byte is one of the services that read more than two bytes.
#[test]
fn seeded_longer_frames_agree() {
    let mut s: u64 = 0x0d1a_6000_5eed_0001;
    let mut next = move || {
        s ^= s << 13;
        s ^= s >> 7;
        s ^= s << 17;
        s
    };
    let sids = [0x2e_u8, 0x14, 0x27, 0x10, 0x3e, 0x31, 0x34, 0x23, 0x22, 0x00, 0xff];
    let modes = modes();
    let cases: u64 = std::env::var("ORACLE_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(400_000);
    for _ in 0..cases {
        let len = 3 + (next() % 10) as usize;
        let mut data = vec![0u8; len];
        for b in data.iter_mut() {
            *b = match next() % 4 {
                0 => 0xff,
                1 => 0x00,
                2 => [0x12u8, 0x34, 0x10, 0x20, 0x33, 0x01, 0x02][(next() % 7) as usize],
                _ => next() as u8,
            };
        }
        data[0] = sids[(next() % sids.len() as u64) as usize];
        // Often aim at a listed block so the mask and length checks are reached.
        if data[0] == 0x2e && next() % 2 == 0 {
            data[1] = 0x12;
            data[2] = 0x34;
        }
        let target = [18.0, 18.0, 19.0, 64.0, 0.0][(next() % 5) as usize];
        let mode = &modes[(next() % modes.len() as u64) as usize];
        check(target, &data, mode);
    }
}
