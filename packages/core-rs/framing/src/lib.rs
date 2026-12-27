//! Wire framing, ported from `packages/core/src/{isotp,uds,hsfz,doip}.ts`.
//!
//! Plain bytes in, plain bytes out. No socket, no clock (time is an argument), no setting that changes a result.
//! The TypeScript stays the reference and stays authoritative: where this crate and the TypeScript differ, the TypeScript wins
//! until it is changed first. Every error carries the TypeScript error class and message, byte for byte ([`FramingError`]).
//! The handle-style entry points (design section 4.1) are in [`api`].
#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

pub mod api;
pub mod doip;
mod error;
pub mod hsfz;
pub mod isotp;
pub mod uds;

pub use error::FramingError;
