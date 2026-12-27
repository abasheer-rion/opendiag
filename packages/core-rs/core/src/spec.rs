//! Grants that the core owns. Ported from `changeSpec`, `clearSpec` and `restoreSpec` in `packages/core/src/pro/ceiling.ts`.
//!
//! The host (TypeScript) holds only a handle. It passes the saved and intended blocks; the core works out which bits may change. A grant
//! cannot be built from "trusted" input: there is no constructor that takes a ready-made mask from outside except [`Spec::from_parts`],
//! which exists for the host that already holds a TypeScript grant (the shadow check) and checks every length. A spec becomes a grant only
//! with an expiry ([`Spec::arm`]), and [`ceiling_check`] is the only function here that answers "may this frame pass".
//!
//! The TypeScript stays the reference: where this and `ceiling.ts` differ, `ceiling.ts` wins until it is changed first.

use alloc::vec::Vec;

use crate::{decide, Decision, DidGrant, Frame, Grant, Mode, Security};

/// One listed block, owned.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OwnedDid {
    pub did: u16,
    /// The exact length of the block. A frame of any other length is refused, and so is a mask or saved copy of another length.
    pub len: usize,
    pub mask: Vec<u8>,
    pub saved: Vec<u8>,
}

/// Why a spec could not be built. Nothing is built in that case.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SpecError {
    /// The intended copy of a block has another length than the saved copy.
    LengthMismatch(u16),
    /// The same block identifier twice in one list.
    DuplicateBlock(u16),
    /// A clear permission that names no module.
    NoModule,
    /// A module address that is not a whole number from 0 to 65535.
    BadAddress,
    /// A listed module that may never be cleared.
    Blocked(u16),
}

/// A grant without a time limit: what a job may do, not for how long.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Spec {
    pub target: u16,
    pub security: Security,
    pub dids: Vec<OwnedDid>,
    pub clear: Option<Vec<u16>>,
}

/// A grant with its expiry, on the host's clock in ms. The one thing [`ceiling_check`] takes.
#[derive(Clone, Debug, PartialEq)]
pub struct OwnedGrant {
    pub spec: Spec,
    pub expires_at: f64,
}

/// A JavaScript number that is a whole number from 0 to 65535, or nothing.
fn address(x: f64) -> Option<u16> {
    if (0.0..=65535.0).contains(&x) && x == (x as u64) as f64 {
        Some(x as u16)
    } else {
        None
    }
}

impl Spec {
    /// `changeSpec`: each listed block may differ from its saved copy only in the bits the intended block changes. A block with no intended
    /// copy keeps its saved copy (mask all zero). Intended blocks that are not in `saved` are ignored, as in the TypeScript.
    pub fn change(target: u16, saved: &[(u16, &[u8])], intended: &[(u16, &[u8])], security: Security) -> Result<Spec, SpecError> {
        let mut dids: Vec<OwnedDid> = Vec::with_capacity(saved.len());
        for (i, (did, s)) in saved.iter().enumerate() {
            if saved[..i].iter().any(|(d, _)| d == did) {
                return Err(SpecError::DuplicateBlock(*did));
            }
            let mut want: Option<&[u8]> = None;
            for (d, v) in intended {
                if d == did {
                    if want.is_some() {
                        return Err(SpecError::DuplicateBlock(*did));
                    }
                    want = Some(v);
                }
            }
            let want = want.unwrap_or(s);
            if want.len() != s.len() {
                return Err(SpecError::LengthMismatch(*did));
            }
            let mask = s.iter().zip(want.iter()).map(|(a, b)| a ^ b).collect();
            dids.push(OwnedDid { did: *did, len: s.len(), mask, saved: s.to_vec() });
        }
        Ok(Spec { target, security, dids, clear: None })
    }

    /// `clearSpec`: permission to clear codes, with a list of its own. `blocked(address)` says a module may never be cleared; one listed
    /// module that is blocked fails the whole request. Repeated modules count once. The first listed module is the grant's target.
    pub fn clear(targets: &[f64], blocked: &mut dyn FnMut(u16) -> bool) -> Result<Spec, SpecError> {
        // A JavaScript Set: first occurrence order, NaN equal to NaN, 0 equal to -0.
        let mut list: Vec<f64> = Vec::with_capacity(targets.len());
        for &t in targets {
            if !list.iter().any(|&u| u == t || (u.is_nan() && t.is_nan())) {
                list.push(t);
            }
        }
        if list.is_empty() {
            return Err(SpecError::NoModule);
        }
        let mut out: Vec<u16> = Vec::with_capacity(list.len());
        for &t in &list {
            let a = address(t).ok_or(SpecError::BadAddress)?;
            if blocked(a) {
                return Err(SpecError::Blocked(a));
            }
            out.push(a);
        }
        Ok(Spec { target: out[0], security: Security::None, dids: Vec::new(), clear: Some(out) })
    }

    /// `restoreSpec`: the same blocks with no bit allowed to change so only the saved copy itself may be written. Clearing is dropped.
    /// The zero mask is as long as the saved copy (the TypeScript uses the listed length). The two differ only for a block whose lengths
    /// already disagree, and every write to such a block is refused either way; using the saved copy keeps a huge listed length from allocating.
    pub fn restore(&self) -> Spec {
        let dids = self.dids.iter().map(|d| OwnedDid { did: d.did, len: d.len, mask: alloc::vec![0; d.saved.len()], saved: d.saved.clone() }).collect();
        Spec { target: self.target, security: self.security, dids, clear: None }
    }

    /// A spec the host already holds in another form (the shadow check reads the TypeScript grant). No identifier may repeat; anything else
    /// is kept as given, a block whose length disagrees with its mask or saved copy included: the ceiling refuses every write to such a
    /// block ("length"), as the TypeScript does.
    pub fn from_parts(target: u16, security: Security, dids: Vec<OwnedDid>, clear: Option<Vec<u16>>) -> Result<Spec, SpecError> {
        for (i, d) in dids.iter().enumerate() {
            if dids[..i].iter().any(|e| e.did == d.did) {
                return Err(SpecError::DuplicateBlock(d.did));
            }
        }
        Ok(Spec { target, security, dids, clear })
    }

    /// Put a time limit on it. `expires_at` is on the clock the host passes to [`ceiling_check`]; NaN counts as already run out.
    pub fn arm(self, expires_at: f64) -> OwnedGrant {
        OwnedGrant { spec: self, expires_at }
    }
}

/// Is this one frame allowed out? `grant` is `None` for the read-only link. `now` is on the same clock as the grant's expiry.
/// This is the Rust form of `checkFrame`: same answer, same reason, same plain sentence.
pub fn ceiling_check(grant: Option<&OwnedGrant>, target: f64, data: &[u8], now: f64) -> Decision {
    let frame = Frame { target, data };
    match grant {
        None => decide(frame, &Mode::Safe),
        Some(g) => {
            let view: Vec<DidGrant<'_>> = g.spec.dids.iter().map(|d| DidGrant { did: d.did, len: d.len, mask: &d.mask, saved: &d.saved }).collect();
            let grant = Grant { target: g.spec.target, dids: &view, security: g.spec.security, clear: g.spec.clear.as_deref(), expires_at: g.expires_at };
            decide(frame, &Mode::Armed { grant, now })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn none_blocked(_: u16) -> bool {
        false
    }

    #[test]
    fn change_builds_the_mask_from_the_two_copies() {
        let s = Spec::change(0x12, &[(0xF190, &[0x0F, 0xFF][..]), (0x1000, &[1][..])], &[(0xF190, &[0x0E, 0xFF][..])], Security::Seed).unwrap();
        assert_eq!(s.dids[0].mask, [0x01, 0x00]);
        assert_eq!(s.dids[1].mask, [0x00], "no intended copy: the saved copy must stay");
        assert_eq!(s.dids[0].saved, [0x0F, 0xFF]);
        assert!(s.clear.is_none());
    }

    #[test]
    fn change_refuses_a_length_that_differs_and_builds_nothing() {
        assert_eq!(Spec::change(1, &[(5, &[1, 2][..])], &[(5, &[1][..])], Security::None), Err(SpecError::LengthMismatch(5)));
    }

    #[test]
    fn change_refuses_a_repeated_block() {
        assert_eq!(Spec::change(1, &[(5, &[1][..]), (5, &[2][..])], &[], Security::None), Err(SpecError::DuplicateBlock(5)));
        assert_eq!(Spec::change(1, &[(5, &[1][..])], &[(5, &[1][..]), (5, &[2][..])], Security::None), Err(SpecError::DuplicateBlock(5)));
    }

    #[test]
    fn clear_counts_a_module_once_and_takes_the_first_as_target() {
        let s = Spec::clear(&[64.0, 18.0, 64.0, -0.0], &mut none_blocked).unwrap();
        assert_eq!(s.clear.as_deref(), Some(&[0x40u16, 0x12, 0][..]));
        assert_eq!(s.target, 0x40);
        assert_eq!(s.security, Security::None);
    }

    #[test]
    fn clear_refuses_nothing_bad_addresses_and_blocked_modules() {
        assert_eq!(Spec::clear(&[], &mut none_blocked), Err(SpecError::NoModule));
        for bad in [1.5, -1.0, 65536.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert_eq!(Spec::clear(&[0x10 as f64, bad], &mut none_blocked), Err(SpecError::BadAddress), "{bad}");
        }
        assert_eq!(Spec::clear(&[0x10 as f64, 0x20 as f64], &mut |a| a == 0x20), Err(SpecError::Blocked(0x20)));
    }

    #[test]
    fn restore_zeroes_every_mask_and_drops_clearing() {
        let s = Spec::change(1, &[(5, &[0xAA][..])], &[(5, &[0x00][..])], Security::SimKey).unwrap();
        let r = s.restore();
        assert_eq!(r.dids[0].mask, [0]);
        assert_eq!(r.dids[0].saved, [0xAA]);
        assert_eq!(r.security, Security::SimKey);
        let c = Spec::clear(&[1.0], &mut none_blocked).unwrap();
        assert!(c.restore().clear.is_none());
    }

    #[test]
    fn from_parts_refuses_a_repeated_block() {
        let d = |did, mask: &[u8], saved: &[u8]| OwnedDid { did, len: saved.len(), mask: mask.to_vec(), saved: saved.to_vec() };
        assert_eq!(Spec::from_parts(1, Security::None, alloc::vec![d(5, &[0], &[1]), d(5, &[0], &[1])], None), Err(SpecError::DuplicateBlock(5)));
        assert!(Spec::from_parts(1, Security::None, alloc::vec![d(5, &[0], &[1])], None).is_ok());
    }

    #[test]
    fn a_built_grant_passes_the_saved_copy_and_refuses_a_flipped_bit_it_did_not_allow() {
        let spec = Spec::change(0x12, &[(0xF190, &[0x0F][..])], &[(0xF190, &[0x0E][..])], Security::None).unwrap();
        let g = spec.arm(1000.0);
        // 2E F1 90 <value>
        assert!(ceiling_check(Some(&g), 0x12 as f64, &[0x2E, 0xF1, 0x90, 0x0E], 5.0).is_accept(), "the intended copy");
        assert!(ceiling_check(Some(&g), 0x12 as f64, &[0x2E, 0xF1, 0x90, 0x0F], 5.0).is_accept(), "the saved copy");
        assert!(!ceiling_check(Some(&g), 0x12 as f64, &[0x2E, 0xF1, 0x90, 0x0C], 5.0).is_accept(), "another bit");
        assert!(!ceiling_check(Some(&g), 0x12 as f64, &[0x2E, 0xF1, 0x90, 0x0E], 1000.0).is_accept(), "at expiry");
        assert!(!ceiling_check(None, 0x12 as f64, &[0x2E, 0xF1, 0x90, 0x0E], 0.0).is_accept(), "read-only link");
    }
}
