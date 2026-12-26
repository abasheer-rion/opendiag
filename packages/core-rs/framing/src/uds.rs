//! UDS (ISO 14229) request builders and response checks. Port of the framing part of `uds.ts`.
//! Not ported: `parseDtcByStatusMask`, which decodes fault codes (`dtc.ts`) and stays TypeScript.

use crate::{error::at, FramingError};

pub const SID_SESSION_CONTROL: u8 = 0x10;
pub const SID_ECU_RESET: u8 = 0x11;
pub const SID_CLEAR_DTC: u8 = 0x14;
pub const SID_READ_DTC: u8 = 0x19;
pub const SID_READ_DID: u8 = 0x22;
pub const SID_SECURITY_ACCESS: u8 = 0x27;
pub const SID_WRITE_DID: u8 = 0x2e;
pub const SID_ROUTINE: u8 = 0x31;
pub const SID_TESTER_PRESENT: u8 = 0x3e;
pub const NEGATIVE_RESPONSE: u8 = 0x7f;
pub const NRC_RESPONSE_PENDING: u8 = 0x78;

/// The name of a negative response code, as the TypeScript `NRC_NAMES` lists it.
pub const fn nrc_name(nrc: u8) -> Option<&'static str> {
    Some(match nrc {
        0x10 => "generalReject",
        0x11 => "serviceNotSupported",
        0x12 => "subFunctionNotSupported",
        0x13 => "incorrectMessageLengthOrInvalidFormat",
        0x14 => "responseTooLong",
        0x21 => "busyRepeatRequest",
        0x22 => "conditionsNotCorrect",
        0x24 => "requestSequenceError",
        0x31 => "requestOutOfRange",
        0x33 => "securityAccessDenied",
        0x35 => "invalidKey",
        0x36 => "exceededNumberOfAttempts",
        0x37 => "requiredTimeDelayNotExpired",
        0x72 => "generalProgrammingFailure",
        0x78 => "requestCorrectlyReceivedResponsePending",
        0x7e => "subFunctionNotSupportedInActiveSession",
        0x7f => "serviceNotSupportedInActiveSession",
        0x92 => "voltageTooHigh",
        0x93 => "voltageTooLow",
        _ => return None,
    })
}

pub const fn read_did(did: u16) -> [u8; 3] {
    [SID_READ_DID, (did >> 8) as u8, (did & 0xff) as u8]
}

pub const fn session_control(kind: u8) -> [u8; 2] {
    [SID_SESSION_CONTROL, kind]
}

pub const fn tester_present(suppress_response: bool) -> [u8; 2] {
    [SID_TESTER_PRESENT, if suppress_response { 0x80 } else { 0x00 }]
}

/// ReadDTCInformation, reportDTCByStatusMask (0x02). The TypeScript default mask is 0xff.
pub const fn read_dtc_by_status_mask(mask: u8) -> [u8; 3] {
    [SID_READ_DTC, 0x02, mask]
}

/// ClearDiagnosticInformation for a DTC group. The TypeScript default is 0xffffff (all).
pub const fn clear_dtc(group: u32) -> [u8; 4] {
    [SID_CLEAR_DTC, ((group >> 16) & 0xff) as u8, ((group >> 8) & 0xff) as u8, (group & 0xff) as u8]
}

pub fn is_response_pending(resp: &[u8]) -> bool {
    resp.len() >= 3 && resp[0] == NEGATIVE_RESPONSE && resp[2] == NRC_RESPONSE_PENDING
}

/// Does `resp` answer `req`? One function for every link. A negative answer must name the same service. A positive one must
/// carry the right service id and echo what the request named. Same rules, same order, as the TypeScript `answers`.
pub fn answers(req: &[u8], resp: &[u8]) -> bool {
    let Some(&sid) = req.first() else { return false };
    let Some(&r0) = resp.first() else { return false };
    if r0 == NEGATIVE_RESPONSE {
        return resp.len() >= 3 && resp[1] == sid;
    }
    if r0 != sid.wrapping_add(0x40) {
        return false;
    }
    let r = |i: usize| resp.get(i).copied();
    let q = |i: usize| req.get(i).copied();
    match sid {
        0x01 | 0x02 | 0x09 => req.len() < 2 || r(1) == q(1),
        0x22 => req.len() < 3 || (r(1) == q(1) && r(2) == q(2)),
        0x2e => resp.len() >= 3 && req.len() >= 3 && r(1) == q(1) && r(2) == q(2),
        0x10 | 0x11 | 0x19 | 0x27 | 0x3e => req.len() < 2 || r(1) == q(1).map(|b| b & 0x7f),
        0x31 => req.len() < 4 || (r(1) == q(1).map(|b| b & 0x7f) && r(2) == q(2) && r(3) == q(3)),
        _ => true,
    }
}

/// Check a response to a request with service id `sid`; returns the bytes after the response service id.
pub fn expect_positive(sid: u8, resp: &[u8]) -> Result<&[u8], FramingError> {
    if resp.len() >= 3 && resp[0] == NEGATIVE_RESPONSE && resp[1] == sid {
        return Err(FramingError::NegativeResponse { sid, nrc: at(resp, 2)? });
    }
    if resp.is_empty() || u16::from(resp[0]) != u16::from(sid) + 0x40 {
        return Err(FramingError::UnexpectedResponse { sid, first: resp.first().copied() });
    }
    Ok(&resp[1..])
}
