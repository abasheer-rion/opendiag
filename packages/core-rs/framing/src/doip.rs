//! ISO 13400-2 DoIP over TCP port 13400. Port of `doip.ts`. Header: `[version][~version][type u16][length u32]`.

use crate::FramingError;
use alloc::vec::Vec;

pub const DOIP_PORT: u16 = 13400;
pub const VERSION: u8 = 0x02;
pub const TYPE_ROUTING_ACTIVATION_REQ: u16 = 0x0005;
pub const TYPE_ROUTING_ACTIVATION_RES: u16 = 0x0006;
pub const TYPE_DIAG_MESSAGE: u16 = 0x8001;
pub const TYPE_DIAG_ACK: u16 = 0x8002;
pub const TYPE_DIAG_NACK: u16 = 0x8003;
/// The decoder refuses a frame that claims a longer payload than this.
pub const MAX_PAYLOAD: u32 = 0x10_0000;
pub const HEADER_LEN: usize = 8;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DoipFrame {
    pub kind: u16,
    pub payload: Vec<u8>,
}

/// One frame. The length field is 32 bits; a longer payload is refused (the TypeScript would wrap).
pub fn encode(kind: u16, payload: &[u8]) -> Result<Vec<u8>, FramingError> {
    let len = u32::try_from(payload.len()).map_err(|_| FramingError::PayloadTooLarge)?;
    let mut out = Vec::with_capacity(HEADER_LEN + payload.len());
    out.push(VERSION);
    out.push(VERSION ^ 0xff);
    out.extend_from_slice(&kind.to_be_bytes());
    out.extend_from_slice(&len.to_be_bytes());
    out.extend_from_slice(payload);
    Ok(out)
}

pub const fn u16_be(n: u16) -> [u8; 2] {
    n.to_be_bytes()
}

pub fn routing_activation_request(source: u16, activation_type: u8) -> Result<Vec<u8>, FramingError> {
    let mut p = Vec::with_capacity(7);
    p.extend_from_slice(&u16_be(source));
    p.extend_from_slice(&[activation_type, 0, 0, 0, 0]);
    encode(TYPE_ROUTING_ACTIVATION_REQ, &p)
}

pub fn diag_message(source: u16, target: u16, uds: &[u8]) -> Result<Vec<u8>, FramingError> {
    let mut p = Vec::with_capacity(4 + uds.len());
    p.extend_from_slice(&u16_be(source));
    p.extend_from_slice(&u16_be(target));
    p.extend_from_slice(uds);
    encode(TYPE_DIAG_MESSAGE, &p)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DiagMessage<'a> {
    pub source: u16,
    pub target: u16,
    pub uds: &'a [u8],
}

/// Split a diagnostic message payload. At least 5 bytes (two addresses, one UDS byte).
pub fn parse_diag_message(p: &[u8]) -> Result<DiagMessage<'_>, FramingError> {
    if p.len() < 5 {
        return Err(FramingError::ShortDoipPayload);
    }
    Ok(DiagMessage { source: u16::from_be_bytes([p[0], p[1]]), target: u16::from_be_bytes([p[2], p[3]]), uds: &p[4..] })
}

/// Incremental decoder for a TCP byte stream.
#[derive(Clone, Debug, Default)]
pub struct Decoder {
    buf: Vec<u8>,
}

impl Decoder {
    pub fn new() -> Self {
        Self { buf: Vec::new() }
    }

    /// Bytes held back, waiting for the rest of a frame.
    pub fn pending(&self) -> usize {
        self.buf.len()
    }

    /// Add bytes and return every whole frame now available. Only the version and its inverse are checked, not that the version is 2 (as the TypeScript).
    /// On an error, frames already cut out of this same call are lost and the buffer stays at the bad header (as the TypeScript).
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<DoipFrame>, FramingError> {
        self.buf.extend_from_slice(chunk);
        let mut out = Vec::new();
        let mut rest = &self.buf[..];
        let result = loop {
            if rest.len() < HEADER_LEN {
                break Ok(());
            }
            if rest[0] ^ rest[1] ^ 0xff != 0 {
                break Err(FramingError::BadDoipHeader);
            }
            let len = u32::from_be_bytes([rest[4], rest[5], rest[6], rest[7]]);
            if len > MAX_PAYLOAD {
                break Err(FramingError::ImplausibleDoipLength(len));
            }
            let total = HEADER_LEN + len as usize;
            if rest.len() < total {
                break Ok(());
            }
            out.push(DoipFrame { kind: u16::from_be_bytes([rest[2], rest[3]]), payload: rest[HEADER_LEN..total].to_vec() });
            rest = &rest[total..];
        };
        let used = self.buf.len() - rest.len();
        self.buf.drain(..used);
        result.map(|()| out)
    }
}
