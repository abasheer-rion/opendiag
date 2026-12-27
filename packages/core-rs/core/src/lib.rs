//! The hard ceiling, ported from `packages/core/src/pro/ceiling.ts` (`checkFrame`).
//!
//! One narrow question: may this frame reach the car? The only public decision function is [`decide`].
//! There is no function here that sends anything, no clock (time is an argument), no allocation in the decision and no
//! setting that loosens a check. Every refusal carries a stable [`Reason`] and the same plain sentence
//! the TypeScript gives ([`Refusal::write_plain`]).
//!
//! The TypeScript stays the reference. Where this file and `ceiling.ts` differ, `ceiling.ts` wins until
//! the TypeScript is changed first. No car has run either of them.
#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

mod class;
mod spec;
mod text;

pub use class::{frame_class, is_never_on_wire, FrameClass};
pub use spec::{ceiling_check, OwnedDid, OwnedGrant, Spec, SpecError};
pub use text::Refusal;
use text::Text;

/// Why a frame was refused. The names are the TypeScript `CeilingReason` strings, and `as_str` gives them back.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum Reason {
    Empty = 1,
    BadTarget,
    ServiceNotListed,
    Flash,
    Routine,
    Reset,
    CommsControl,
    Memory,
    IoControl,
    Clear,
    ClearGroup,
    EmissionsHidden,
    /// Never produced by [`decide`]: the TypeScript link, not the ceiling, refuses a second clear.
    ClearTwice,
    SessionType,
    ProgrammingSession,
    SecurityKey,
    SecuritySub,
    SecurityNotGranted,
    NoGrant,
    WrongModule,
    Expired,
    IdentifierNotListed,
    Length,
    OutsideRange,
    Malformed,
}

impl Reason {
    /// The stable code, one byte. Never reused, never renumbered.
    pub const fn code(self) -> u8 {
        self as u8
    }

    /// The same text the TypeScript `CeilingReason` uses.
    pub const fn as_str(self) -> &'static str {
        match self {
            Reason::Empty => "empty",
            Reason::BadTarget => "bad-target",
            Reason::ServiceNotListed => "service-not-listed",
            Reason::Flash => "flash",
            Reason::Routine => "routine",
            Reason::Reset => "reset",
            Reason::CommsControl => "comms-control",
            Reason::Memory => "memory",
            Reason::IoControl => "io-control",
            Reason::Clear => "clear",
            Reason::ClearGroup => "clear-group",
            Reason::EmissionsHidden => "emissions-hidden",
            Reason::ClearTwice => "clear-twice",
            Reason::SessionType => "session-type",
            Reason::ProgrammingSession => "programming-session",
            Reason::SecurityKey => "security-key",
            Reason::SecuritySub => "security-sub",
            Reason::SecurityNotGranted => "security-not-granted",
            Reason::NoGrant => "no-grant",
            Reason::WrongModule => "wrong-module",
            Reason::Expired => "expired",
            Reason::IdentifierNotListed => "identifier-not-listed",
            Reason::Length => "length",
            Reason::OutsideRange => "outside-range",
            Reason::Malformed => "malformed",
        }
    }

    /// Back from the one-byte code; `None` for a byte that is not a reason.
    pub const fn from_code(c: u8) -> Option<Reason> {
        Some(match c {
            1 => Reason::Empty,
            2 => Reason::BadTarget,
            3 => Reason::ServiceNotListed,
            4 => Reason::Flash,
            5 => Reason::Routine,
            6 => Reason::Reset,
            7 => Reason::CommsControl,
            8 => Reason::Memory,
            9 => Reason::IoControl,
            10 => Reason::Clear,
            11 => Reason::ClearGroup,
            12 => Reason::EmissionsHidden,
            13 => Reason::ClearTwice,
            14 => Reason::SessionType,
            15 => Reason::ProgrammingSession,
            16 => Reason::SecurityKey,
            17 => Reason::SecuritySub,
            18 => Reason::SecurityNotGranted,
            19 => Reason::NoGrant,
            20 => Reason::WrongModule,
            21 => Reason::Expired,
            22 => Reason::IdentifierNotListed,
            23 => Reason::Length,
            24 => Reason::OutsideRange,
            25 => Reason::Malformed,
            _ => return None,
        })
    }
}

/// How a grant lets security access through.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Security {
    /// No 0x27 frame at all.
    None,
    /// The seed request (0x27 0x01) only.
    Seed,
    /// Seed and key. Only a simulator link may be armed with this; arming is the host's job.
    SimKey,
}

/// One block a grant lets through.
#[derive(Clone, Copy, Debug)]
pub struct DidGrant<'a> {
    pub did: u16,
    /// The exact length of the block. A frame of any other length is refused.
    pub len: usize,
    /// Per byte, the bits that may differ from `saved`.
    pub mask: &'a [u8],
    /// The verified saved copy of the block.
    pub saved: &'a [u8],
}

/// Permission to write or to clear: one module, named blocks, a time limit.
#[derive(Clone, Copy, Debug)]
pub struct Grant<'a> {
    pub target: u16,
    pub dids: &'a [DidGrant<'a>],
    pub security: Security,
    /// Permission to clear codes, with its own list of modules.
    pub clear: Option<&'a [u16]>,
    /// On the same clock as `now`. A `now` that is not a number counts as run out.
    pub expires_at: f64,
}

/// What the link knows when it asks. `Safe` is the read-only link: nothing that changes the car can pass.
#[derive(Clone, Copy, Debug)]
pub enum Mode<'a> {
    Safe,
    Armed { grant: Grant<'a>, now: f64 },
}

/// One frame the link proposes to send. `target` is a JavaScript number on purpose: anything that is
/// not a whole number from 0 to 65535 is refused here, exactly as the TypeScript does.
#[derive(Clone, Copy, Debug)]
pub struct Frame<'a> {
    pub target: f64,
    pub data: &'a [u8],
}

/// The answer. A refusal never allocates; its sentence is written on request.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Decision {
    Accept,
    Refuse(Refusal),
}

impl Decision {
    pub const fn is_accept(&self) -> bool {
        matches!(self, Decision::Accept)
    }

    pub const fn reason(&self) -> Option<Reason> {
        match self {
            Decision::Accept => None,
            Decision::Refuse(r) => Some(r.reason),
        }
    }
}

const fn refuse(reason: Reason, text: Text) -> Decision {
    Decision::Refuse(Refusal { reason, text })
}

/// Services that only look. Allowed with or without a grant.
const fn is_looking(sid: u8) -> bool {
    matches!(sid, 0x01 | 0x02 | 0x03 | 0x07 | 0x09 | 0x0a | 0x19 | 0x22)
}

/// Is this one frame allowed out? Pure: the same inputs always give the same answer, and it never panics.
pub fn decide(frame: Frame<'_>, mode: &Mode<'_>) -> Decision {
    let t = frame.target;
    // A whole number from 0 to 65535. NaN, infinities, fractions and everything else fail the first test.
    if !((0.0..=65535.0).contains(&t) && (t as u16) as f64 == t) {
        return refuse(Reason::BadTarget, Text::BadTarget);
    }
    let target = t as u16;
    let data = frame.data;
    let Some(&sid) = data.first() else {
        return refuse(Reason::Empty, Text::Empty);
    };
    if is_looking(sid) {
        return Decision::Accept;
    }
    let (grant, now) = match mode {
        Mode::Safe => (None, 0.0),
        Mode::Armed { grant, now } => (Some(grant), *now),
    };

    match sid {
        0x34..=0x38 => refuse(Reason::Flash, Text::Flash),
        0x3d => refuse(Reason::Memory, Text::WriteMemory),
        0x23 => refuse(Reason::Memory, Text::ReadMemory),
        0x31 => refuse(Reason::Routine, Text::Routine),
        0x11 => refuse(Reason::Reset, Text::Reset),
        0x28 => refuse(Reason::CommsControl, Text::BusOff),
        0x83 => refuse(Reason::CommsControl, Text::Timing),
        0x85 => refuse(Reason::CommsControl, Text::FaultRecordingOff),
        0x87 => refuse(Reason::CommsControl, Text::LinkSpeed),
        0x2f => refuse(Reason::IoControl, Text::IoControl),
        0x2a => refuse(Reason::ServiceNotListed, Text::Periodic),
        0x3e => {
            if data.len() == 2 && (data[1] == 0x00 || data[1] == 0x80) {
                Decision::Accept
            } else {
                refuse(Reason::Malformed, Text::KeepAlive)
            }
        }
        0x10 => {
            if data.len() != 2 {
                return refuse(Reason::Malformed, Text::SessionLen);
            }
            match data[1] {
                0x01 => Decision::Accept,
                0x02 => refuse(Reason::ProgrammingSession, Text::ProgrammingSession),
                0x03 => need_grant(target, grant, now, Text::NoGrantSession),
                sub => refuse(Reason::SessionType, Text::SessionType(sub)),
            }
        }
        0x27 => {
            let Some(&sub) = data.get(1) else {
                return refuse(Reason::Malformed, Text::SecurityNoSub);
            };
            if sub != 0x01 && sub != 0x02 {
                return refuse(Reason::SecuritySub, Text::SecuritySub(sub));
            }
            let v = need_grant(target, grant, now, Text::NoGrantSecurity);
            if !v.is_accept() {
                return v;
            }
            let security = grant.map(|g| g.security);
            if sub == 0x01 {
                return match security {
                    Some(Security::Seed) | Some(Security::SimKey) if data.len() == 2 => Decision::Accept,
                    _ => refuse(Reason::SecurityNotGranted, Text::SeedNotGranted),
                };
            }
            if security != Some(Security::SimKey) {
                return refuse(Reason::SecurityKey, Text::KeyNeverSent);
            }
            Decision::Accept
        }
        0x2e => check_write(target, data, grant, now),
        0x14 => check_clear(target, data, grant, now),
        _ => refuse(Reason::ServiceNotListed, Text::NotListed(sid)),
    }
}

/// Is the clock before the end of the grant? Written as a plain `<`, so a clock that is not a number is NOT in time.
fn in_time(now: f64, expires_at: f64) -> bool {
    now < expires_at
}

fn need_grant(target: u16, grant: Option<&Grant<'_>>, now: f64, none: Text) -> Decision {
    let Some(g) = grant else {
        return refuse(Reason::NoGrant, none);
    };
    // A permission to clear codes is for clearing only: it opens no session and writes nothing.
    if g.clear.is_some() {
        return refuse(Reason::NoGrant, Text::ClearOnly);
    }
    if target != g.target {
        return refuse(Reason::WrongModule, Text::WrongModuleWrite { granted: g.target, asked: target });
    }
    // Written so that a clock that is not a number counts as run out, never as no limit.
    if !in_time(now, g.expires_at) {
        return refuse(Reason::Expired, Text::ExpiredWrite);
    }
    Decision::Accept
}

fn check_clear(target: u16, data: &[u8], grant: Option<&Grant<'_>>, now: f64) -> Decision {
    let Some(g) = grant else {
        return refuse(Reason::Clear, Text::NoClearGrant);
    };
    let Some(targets) = g.clear else {
        return refuse(Reason::Clear, Text::NoClearGrant);
    };
    if !in_time(now, g.expires_at) {
        return refuse(Reason::Expired, Text::ExpiredClear);
    }
    if !targets.contains(&target) {
        return refuse(Reason::WrongModule, Text::WrongModuleClear(target));
    }
    if data.len() != 4 {
        return refuse(Reason::Malformed, Text::ClearShape);
    }
    let group = ((data[1] as u32) << 16) | ((data[2] as u32) << 8) | (data[3] as u32);
    if group == CLEAR_EMISSIONS_GROUP {
        return refuse(Reason::EmissionsHidden, Text::EmissionsHidden);
    }
    if group != CLEAR_ALL_CODES {
        return refuse(Reason::ClearGroup, Text::ClearGroup);
    }
    Decision::Accept
}

/// The only group a clear may name: every stored code of one module.
pub const CLEAR_ALL_CODES: u32 = 0x00ff_ffff;
/// The group the standard sets aside for emissions-related codes. Never sent by this app.
pub const CLEAR_EMISSIONS_GROUP: u32 = 0x00ff_ff33;

fn check_write(target: u16, data: &[u8], grant: Option<&Grant<'_>>, now: f64) -> Decision {
    let g = need_grant(target, grant, now, Text::NoGrantWrite);
    let Some(grant) = grant else {
        return g;
    };
    if !g.is_accept() {
        return g;
    }
    if data.len() < 4 {
        return refuse(Reason::Malformed, Text::WriteShape);
    }
    let did = ((data[1] as u16) << 8) | (data[2] as u16);
    let Some(entry) = grant.dids.iter().find(|e| e.did == did) else {
        return refuse(Reason::IdentifierNotListed, Text::DidNotListed(did));
    };
    let value = &data[3..];
    if value.len() != entry.len || entry.saved.len() != entry.len || entry.mask.len() != entry.len {
        return refuse(Reason::Length, Text::BadLength { did, want: entry.len, got: value.len() });
    }
    for (i, ((v, s), m)) in value.iter().zip(entry.saved).zip(entry.mask).enumerate() {
        if (v ^ s) & !m != 0 {
            return refuse(Reason::OutsideRange, Text::OutsideRange { index: i, did });
        }
    }
    Decision::Accept
}
