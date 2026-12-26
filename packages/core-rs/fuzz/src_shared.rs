// Shared by both fuzz targets (included with `include!`): turns the fuzzer's bytes into one frame and one mode.
//
// Byte 0 picks the mode (one of 12 fixed ones, like the differential corpus), byte 1 the clock, byte 2 the target, the rest is the frame.
// The grants are fixed on purpose: the fuzzer's job is the frame bytes and the situation, and a fixed grant keeps the corpus small and replayable.
use opendiag_ceiling::{DidGrant, Grant, Mode, Security};

static MASK: [u8; 2] = [0xff, 0x0f];
static SAVED: [u8; 2] = [0x10, 0x20];
static BAD_MASK: [u8; 1] = [0xff];
static CLEAR_MODULES: [u16; 2] = [0x12, 0x40];
static DIDS: [DidGrant<'static>; 3] = [
    DidGrant { did: 0x1234, len: 2, mask: &MASK, saved: &SAVED },
    DidGrant { did: 0x0100, len: 2, mask: &[0, 0], saved: &SAVED },
    DidGrant { did: 0x00ff, len: 2, mask: &BAD_MASK, saved: &SAVED },
];

pub fn decode(raw: &[u8]) -> Option<(f64, Mode<'static>, &[u8])> {
    let [m, c, t, data @ ..] = raw else { return None };
    let now = [10.0, 999.0, 1000.0, 1001.0, f64::NAN, f64::NEG_INFINITY, f64::INFINITY, 0.0][(*c & 7) as usize];
    let target = match *t {
        0..=199 => [18.0, 18.0, 19.0, 64.0, 0.0][(*t % 5) as usize],
        200 => 65535.0,
        201 => 65536.0,
        202 => -1.0,
        203 => 1.5,
        204 => f64::NAN,
        205 => f64::INFINITY,
        206 => -0.0,
        n => n as f64,
    };
    let g = |security, clear: Option<&'static [u16]>, dids: &'static [DidGrant<'static>], target: u16, expires_at: f64| Grant {
        target,
        dids,
        security,
        clear,
        expires_at,
    };
    let mode = match *m % 12 {
        0 => Mode::Safe,
        1 => Mode::Armed { grant: g(Security::None, None, &DIDS, 0x12, 1000.0), now },
        2 => Mode::Armed { grant: g(Security::Seed, None, &DIDS, 0x12, 1000.0), now },
        3 => Mode::Armed { grant: g(Security::SimKey, None, &DIDS, 0x12, 1000.0), now },
        4 => Mode::Armed { grant: g(Security::SimKey, None, &DIDS, 0x13, 1000.0), now },
        5 => Mode::Armed { grant: g(Security::None, Some(&CLEAR_MODULES), &[], 0x12, 1000.0), now },
        6 => Mode::Armed { grant: g(Security::None, Some(&[]), &[], 0x12, 1000.0), now },
        7 => Mode::Armed { grant: g(Security::SimKey, None, &[], 0, 1000.0), now },
        8 => Mode::Armed { grant: g(Security::Seed, None, &DIDS, 0x12, f64::NAN), now },
        9 => Mode::Armed { grant: g(Security::SimKey, Some(&CLEAR_MODULES), &DIDS, 0x12, 1000.0), now },
        10 => Mode::Armed { grant: g(Security::SimKey, None, &DIDS, 0x12, f64::INFINITY), now },
        _ => Mode::Armed { grant: g(Security::Seed, None, &DIDS, 0x12, 1000.0), now },
    };
    Some((target, mode, data))
}
