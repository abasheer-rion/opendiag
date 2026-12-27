//! ISO 15765-2 (ISO-TP) for classic CAN: 8-byte frames, payload up to 4095 bytes. Port of `isotp.ts`.

use crate::{error::at, FramingError};
use alloc::vec;
use alloc::vec::Vec;

/// Longest payload classic ISO-TP can carry (12-bit length).
pub const MAX_PAYLOAD: usize = 4095;
/// Longest payload that fits one single frame.
pub const SF_MAX: usize = 7;
/// Payload bytes in a first frame.
pub const FF_DATA: usize = 6;
/// Payload bytes in a full consecutive frame.
pub const CF_DATA: usize = 7;
/// Longest the receiver may take between consecutive frames (N_Cr), in milliseconds.
pub const N_CR_MS: u64 = 1000;

/// How many frames `n` payload bytes take. `n` must be 1..=4095.
pub const fn frame_count(n: usize) -> usize {
    if n <= SF_MAX {
        1
    } else {
        1 + (n - FF_DATA).div_ceil(CF_DATA)
    }
}

/// Sequence number of the `i`-th consecutive frame (`i` starts at 1; the number wraps from 15 to 0).
pub const fn sequence_number(i: usize) -> u8 {
    (i & 0xf) as u8
}

/// The payload bytes carried by the `i`-th consecutive frame (`i` starts at 1) of an `n`-byte payload: `start..end`.
pub fn cf_range(i: usize, n: usize) -> (usize, usize) {
    let start = FF_DATA + CF_DATA * (i - 1);
    (start, n.min(start + CF_DATA))
}

/// How many bytes of a consecutive frame of length `frame_len` are taken when `len - got` bytes are still missing.
/// Never more than what is missing, never more than 7, never more than the frame holds after its first byte.
pub fn cf_take(frame_len: usize, len: usize, got: usize) -> usize {
    (len - got).min(CF_DATA).min(frame_len.saturating_sub(1))
}

/// Split a payload into ISO-TP frames. Empty payloads and payloads over 4095 bytes are refused.
pub fn segment(payload: &[u8]) -> Result<Vec<Vec<u8>>, FramingError> {
    let n = payload.len();
    if n == 0 {
        return Err(FramingError::EmptyPayload);
    }
    if n <= SF_MAX {
        let mut f = Vec::with_capacity(1 + n);
        f.push(n as u8);
        f.extend_from_slice(payload);
        return Ok(vec![f]);
    }
    if n > MAX_PAYLOAD {
        return Err(FramingError::PayloadTooLong);
    }
    let count = frame_count(n);
    let mut frames = Vec::with_capacity(count);
    let mut ff = Vec::with_capacity(2 + FF_DATA);
    ff.push(0x10 + (n >> 8) as u8);
    ff.push((n & 0xff) as u8);
    ff.extend_from_slice(&payload[..FF_DATA]);
    frames.push(ff);
    for i in 1..count {
        let (start, end) = cf_range(i, n);
        let mut f = Vec::with_capacity(1 + CF_DATA);
        f.push(0x20 + sequence_number(i));
        f.extend_from_slice(&payload[start..end]);
        frames.push(f);
    }
    Ok(frames)
}

/// Flow control frame: continue to send, block size 0 (no limit), separation time `st` ms.
pub const fn flow_control(st: u8) -> [u8; 3] {
    [0x30, 0x00, st]
}

/// Flow status in a flow control frame.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FlowStatus {
    Continue,
    Wait,
    Overflow,
}

impl FlowStatus {
    /// The TypeScript string.
    pub const fn as_str(self) -> &'static str {
        match self {
            FlowStatus::Continue => "continue",
            FlowStatus::Wait => "wait",
            FlowStatus::Overflow => "overflow",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FlowControlFrame {
    pub status: FlowStatus,
    /// Consecutive frames allowed before the next flow control frame. 0 = no limit.
    pub block_size: u8,
    /// Minimum gap between consecutive frames, in milliseconds (may be fractional).
    pub st_min_ms: f64,
}

/// Decode the separation-time byte. 0x00-0x7F are milliseconds, 0xF1-0xF9 are 100-900 microseconds.
/// Every other value is reserved and decodes as the slowest legal gap, 127 ms.
pub fn decode_st_min(raw: u8) -> f64 {
    if raw <= 0x7f {
        raw as f64
    } else if (0xf1..=0xf9).contains(&raw) {
        (raw - 0xf0) as f64 / 10.0
    } else {
        127.0
    }
}

/// Parse a flow control frame. A frame that is not flow control, or has a reserved status, is refused.
pub fn parse_flow_control(frame: &[u8]) -> Result<FlowControlFrame, FramingError> {
    let pci = at(frame, 0)?;
    if pci >> 4 != 3 {
        return Err(FramingError::NotFlowControl);
    }
    let fs = pci & 0xf;
    let status = match fs {
        0 => FlowStatus::Continue,
        1 => FlowStatus::Wait,
        2 => FlowStatus::Overflow,
        _ => return Err(FramingError::ReservedFlowStatus(fs)),
    };
    let block_size = at(frame, 1)?;
    let st_min_ms = decode_st_min(at(frame, 2)?);
    Ok(FlowControlFrame { status, block_size, st_min_ms })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum SendStep {
    /// Frames to send now before the next flow control frame, and the gap between them.
    Send {
        count: usize,
        gap_ms: f64,
    },
    Wait,
}

/// What a sender does after a flow control frame: honour block size and separation time, keep waiting on "wait" frames
/// (at most `max_waits` in a row, the TypeScript default is 10), and stop on overflow.
pub fn next_send_step(fc: &FlowControlFrame, remaining: usize, waits_so_far: u32, max_waits: u32) -> Result<SendStep, FramingError> {
    match fc.status {
        FlowStatus::Overflow => Err(FramingError::Overflow),
        FlowStatus::Wait => {
            if u64::from(waits_so_far) + 1 > u64::from(max_waits) {
                Err(FramingError::TooManyWaits(max_waits))
            } else {
                Ok(SendStep::Wait)
            }
        }
        FlowStatus::Continue => {
            let count = if fc.block_size == 0 { remaining } else { remaining.min(fc.block_size as usize) };
            Ok(SendStep::Send { count, gap_ms: fc.st_min_ms })
        }
    }
}

/// What one frame did to a [`Reassembler`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Feed {
    /// A whole message.
    Payload(Vec<u8>),
    /// A first frame arrived: the sender is waiting for our flow control frame.
    SendFlowControl,
    /// Nothing to report (a consecutive frame in the middle, or a flow control frame, which is for the sender side).
    Nothing,
}

/// Puts frames back together. Time is an argument: only stall detection uses it.
#[derive(Clone, Debug, Default)]
pub struct Reassembler {
    buf: Option<Vec<u8>>,
    len: usize,
    got: usize,
    next_sn: u8,
    last_at: u64,
}

impl Reassembler {
    pub fn new() -> Self {
        Self { buf: None, len: 0, got: 0, next_sn: 1, last_at: 0 }
    }

    /// True while a multi-frame message is half received.
    pub fn receiving(&self) -> bool {
        self.buf.is_some()
    }

    /// True when a half-received message has waited longer than `limit_ms` for its next frame.
    pub fn stalled(&self, now: u64, limit_ms: u64) -> bool {
        self.buf.is_some() && now.saturating_sub(self.last_at) > limit_ms
    }

    /// Drop a half-received message (after a stall).
    pub fn abort(&mut self) {
        self.reset();
    }

    /// Take one frame. `now` (ms, any clock) is only used for stall detection, and is recorded even when the frame is refused.
    pub fn feed(&mut self, frame: &[u8], now: u64) -> Result<Feed, FramingError> {
        self.last_at = now;
        let pci = at(frame, 0)?;
        match pci >> 4 {
            0 => {
                let n = (pci & 0xf) as usize;
                if n == 0 || n > frame.len() - 1 {
                    return Err(FramingError::BadSingleFrameLength);
                }
                self.reset();
                Ok(Feed::Payload(frame[1..1 + n].to_vec()))
            }
            1 => {
                let len = usize::from(pci & 0xf) * 256 + usize::from(at(frame, 1)?);
                self.reset(); // a new first frame restarts reception
                if len < 8 {
                    return Err(FramingError::FirstFrameTooSmall(len));
                }
                if frame.len() < 8 {
                    return Err(FramingError::FirstFrameShort);
                }
                let mut buf = vec![0u8; len];
                buf[..FF_DATA].copy_from_slice(&frame[2..8]);
                self.buf = Some(buf);
                self.len = len;
                self.got = FF_DATA;
                self.next_sn = 1;
                Ok(Feed::SendFlowControl)
            }
            2 => {
                if self.buf.is_none() {
                    return Err(FramingError::ConsecutiveWithoutFirst);
                }
                let sn = pci & 0xf;
                if sn != self.next_sn {
                    self.reset();
                    // As the TypeScript: it resets first and then words the error, so "expected" always reads 1. A known TypeScript
                    // wording fault (the refusal itself is right); fix it there first, then here (design section 7 step 6).
                    return Err(FramingError::SequenceError { expected: self.next_sn, got: sn });
                }
                let take = cf_take(frame.len(), self.len, self.got);
                if let Some(buf) = self.buf.as_mut() {
                    buf[self.got..self.got + take].copy_from_slice(&frame[1..1 + take]);
                }
                self.got += take;
                self.next_sn = (self.next_sn + 1) & 0xf;
                if self.got >= self.len {
                    let payload = self.buf.take().unwrap_or_default();
                    self.reset();
                    return Ok(Feed::Payload(payload));
                }
                Ok(Feed::Nothing)
            }
            _ => Ok(Feed::Nothing),
        }
    }

    fn reset(&mut self) {
        self.buf = None;
        self.len = 0;
        self.got = 0;
        self.next_sn = 1;
    }
}
