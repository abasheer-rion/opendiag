//! The plain sentences, byte for byte as `ceiling.ts` writes them. Held as data so a refusal needs no allocation.

use crate::Reason;
use core::fmt;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Text {
    BadTarget,
    Empty,
    Flash,
    WriteMemory,
    ReadMemory,
    Routine,
    Reset,
    BusOff,
    Timing,
    FaultRecordingOff,
    LinkSpeed,
    IoControl,
    Periodic,
    KeepAlive,
    SessionLen,
    ProgrammingSession,
    SessionType(u8),
    NoGrantSession,
    SecurityNoSub,
    SecuritySub(u8),
    NoGrantSecurity,
    SeedNotGranted,
    KeyNeverSent,
    NotListed(u8),
    ClearOnly,
    WrongModuleWrite { granted: u16, asked: u16 },
    ExpiredWrite,
    NoClearGrant,
    ExpiredClear,
    WrongModuleClear(u16),
    ClearShape,
    EmissionsHidden,
    ClearGroup,
    NoGrantWrite,
    WriteShape,
    DidNotListed(u16),
    BadLength { did: u16, want: usize, got: usize },
    OutsideRange { index: usize, did: u16 },
}

/// A refusal: a stable reason and the data for its sentence.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Refusal {
    pub reason: Reason,
    pub(crate) text: Text,
}

/// `hexOf` in the TypeScript: "0x" and at least two lower-case hex digits.
struct Hex(u32);
impl fmt::Display for Hex {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "0x{:02x}", self.0)
    }
}

impl Refusal {
    /// Writes the plain sentence the owner sees. Same bytes as the TypeScript.
    pub fn write_plain<W: fmt::Write>(&self, w: &mut W) -> fmt::Result {
        use Text::*;
        match self.text {
            BadTarget => w.write_str("The request named a module address that does not exist."),
            Empty => w.write_str("An empty request was refused."),
            Flash => w.write_str("Flashing and software transfer are not possible in this app, by design."),
            WriteMemory => w.write_str("Writing a module's memory by address is not possible in this app, by design."),
            ReadMemory => w.write_str("Reading a module's memory by address is not on the list, so it is refused."),
            Routine => w.write_str("Routines (erase, checksum, tests) are not possible in this app, by design."),
            Reset => w.write_str("Resetting a module is not possible in this app, by design."),
            BusOff => w.write_str("Switching other modules off the bus is not possible in this app, by design."),
            Timing => w.write_str("Changing module timing is not possible in this app, by design."),
            FaultRecordingOff => w.write_str("Switching fault recording off is not possible in this app, by design."),
            LinkSpeed => w.write_str("Changing the link speed is not possible in this app, by design."),
            IoControl => w.write_str("Taking over a module's outputs is not possible in this app, by design."),
            Periodic => w.write_str("Periodic data is not on the list, so it is refused."),
            KeepAlive => w.write_str("A keep-alive must be 0x3E 0x00 or 0x3E 0x80."),
            SessionLen => w.write_str("A session request has exactly two bytes."),
            ProgrammingSession => w.write_str("The programming session is never opened by this app, by design."),
            SessionType(sub) => write!(w, "Session type {} is not allowed. Only the default and extended sessions are.", Hex(sub as u32)),
            NoGrantSession => w.write_str("Opening the extended session needs permission to write, and there is none."),
            SecurityNoSub => w.write_str("A security request needs a sub-function."),
            SecuritySub(sub) => write!(w, "Security access {} is not allowed.", Hex(sub as u32)),
            NoGrantSecurity => w.write_str("Security access needs permission to write, and there is none."),
            SeedNotGranted => w.write_str("This job may not ask a module for an unlock seed."),
            KeyNeverSent => w.write_str("An unlock key is never sent to a real car. This app does not guess keys."),
            NotListed(sid) => write!(w, "Service {} is not on the list of allowed requests.", Hex(sid as u32)),
            ClearOnly => w.write_str("This permission is for clearing codes only. It opens no session and writes nothing."),
            WrongModuleWrite { granted, asked } => write!(w, "Permission to write covers module {}, not {}.", Hex(granted as u32), Hex(asked as u32)),
            ExpiredWrite => w.write_str("The time allowed for writing has run out."),
            NoClearGrant => w.write_str("Clearing codes needs its own permission, and there is none."),
            ExpiredClear => w.write_str("The time allowed for clearing has run out."),
            WrongModuleClear(t) => write!(w, "Permission to clear does not cover module {}.", Hex(t as u32)),
            ClearShape => w.write_str("A clear request names one group of codes and nothing else."),
            EmissionsHidden => w.write_str("Clearing the emissions group is never done by this app. It would hide emissions codes."),
            ClearGroup => w.write_str("Only a clear of every stored code of one module is allowed."),
            NoGrantWrite => w.write_str("Writing needs permission, and there is none. The app is in read-only safe mode."),
            WriteShape => w.write_str("A write needs an identifier and a value."),
            DidNotListed(did) => write!(w, "Block 0x{:x} is not one this job may write.", did),
            BadLength { did, want, got } => write!(w, "Block 0x{:x} must be {} bytes. This write is {}.", did, want, got),
            OutsideRange { index, did } => write!(w, "Byte {} of block 0x{:x} differs from the saved copy, and this job may not change it.", index, did),
        }
    }
}
