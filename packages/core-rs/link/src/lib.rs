//! Link gating, ported from `packages/core/src/pro/safe-link.ts` and `packages/core/src/pro/lock.ts`.
//!
//! - [`SafeLink`]: the read-only link. It can only ask the hard ceiling in read-only mode; nothing that changes the car passes.
//! - [`ArmedLink`]: the time-boxed link, built only by [`arm`], [`arm_restore`] or [`arm_clear`]. It disarms itself on a time-out, a
//!   refused frame, a failed keep-alive, drift, battery trouble or the host's say-so, and after that may only put the saved copy back.
//! - [`CarLock`]: the per-car lease lock. Acquire, renew, expire, no steal from a live holder, a second window refused.
//!
//! Sans-IO, in the shape of design section 4.1: the host asks (`submit`, `tick`), the link answers with a [`Step`] (`Send`, `Finished`
//! with a refusal, ...), the host does the IO and reports back (`after_send`, ...). There is no function that turns bytes into a send
//! without passing the ceiling, no constructor that takes a "trusted" flag, no clock, no timer, no file access, and no setting that
//! loosens a check. Time is an argument; a time that is not a number counts as run out.
//!
//! Shadow only: the TypeScript stays authoritative. Where the two differ the TypeScript wins until it is changed first.
//! No car has run either of them.
#![forbid(unsafe_code)]

pub mod armed;
pub mod js;
pub mod json;
pub mod lock;
pub mod trust;

pub use armed::{
    arm, arm_clear, arm_restore, restore_spec, ArmError, ArmOptions, ArmedLink, Blocked, DidSpec, DisarmCause, Disarmed, Drift, Env, ErrKind, Event, GrantSpec,
    Outcome, Raw, Require, SafeLink, Scope, State, Status, Step, Transport, Volts, ARM_TTL_MS, KEEP_ALIVE_MS, RESTORE_TTL_MS, WRITE_GAP_MS,
};
pub use lock::{CarLock, Lease, LeaseStorage, LockError, LockHost, LockOptions, LockState, LockView, MemoryLeaseStorage};

#[cfg(kani)]
mod proofs;
