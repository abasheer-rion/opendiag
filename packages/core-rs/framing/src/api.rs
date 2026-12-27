//! The handle-style surface of design section 4.1: opaque numbers, plain data in, plain data out. The host owns the sockets;
//! this only cuts and joins bytes. There is nothing here that sends, and no setting.
//!
//! A [`Framing`] holds the half-finished decoders. A handle is a number the host keeps; it is checked on every call and a number
//! that is not open (never made, or freed) is refused with [`FramingError::BadHandle`], never a panic.

use crate::doip::{self, DoipFrame};
use crate::hsfz::{self, HsfzFrame};
use crate::isotp::{self, Feed};
use crate::FramingError;
use alloc::vec::Vec;

/// An opaque number for an open decoder.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Handle(pub u32);

#[derive(Default)]
pub struct Framing {
    reassemblers: Vec<Option<isotp::Reassembler>>,
    hsfz: Vec<Option<hsfz::Decoder>>,
    doip: Vec<Option<doip::Decoder>>,
}

fn open<T>(slots: &mut Vec<Option<T>>, item: T) -> Handle {
    if let Some(i) = slots.iter().position(Option::is_none) {
        slots[i] = Some(item);
        return Handle(i as u32);
    }
    slots.push(Some(item));
    Handle((slots.len() - 1) as u32)
}

fn get<T>(slots: &mut [Option<T>], h: Handle) -> Result<&mut T, FramingError> {
    slots.get_mut(h.0 as usize).and_then(Option::as_mut).ok_or(FramingError::BadHandle)
}

fn close<T>(slots: &mut [Option<T>], h: Handle) -> Result<(), FramingError> {
    let slot = slots.get_mut(h.0 as usize).ok_or(FramingError::BadHandle)?;
    slot.take().map(|_| ()).ok_or(FramingError::BadHandle)
}

impl Framing {
    pub fn new() -> Self {
        Self::default()
    }

    /// `isotp_segment(payload) -> frames`
    pub fn isotp_segment(&self, payload: &[u8]) -> Result<Vec<Vec<u8>>, FramingError> {
        isotp::segment(payload)
    }

    pub fn isotp_new(&mut self) -> Handle {
        open(&mut self.reassemblers, isotp::Reassembler::new())
    }
    /// `isotp_feed(handle, frame, now) -> payload | send-flow-control | nothing`
    pub fn isotp_feed(&mut self, h: Handle, frame: &[u8], now: u64) -> Result<Feed, FramingError> {
        get(&mut self.reassemblers, h)?.feed(frame, now)
    }
    pub fn isotp_stalled(&mut self, h: Handle, now: u64, limit_ms: u64) -> Result<bool, FramingError> {
        Ok(get(&mut self.reassemblers, h)?.stalled(now, limit_ms))
    }
    pub fn isotp_abort(&mut self, h: Handle) -> Result<(), FramingError> {
        get(&mut self.reassemblers, h)?.abort();
        Ok(())
    }
    pub fn isotp_free(&mut self, h: Handle) -> Result<(), FramingError> {
        close(&mut self.reassemblers, h)
    }

    pub fn hsfz_new(&mut self) -> Handle {
        open(&mut self.hsfz, hsfz::Decoder::new())
    }
    /// `hsfz_push(handle, bytes) -> frames`
    pub fn hsfz_push(&mut self, h: Handle, chunk: &[u8]) -> Result<Vec<HsfzFrame>, FramingError> {
        get(&mut self.hsfz, h)?.push(chunk)
    }
    pub fn hsfz_free(&mut self, h: Handle) -> Result<(), FramingError> {
        close(&mut self.hsfz, h)
    }

    pub fn doip_new(&mut self) -> Handle {
        open(&mut self.doip, doip::Decoder::new())
    }
    /// `doip_push(handle, bytes) -> frames`
    pub fn doip_push(&mut self, h: Handle, chunk: &[u8]) -> Result<Vec<DoipFrame>, FramingError> {
        get(&mut self.doip, h)?.push(chunk)
    }
    pub fn doip_free(&mut self, h: Handle) -> Result<(), FramingError> {
        close(&mut self.doip, h)
    }
}
