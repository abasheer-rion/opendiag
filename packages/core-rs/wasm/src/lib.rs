//! wasm-bindgen wrapper. It exposes the decision and the plain sentence, and nothing that sends.
//! This crate has no `unsafe` of its own. The wasm-bindgen macro writes the glue, so `deny` is used
//! here (a forbid cannot be lifted for macro output) and `forbid` stays on the core.
#![deny(unsafe_code)]

use opendiag_ceiling::{decide, Decision, DidGrant, Frame, Grant, Mode, Security};
use wasm_bindgen::prelude::*;

fn code(d: Decision) -> u32 {
    match d {
        Decision::Accept => 0,
        Decision::Refuse(r) => r.reason.code() as u32,
    }
}

fn plain_of(d: Decision) -> String {
    let mut s = String::new();
    if let Decision::Refuse(r) = d {
        let _ = r.write_plain(&mut s);
    }
    s
}

/// 0 means accepted; any other number is the stable reason code of the refusal.
#[wasm_bindgen]
pub fn decide_safe(target: f64, data: &[u8]) -> u32 {
    code(decide(Frame { target, data }, &Mode::Safe))
}

/// The plain sentence for a refusal in safe mode, or an empty text for an accepted frame.
#[wasm_bindgen]
pub fn plain_safe(target: f64, data: &[u8]) -> String {
    plain_of(decide(Frame { target, data }, &Mode::Safe))
}

/// A JavaScript number that is a whole number from 0 to `max`, or nothing. `4.9`, `-1`, `65536`, NaN and
/// infinities are all nothing. The wasm-bindgen integer types would wrap or truncate them, and a wrapped
/// number can make a grant cover a module or block that the TypeScript ceiling would refuse.
fn whole(x: f64, max: f64) -> Option<f64> {
    if x >= 0.0 && x <= max && x == (x as u64) as f64 {
        Some(x)
    } else {
        None
    }
}

fn exact_u16(x: f64, what: &str) -> Result<u16, JsError> {
    match whole(x, 65535.0) {
        Some(v) => Ok(v as u16),
        None => Err(JsError::new(what)),
    }
}

struct OwnedDid {
    did: u16,
    len: usize,
    mask: Vec<u8>,
    saved: Vec<u8>,
}

/// A grant the host built. The core never sends; this only answers questions about frames.
/// Every number the host passes is checked to be exact. A number that is not exact makes the call throw
/// and builds nothing: a grant that cannot be built cannot let a frame through.
#[wasm_bindgen]
pub struct ArmedGrant {
    target: u16,
    security: Security,
    expires_at: f64,
    clear: Option<Vec<u16>>,
    dids: Vec<OwnedDid>,
}

#[wasm_bindgen]
impl ArmedGrant {
    /// `security`: exactly 0 (none), 1 (seed) or 2 (simulator key). Any other number, 258 included, throws.
    #[wasm_bindgen(constructor)]
    pub fn new(target: f64, security: f64, expires_at: f64) -> Result<ArmedGrant, JsError> {
        let target = exact_u16(target, "grant target is not a whole number from 0 to 65535")?;
        let security = if security == 0.0 {
            Security::None
        } else if security == 1.0 {
            Security::Seed
        } else if security == 2.0 {
            Security::SimKey
        } else {
            return Err(JsError::new("security is not 0, 1 or 2"));
        };
        Ok(ArmedGrant { target, security, expires_at, clear: None, dids: Vec::new() })
    }

    /// One block, as the TypeScript map holds it: a second block with the same identifier replaces the first.
    pub fn add_block(&mut self, did: f64, len: f64, mask: &[u8], saved: &[u8]) -> Result<(), JsError> {
        let did = exact_u16(did, "block identifier is not a whole number from 0 to 65535")?;
        let len = match whole(len, 4_294_967_295.0) {
            Some(v) => v as usize,
            None => return Err(JsError::new("block length is not a whole number")),
        };
        let entry = OwnedDid { did, len, mask: mask.to_vec(), saved: saved.to_vec() };
        match self.dids.iter_mut().find(|d| d.did == did) {
            Some(slot) => *slot = entry,
            None => self.dids.push(entry),
        }
        Ok(())
    }

    pub fn set_clear_targets(&mut self, targets: &[f64]) -> Result<(), JsError> {
        let mut list = Vec::with_capacity(targets.len());
        for &t in targets {
            list.push(exact_u16(t, "clear target is not a whole number from 0 to 65535")?);
        }
        self.clear = Some(list);
        Ok(())
    }

    fn run(&self, target: f64, data: &[u8], now: f64) -> Decision {
        let view: Vec<DidGrant<'_>> = self.dids.iter().map(|d| DidGrant { did: d.did, len: d.len, mask: &d.mask, saved: &d.saved }).collect();
        let grant = Grant { target: self.target, dids: &view, security: self.security, clear: self.clear.as_deref(), expires_at: self.expires_at };
        decide(Frame { target, data }, &Mode::Armed { grant, now })
    }

    pub fn decide(&self, target: f64, data: &[u8], now: f64) -> u32 {
        code(self.run(target, data, now))
    }

    pub fn plain(&self, target: f64, data: &[u8], now: f64) -> String {
        plain_of(self.run(target, data, now))
    }
}
