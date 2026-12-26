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

struct OwnedDid {
    did: u16,
    len: usize,
    mask: Vec<u8>,
    saved: Vec<u8>,
}

/// A grant the host built. The core never sends; this only answers questions about frames.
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
    /// `security`: 0 none, 1 seed, 2 simulator key. Anything else counts as none.
    #[wasm_bindgen(constructor)]
    pub fn new(target: u16, security: u8, expires_at: f64) -> ArmedGrant {
        let security = match security {
            1 => Security::Seed,
            2 => Security::SimKey,
            _ => Security::None,
        };
        ArmedGrant { target, security, expires_at, clear: None, dids: Vec::new() }
    }

    pub fn add_block(&mut self, did: u16, len: usize, mask: &[u8], saved: &[u8]) {
        self.dids.push(OwnedDid { did, len, mask: mask.to_vec(), saved: saved.to_vec() });
    }

    pub fn set_clear_targets(&mut self, targets: &[u16]) {
        self.clear = Some(targets.to_vec());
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
