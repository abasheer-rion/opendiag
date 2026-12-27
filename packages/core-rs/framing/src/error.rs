use core::fmt;

/// Every way framing can refuse, with the TypeScript error class and message it matches.
/// `code` is stable: never reused, never renumbered.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FramingError {
    /// `Error: empty payload`
    EmptyPayload,
    /// `Error: payload too long for classic ISO-TP`
    PayloadTooLong,
    /// `IsoTpError: not a flow control frame`
    NotFlowControl,
    /// `IsoTpError: reserved flow status N`
    ReservedFlowStatus(u8),
    /// `IsoTpError: receiver reported overflow (its buffer is too small)`
    Overflow,
    /// `IsoTpError: receiver asked us to wait more than N times`
    TooManyWaits(u32),
    /// `IsoTpError: bad single frame length`
    BadSingleFrameLength,
    /// `IsoTpError: first frame length N should have been a single frame`
    FirstFrameTooSmall(usize),
    /// `IsoTpError: first frame is shorter than 8 bytes`
    FirstFrameShort,
    /// `IsoTpError: consecutive frame without first frame`
    ConsecutiveWithoutFirst,
    /// `IsoTpError: ISO-TP sequence error: expected N, got M`
    SequenceError { expected: u8, got: u8 },
    /// `RangeError: index I out of range (length L)`
    OutOfRange { index: usize, length: usize },
    /// `Error: short HSFZ diagnostic payload`
    ShortHsfzPayload,
    /// `Error: implausible HSFZ length N`
    ImplausibleHsfzLength(u32),
    /// `Error: short DoIP diagnostic message`
    ShortDoipPayload,
    /// `Error: bad DoIP header (version/inverse mismatch)`
    BadDoipHeader,
    /// `Error: implausible DoIP length N`
    ImplausibleDoipLength(u32),
    /// `NegativeResponse: negative response to 0xS: 0xN name`
    NegativeResponse { sid: u8, nrc: u8 },
    /// `Error: unexpected response to 0xS: first byte 0xB` (or `missing`)
    UnexpectedResponse { sid: u8, first: Option<u8> },
    /// No TypeScript counterpart: a payload longer than the 32-bit length field (the TypeScript would wrap silently).
    PayloadTooLarge,
    /// No TypeScript counterpart: a handle that is not open (api module only).
    BadHandle,
}

impl FramingError {
    /// Stable one-byte code.
    pub const fn code(self) -> u8 {
        match self {
            FramingError::EmptyPayload => 1,
            FramingError::PayloadTooLong => 2,
            FramingError::NotFlowControl => 3,
            FramingError::ReservedFlowStatus(_) => 4,
            FramingError::Overflow => 5,
            FramingError::TooManyWaits(_) => 6,
            FramingError::BadSingleFrameLength => 7,
            FramingError::FirstFrameTooSmall(_) => 8,
            FramingError::FirstFrameShort => 9,
            FramingError::ConsecutiveWithoutFirst => 10,
            FramingError::SequenceError { .. } => 11,
            FramingError::OutOfRange { .. } => 12,
            FramingError::ShortHsfzPayload => 13,
            FramingError::ImplausibleHsfzLength(_) => 14,
            FramingError::ShortDoipPayload => 15,
            FramingError::BadDoipHeader => 16,
            FramingError::ImplausibleDoipLength(_) => 17,
            FramingError::NegativeResponse { .. } => 18,
            FramingError::UnexpectedResponse { .. } => 19,
            FramingError::PayloadTooLarge => 20,
            FramingError::BadHandle => 21,
        }
    }

    /// The TypeScript error `name` (`Error` when the TypeScript throws a plain one).
    pub const fn class(self) -> &'static str {
        match self {
            FramingError::NotFlowControl
            | FramingError::ReservedFlowStatus(_)
            | FramingError::Overflow
            | FramingError::TooManyWaits(_)
            | FramingError::BadSingleFrameLength
            | FramingError::FirstFrameTooSmall(_)
            | FramingError::FirstFrameShort
            | FramingError::ConsecutiveWithoutFirst
            | FramingError::SequenceError { .. } => "IsoTpError",
            FramingError::OutOfRange { .. } => "RangeError",
            FramingError::NegativeResponse { .. } => "NegativeResponse",
            _ => "Error",
        }
    }
}

impl fmt::Display for FramingError {
    /// The TypeScript `message`, byte for byte.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match *self {
            FramingError::EmptyPayload => f.write_str("empty payload"),
            FramingError::PayloadTooLong => f.write_str("payload too long for classic ISO-TP"),
            FramingError::NotFlowControl => f.write_str("not a flow control frame"),
            FramingError::ReservedFlowStatus(n) => write!(f, "reserved flow status {n}"),
            FramingError::Overflow => f.write_str("receiver reported overflow (its buffer is too small)"),
            FramingError::TooManyWaits(n) => write!(f, "receiver asked us to wait more than {n} times"),
            FramingError::BadSingleFrameLength => f.write_str("bad single frame length"),
            FramingError::FirstFrameTooSmall(n) => write!(f, "first frame length {n} should have been a single frame"),
            FramingError::FirstFrameShort => f.write_str("first frame is shorter than 8 bytes"),
            FramingError::ConsecutiveWithoutFirst => f.write_str("consecutive frame without first frame"),
            FramingError::SequenceError { expected, got } => write!(f, "ISO-TP sequence error: expected {expected}, got {got}"),
            FramingError::OutOfRange { index, length } => write!(f, "index {index} out of range (length {length})"),
            FramingError::ShortHsfzPayload => f.write_str("short HSFZ diagnostic payload"),
            FramingError::ImplausibleHsfzLength(n) => write!(f, "implausible HSFZ length {n}"),
            FramingError::ShortDoipPayload => f.write_str("short DoIP diagnostic message"),
            FramingError::BadDoipHeader => f.write_str("bad DoIP header (version/inverse mismatch)"),
            FramingError::ImplausibleDoipLength(n) => write!(f, "implausible DoIP length {n}"),
            FramingError::NegativeResponse { sid, nrc } => {
                write!(f, "negative response to 0x{sid:x}: 0x{nrc:x} ")?;
                f.write_str(crate::uds::nrc_name(nrc).unwrap_or("unknown"))
            }
            FramingError::UnexpectedResponse { sid, first } => {
                write!(f, "unexpected response to 0x{sid:x}: first byte ")?;
                match first {
                    Some(b) => write!(f, "0x{b:x}"),
                    None => f.write_str("missing"),
                }
            }
            FramingError::PayloadTooLarge => f.write_str("payload longer than the 32-bit length field"),
            FramingError::BadHandle => f.write_str("no such handle"),
        }
    }
}

/// Bounds-checked byte read, like the TypeScript `at`.
pub(crate) fn at(b: &[u8], i: usize) -> Result<u8, FramingError> {
    b.get(i).copied().ok_or(FramingError::OutOfRange { index: i, length: b.len() })
}
