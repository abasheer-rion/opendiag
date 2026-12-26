//! A second statement of the ceiling rules, written as a table (one row per service id) instead of as a `match`.
//! Test code only. It answers the same question as `opendiag_ceiling::decide` (accept, or refuse with which reason) and is used to
//! cross-check it from the fuzz target and from the tests. It is written from the rules in `packages/core/src/pro/ceiling.ts` and
//! `docs/design/rust-core.md`, not copied from `core/src/lib.rs`, so a slip in one is unlikely to be the same slip in the other.
//! It does not build the plain sentence: reason only.
#![forbid(unsafe_code)]
// Written the plain, long way on purpose, so a slip in `decide` is not the same slip here. In particular `!(now < expires)` is the form
// that treats a clock that is not a number as run out; clippy's rewrites of it would change that for NaN.
#![allow(clippy::manual_range_contains, clippy::manual_contains, clippy::neg_cmp_op_on_partial_ord)]

use opendiag_ceiling::{Frame, Grant, Mode, Reason, Security};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    /// Allowed with or without a grant.
    Looking,
    /// Always refused, with this reason.
    Never(Reason),
    KeepAlive,
    Session,
    Security,
    Write,
    Clear,
    /// Everything else.
    Unlisted,
}

const fn build_table() -> [Kind; 256] {
    let mut t = [Kind::Unlisted; 256];
    let looking = [0x01usize, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x19, 0x22];
    let mut i = 0;
    while i < looking.len() {
        t[looking[i]] = Kind::Looking;
        i += 1;
    }
    let mut s = 0x34;
    while s <= 0x38 {
        t[s] = Kind::Never(Reason::Flash);
        s += 1;
    }
    t[0x3d] = Kind::Never(Reason::Memory);
    t[0x23] = Kind::Never(Reason::Memory);
    t[0x31] = Kind::Never(Reason::Routine);
    t[0x11] = Kind::Never(Reason::Reset);
    t[0x28] = Kind::Never(Reason::CommsControl);
    t[0x83] = Kind::Never(Reason::CommsControl);
    t[0x85] = Kind::Never(Reason::CommsControl);
    t[0x87] = Kind::Never(Reason::CommsControl);
    t[0x2f] = Kind::Never(Reason::IoControl);
    t[0x2a] = Kind::Never(Reason::ServiceNotListed);
    t[0x3e] = Kind::KeepAlive;
    t[0x10] = Kind::Session;
    t[0x27] = Kind::Security;
    t[0x2e] = Kind::Write;
    t[0x14] = Kind::Clear;
    t
}

static TABLE: [Kind; 256] = build_table();

fn ok() -> Result<(), Reason> {
    Ok(())
}

/// Grant, target, clock: the checks every write-like service shares, in the order the TypeScript runs them.
fn grant_ok(target: u16, g: Option<(&Grant<'_>, f64)>) -> Result<(), Reason> {
    let Some((g, now)) = g else { return Err(Reason::NoGrant) };
    if g.clear.is_some() {
        return Err(Reason::NoGrant);
    }
    if target != g.target {
        return Err(Reason::WrongModule);
    }
    if now < g.expires_at {
        ok()
    } else {
        Err(Reason::Expired)
    }
}

/// `Ok(())` means accepted. `Err(reason)` is the refusal.
pub fn oracle(frame: Frame<'_>, mode: &Mode<'_>) -> Result<(), Reason> {
    let t = frame.target;
    let whole = t.is_finite() && t >= 0.0 && t <= 65535.0 && t.fract() == 0.0;
    if !whole {
        return Err(Reason::BadTarget);
    }
    let target = t as u16;
    let d = frame.data;
    if d.is_empty() {
        return Err(Reason::Empty);
    }
    let g = match mode {
        Mode::Safe => None,
        Mode::Armed { grant, now } => Some((grant, *now)),
    };
    match TABLE[d[0] as usize] {
        Kind::Looking => ok(),
        Kind::Never(r) => Err(r),
        Kind::Unlisted => Err(Reason::ServiceNotListed),
        Kind::KeepAlive => {
            if d.len() == 2 && (d[1] == 0x00 || d[1] == 0x80) {
                ok()
            } else {
                Err(Reason::Malformed)
            }
        }
        Kind::Session => {
            if d.len() != 2 {
                return Err(Reason::Malformed);
            }
            match d[1] {
                0x01 => ok(),
                0x02 => Err(Reason::ProgrammingSession),
                0x03 => grant_ok(target, g),
                _ => Err(Reason::SessionType),
            }
        }
        Kind::Security => {
            if d.len() < 2 {
                return Err(Reason::Malformed);
            }
            let sub = d[1];
            if !(sub == 1 || sub == 2) {
                return Err(Reason::SecuritySub);
            }
            grant_ok(target, g)?;
            let sec = g.map(|(g, _)| g.security);
            if sub == 1 {
                let may = matches!(sec, Some(Security::Seed) | Some(Security::SimKey));
                if may && d.len() == 2 {
                    ok()
                } else {
                    Err(Reason::SecurityNotGranted)
                }
            } else if sec == Some(Security::SimKey) {
                ok()
            } else {
                Err(Reason::SecurityKey)
            }
        }
        Kind::Write => {
            grant_ok(target, g)?;
            let (grant, _) = g.expect("grant_ok passed, so there is a grant");
            if d.len() < 4 {
                return Err(Reason::Malformed);
            }
            let did = u16::from_be_bytes([d[1], d[2]]);
            let Some(entry) = grant.dids.iter().find(|e| e.did == did) else {
                return Err(Reason::IdentifierNotListed);
            };
            let value = &d[3..];
            if value.len() != entry.len || entry.saved.len() != entry.len || entry.mask.len() != entry.len {
                return Err(Reason::Length);
            }
            let mut i = 0;
            while i < value.len() {
                // bits that differ from the saved copy, and that the mask does not allow
                if (value[i] ^ entry.saved[i]) & !entry.mask[i] != 0 {
                    return Err(Reason::OutsideRange);
                }
                i += 1;
            }
            ok()
        }
        Kind::Clear => {
            let Some((grant, now)) = g else { return Err(Reason::Clear) };
            let Some(mods) = grant.clear else { return Err(Reason::Clear) };
            if !(now < grant.expires_at) {
                return Err(Reason::Expired);
            }
            if !mods.iter().any(|m| *m == target) {
                return Err(Reason::WrongModule);
            }
            if d.len() != 4 {
                return Err(Reason::Malformed);
            }
            match [d[1], d[2], d[3]] {
                [0xff, 0xff, 0x33] => Err(Reason::EmissionsHidden),
                [0xff, 0xff, 0xff] => ok(),
                _ => Err(Reason::ClearGroup),
            }
        }
    }
}
