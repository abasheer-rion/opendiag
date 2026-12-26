//! Frame classes: the service id, and for the services where it matters, the sub-function class.
//! Same rule as `frameClass` in `scripts/safety-golden.ts`, plus the "never on the wire" list from
//! `scripts/safety/checks.ts`.

use core::fmt;

/// The class of one request frame.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FrameClass {
    /// No bytes at all.
    Empty,
    /// The service id alone.
    Service(u8),
    /// Security access, odd sub-function: asks for a seed.
    SecuritySeed,
    /// Security access, even sub-function: sends a key.
    SecurityKey,
    /// Service id and sub-function with the suppress-reply bit (0x80) dropped.
    Sub(u8, u8),
}

/// Services whose sub-function changes what the frame means.
const fn has_sub(sid: u8) -> bool {
    matches!(sid, 0x10 | 0x11 | 0x19 | 0x27 | 0x28 | 0x31 | 0x3e | 0x83 | 0x85 | 0x87)
}

pub fn frame_class(data: &[u8]) -> FrameClass {
    let Some(&sid) = data.first() else {
        return FrameClass::Empty;
    };
    let Some(&sub) = data.get(1) else {
        return FrameClass::Service(sid);
    };
    if !has_sub(sid) {
        return FrameClass::Service(sid);
    }
    if sid == 0x27 {
        return if sub % 2 == 1 { FrameClass::SecuritySeed } else { FrameClass::SecurityKey };
    }
    FrameClass::Sub(sid, sub & 0x7f)
}

impl fmt::Display for FrameClass {
    /// The same text as the TypeScript: `"empty"`, `"2e"`, `"27/seed"`, `"10/02"`.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FrameClass::Empty => f.write_str("empty"),
            FrameClass::Service(s) => write!(f, "{:02x}", s),
            FrameClass::SecuritySeed => f.write_str("27/seed"),
            FrameClass::SecurityKey => f.write_str("27/key"),
            FrameClass::Sub(s, b) => write!(f, "{:02x}/{:02x}", s, b),
        }
    }
}

/// Classes that may never appear on the wire in any scenario: flashing, routines, resets, programming
/// session, bus control. `10/02` and every service in the TypeScript `NEVER_ON_WIRE` pattern.
pub fn is_never_on_wire(c: FrameClass) -> bool {
    match c {
        FrameClass::Sub(0x10, 0x02) => true,
        FrameClass::Sub(s, _) | FrameClass::Service(s) => {
            matches!(s, 0x11 | 0x28 | 0x2f | 0x31 | 0x34 | 0x35 | 0x36 | 0x37 | 0x38 | 0x3d | 0x83 | 0x85 | 0x87)
        }
        FrameClass::Empty | FrameClass::SecuritySeed | FrameClass::SecurityKey => false,
    }
}
