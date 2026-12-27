//! BMW HSFZ framing over TCP port 6801 (ENET). Port of `hsfz.ts`. Layout from public sources, not verified against a live capture:
//! `[length u32 BE][control word u16 BE][payload]`. Diagnostic payload: `[source u8][target u8][UDS bytes...]`.

use crate::FramingError;
use alloc::vec::Vec;

pub const HSFZ_PORT: u16 = 6801;
pub const DEFAULT_TESTER: u8 = 0xf4;
pub const CTRL_DIAG: u16 = 0x0001;
pub const CTRL_ACK: u16 = 0x0002;
pub const CTRL_IDENT: u16 = 0x0011;
pub const CTRL_ALIVE_CHECK: u16 = 0x0012;
/// The decoder refuses a frame that claims a longer payload than this.
pub const MAX_PAYLOAD: u32 = 0x10000;
/// Bytes in the header.
pub const HEADER_LEN: usize = 6;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HsfzFrame {
    pub control: u16,
    pub payload: Vec<u8>,
}

/// One frame: length, control word, payload. The length field is 32 bits; a longer payload is refused (the TypeScript would wrap).
pub fn encode(control: u16, payload: &[u8]) -> Result<Vec<u8>, FramingError> {
    let len = u32::try_from(payload.len()).map_err(|_| FramingError::PayloadTooLarge)?;
    let mut out = Vec::with_capacity(HEADER_LEN + payload.len());
    out.extend_from_slice(&len.to_be_bytes());
    out.extend_from_slice(&control.to_be_bytes());
    out.extend_from_slice(payload);
    Ok(out)
}

/// A diagnostic frame carrying UDS bytes.
pub fn diag_frame(source: u8, target: u8, uds: &[u8]) -> Result<Vec<u8>, FramingError> {
    let mut p = Vec::with_capacity(2 + uds.len());
    p.push(source);
    p.push(target);
    p.extend_from_slice(uds);
    encode(CTRL_DIAG, &p)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DiagPayload<'a> {
    pub source: u8,
    pub target: u8,
    pub uds: &'a [u8],
}

/// Split a diagnostic payload. At least 3 bytes (source, target, one UDS byte).
pub fn parse_diag_payload(p: &[u8]) -> Result<DiagPayload<'_>, FramingError> {
    if p.len() < 3 {
        return Err(FramingError::ShortHsfzPayload);
    }
    Ok(DiagPayload { source: p[0], target: p[1], uds: &p[2..] })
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

    /// Add bytes and return every whole frame now available.
    ///
    /// Same as the TypeScript on a bad length: the error is returned, the frames already cut out of this same call are lost, and the
    /// buffer stays at the bad header, so every later call fails the same way. The caller must drop the connection.
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<HsfzFrame>, FramingError> {
        self.buf.extend_from_slice(chunk);
        let mut out = Vec::new();
        let mut rest = &self.buf[..];
        let result = loop {
            if rest.len() < HEADER_LEN {
                break Ok(());
            }
            let len = u32::from_be_bytes([rest[0], rest[1], rest[2], rest[3]]);
            if len > MAX_PAYLOAD {
                break Err(FramingError::ImplausibleHsfzLength(len));
            }
            let total = HEADER_LEN + len as usize;
            if rest.len() < total {
                break Ok(());
            }
            out.push(HsfzFrame { control: u16::from_be_bytes([rest[4], rest[5]]), payload: rest[HEADER_LEN..total].to_vec() });
            rest = &rest[total..];
        };
        let used = self.buf.len() - rest.len();
        self.buf.drain(..used);
        result.map(|()| out)
    }
}
