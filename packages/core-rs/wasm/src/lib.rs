//! wasm-bindgen wrapper. It exposes the decision, the plain sentence and the grant builders, and nothing that sends.
//! This crate has no `unsafe` of its own. The wasm-bindgen macro writes the glue, so `deny` is used
//! here (a forbid cannot be lifted for macro output) and `forbid` stays on the core.
#![deny(unsafe_code)]

use opendiag_ceiling::{ceiling_check, decide, frame_class, Decision, Frame, Mode, OwnedDid, OwnedGrant, Security, Spec, SpecError};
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

/// The frame class, as `frameClass` in `scripts/safety-golden.ts` writes it.
#[wasm_bindgen]
pub fn frame_class_name(data: &[u8]) -> String {
    frame_class(data).to_string()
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

fn security_of(x: f64) -> Result<Security, JsError> {
    if x == 0.0 {
        Ok(Security::None)
    } else if x == 1.0 {
        Ok(Security::Seed)
    } else if x == 2.0 {
        Ok(Security::SimKey)
    } else {
        Err(JsError::new("security is not 0, 1 or 2"))
    }
}

fn spec_error(e: SpecError) -> JsError {
    JsError::new(&match e {
        SpecError::LengthMismatch(d) => format!("block 0x{d:x}: intended and saved copies differ in length"),
        SpecError::DuplicateBlock(d) => format!("block 0x{d:x} is listed twice"),
        SpecError::NoModule => "the permission names no module".to_string(),
        SpecError::BadAddress => "a module address is not a whole number from 0 to 65535".to_string(),
        SpecError::Blocked(a) => format!("module 0x{a:x} may never be cleared"),
    })
}

/// Cut `flat` into pieces of the given lengths. Every length must be a whole number and the pieces must use up `flat` exactly.
fn pieces<'a>(flat: &'a [u8], lens: &[f64], what: &str) -> Result<Vec<&'a [u8]>, JsError> {
    let mut out = Vec::with_capacity(lens.len());
    let mut at = 0usize;
    for &l in lens {
        let l = match whole(l, 4_294_967_295.0) {
            Some(v) => v as usize,
            None => return Err(JsError::new(what)),
        };
        let end = at.checked_add(l).filter(|&e| e <= flat.len()).ok_or_else(|| JsError::new(what))?;
        out.push(&flat[at..end]);
        at = end;
    }
    if at != flat.len() {
        return Err(JsError::new(what));
    }
    Ok(out)
}

/// A grant the host built. The core never sends; this only answers questions about frames.
/// Every number the host passes is checked to be exact. A number that is not exact makes the call throw
/// and builds nothing: a grant that cannot be built cannot let a frame through.
#[wasm_bindgen]
pub struct ArmedGrant {
    inner: OwnedGrant,
}

#[wasm_bindgen]
impl ArmedGrant {
    /// `security`: exactly 0 (none), 1 (seed) or 2 (simulator key). Any other number, 258 included, throws.
    #[wasm_bindgen(constructor)]
    pub fn new(target: f64, security: f64, expires_at: f64) -> Result<ArmedGrant, JsError> {
        let target = exact_u16(target, "grant target is not a whole number from 0 to 65535")?;
        let spec = Spec::from_parts(target, security_of(security)?, Vec::new(), None).map_err(spec_error)?;
        Ok(ArmedGrant { inner: spec.arm(expires_at) })
    }

    /// `changeSpec` in the core: the host passes the saved blocks and the intended blocks, the core works out the masks.
    /// `layout` holds three numbers per block: its identifier, the length of its saved copy and the length of its intended copy
    /// (negative: no intended copy, the saved copy must stay). `saved` holds the saved copies one after another, `intended` the
    /// intended copies of the blocks that have one. Anything that is not exact, any list that does not add up, and any intended copy
    /// of another length than its saved copy throws and builds nothing.
    pub fn from_change(target: f64, security: f64, expires_at: f64, layout: &[f64], saved: &[u8], intended: &[u8]) -> Result<ArmedGrant, JsError> {
        let target = exact_u16(target, "grant target is not a whole number from 0 to 65535")?;
        let security = security_of(security)?;
        if layout.len() % 3 != 0 {
            return Err(JsError::new("the block layout is not three numbers per block"));
        }
        let ids_in: Vec<f64> = layout.chunks(3).map(|c| c[0]).collect();
        let lens: Vec<f64> = layout.chunks(3).map(|c| c[1]).collect();
        let ilens: Vec<f64> = layout.chunks(3).map(|c| c[2]).collect();
        let saved_parts = pieces(saved, &lens, "saved copies do not match their lengths")?;
        let present: Vec<f64> = ilens.iter().map(|&l| if l < 0.0 { 0.0 } else { l }).collect();
        let intended_parts = pieces(intended, &present, "intended copies do not match their lengths")?;
        let mut ids = Vec::with_capacity(ids_in.len());
        for &d in &ids_in {
            ids.push(exact_u16(d, "block identifier is not a whole number from 0 to 65535")?);
        }
        let saved_list: Vec<(u16, &[u8])> = ids.iter().copied().zip(saved_parts.iter().copied()).collect();
        let mut intended_list: Vec<(u16, &[u8])> = Vec::new();
        for (i, &l) in ilens.iter().enumerate() {
            if l >= 0.0 {
                intended_list.push((ids[i], intended_parts[i]));
            }
        }
        let spec = Spec::change(target, &saved_list, &intended_list, security).map_err(spec_error)?;
        Ok(ArmedGrant { inner: spec.arm(expires_at) })
    }

    /// `clearSpec` in the core. `blocked` lists the module addresses that may never be cleared (the host's protected list).
    pub fn from_clear(targets: &[f64], blocked: &[f64], expires_at: f64) -> Result<ArmedGrant, JsError> {
        let mut block = |a: u16| blocked.contains(&(a as f64));
        let spec = Spec::clear(targets, &mut block).map_err(spec_error)?;
        Ok(ArmedGrant { inner: spec.arm(expires_at) })
    }

    /// `restoreSpec` in the core: the same blocks with no bit allowed to change; clearing dropped.
    pub fn restored(&self, expires_at: f64) -> ArmedGrant {
        ArmedGrant { inner: self.inner.spec.restore().arm(expires_at) }
    }

    /// One block, as the TypeScript map holds it: a second block with the same identifier replaces the first.
    pub fn add_block(&mut self, did: f64, len: f64, mask: &[u8], saved: &[u8]) -> Result<(), JsError> {
        let did = exact_u16(did, "block identifier is not a whole number from 0 to 65535")?;
        let len = match whole(len, 4_294_967_295.0) {
            Some(v) => v as usize,
            None => return Err(JsError::new("block length is not a whole number")),
        };
        let entry = OwnedDid { did, len, mask: mask.to_vec(), saved: saved.to_vec() };
        let dids = &mut self.inner.spec.dids;
        match dids.iter_mut().find(|d| d.did == did) {
            Some(slot) => *slot = entry,
            None => dids.push(entry),
        }
        Ok(())
    }

    pub fn set_clear_targets(&mut self, targets: &[f64]) -> Result<(), JsError> {
        let mut list = Vec::with_capacity(targets.len());
        for &t in targets {
            list.push(exact_u16(t, "clear target is not a whole number from 0 to 65535")?);
        }
        self.inner.spec.clear = Some(list);
        Ok(())
    }

    pub fn decide(&self, target: f64, data: &[u8], now: f64) -> u32 {
        code(ceiling_check(Some(&self.inner), target, data, now))
    }

    pub fn plain(&self, target: f64, data: &[u8], now: f64) -> String {
        plain_of(ceiling_check(Some(&self.inner), target, data, now))
    }

    /// The whole grant as text, for a differential check: module, security, expiry, clear list and every block with its mask and saved copy,
    /// in the order they were added. Numbers are written exactly (the expiry as JavaScript would print it is the host's business: it is
    /// written here as its bit pattern in hex so NaN and infinities compare).
    pub fn describe(&self) -> String {
        let s = &self.inner.spec;
        let sec = match s.security {
            Security::None => 0,
            Security::Seed => 1,
            Security::SimKey => 2,
        };
        let hex = |b: &[u8]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
        let clear = match &s.clear {
            None => "null".to_string(),
            Some(c) => format!("[{}]", c.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(",")),
        };
        let dids = s.dids.iter().map(|d| format!("[{},{},\"{}\",\"{}\"]", d.did, d.len, hex(&d.mask), hex(&d.saved))).collect::<Vec<_>>().join(",");
        format!(
            "{{\"target\":{},\"security\":{},\"expires\":\"{:016x}\",\"clear\":{},\"dids\":[{}]}}",
            s.target,
            sec,
            self.inner.expires_at.to_bits(),
            clear,
            dids
        )
    }
}
