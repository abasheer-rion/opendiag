import { at } from "./util.ts";
import type { Bytes } from "./util.ts";
import { decodeUdsDtc } from "./dtc.ts";
import type { UdsDtc } from "./dtc.ts";

/** ISO 14229 service ids used so far. */
export const SID = {
  SESSION_CONTROL: 0x10,
  ECU_RESET: 0x11,
  CLEAR_DTC: 0x14,
  READ_DTC: 0x19,
  READ_DID: 0x22,
  SECURITY_ACCESS: 0x27,
  WRITE_DID: 0x2e,
  ROUTINE: 0x31,
  TESTER_PRESENT: 0x3e,
} as const;

export const NEGATIVE_RESPONSE = 0x7f;
export const NRC_RESPONSE_PENDING = 0x78;

export const NRC_NAMES: Record<number, string> = {
  0x10: "generalReject",
  0x11: "serviceNotSupported",
  0x12: "subFunctionNotSupported",
  0x13: "incorrectMessageLengthOrInvalidFormat",
  0x14: "responseTooLong",
  0x21: "busyRepeatRequest",
  0x22: "conditionsNotCorrect",
  0x24: "requestSequenceError",
  0x31: "requestOutOfRange",
  0x33: "securityAccessDenied",
  0x35: "invalidKey",
  0x36: "exceededNumberOfAttempts",
  0x37: "requiredTimeDelayNotExpired",
  0x72: "generalProgrammingFailure",
  0x78: "requestCorrectlyReceivedResponsePending",
  0x7e: "subFunctionNotSupportedInActiveSession",
  0x7f: "serviceNotSupportedInActiveSession",
  0x92: "voltageTooHigh",
  0x93: "voltageTooLow",
};

export class NegativeResponse extends Error {
  readonly sid: number;
  readonly nrc: number;
  constructor(sid: number, nrc: number) {
    super(`negative response to 0x${sid.toString(16)}: 0x${nrc.toString(16)} ${NRC_NAMES[nrc] ?? "unknown"}`);
    this.name = "NegativeResponse";
    this.sid = sid;
    this.nrc = nrc;
  }
}

export const readDid = (did: number): Bytes => Uint8Array.of(SID.READ_DID, did >> 8, did & 0xff);
export const sessionControl = (type: number): Bytes => Uint8Array.of(SID.SESSION_CONTROL, type);
export const testerPresent = (suppressResponse = false): Bytes =>
  Uint8Array.of(SID.TESTER_PRESENT, suppressResponse ? 0x80 : 0x00);
/** ReadDTCInformation, reportDTCByStatusMask (0x02). */
export const readDtcByStatusMask = (mask = 0xff): Bytes => Uint8Array.of(SID.READ_DTC, 0x02, mask);
/** ClearDiagnosticInformation for a DTC group (default: all). */
export const clearDtc = (group = 0xffffff): Bytes =>
  Uint8Array.of(SID.CLEAR_DTC, (group >> 16) & 0xff, (group >> 8) & 0xff, group & 0xff);

export function isResponsePending(resp: Bytes): boolean {
  return resp.length >= 3 && at(resp, 0) === NEGATIVE_RESPONSE && at(resp, 2) === NRC_RESPONSE_PENDING;
}

/**
 * Does `resp` answer `req`? One function for every link, so two links can never disagree about it.
 * A negative answer must name the same service. A positive one must carry the right service id and
 * echo what the request named: the OBD id, the identifier, the sub-function (without the "no reply
 * wanted" bit), or the routine. The wire has no request number, so this is the only thing that tells
 * a late reply to an earlier request from the reply to this one.
 */
export function answers(req: Bytes, resp: Bytes): boolean {
  const sid = req[0];
  if (sid === undefined || resp.length === 0) return false;
  if (resp[0] === NEGATIVE_RESPONSE) return resp.length >= 3 && resp[1] === sid;
  if (resp[0] !== ((sid + 0x40) & 0xff)) return false;
  switch (sid) {
    case 0x01:
    case 0x02:
    case 0x09:
      return req.length < 2 || resp[1] === req[1];
    case 0x22:
      // The first identifier asked for. A multi-identifier read echoes each one in turn.
      return req.length < 3 || (resp[1] === req[1] && resp[2] === req[2]);
    case 0x2e:
      return resp.length >= 3 && req.length >= 3 && resp[1] === req[1] && resp[2] === req[2];
    case 0x10:
    case 0x11:
    case 0x19:
    case 0x27:
    case 0x3e:
      return req.length < 2 || resp[1] === ((req[1] as number) & 0x7f);
    case 0x31:
      return req.length < 4 || (resp[1] === ((req[1] as number) & 0x7f) && resp[2] === req[2] && resp[3] === req[3]);
    default:
      return true;
  }
}

/** Check a response to a request with service id `sid`; returns the bytes after the response SID. */
export function expectPositive(sid: number, resp: Bytes): Bytes {
  if (resp.length >= 3 && at(resp, 0) === NEGATIVE_RESPONSE && at(resp, 1) === sid) {
    throw new NegativeResponse(sid, at(resp, 2));
  }
  if (resp.length === 0 || at(resp, 0) !== sid + 0x40) {
    throw new Error(`unexpected response to 0x${sid.toString(16)}: first byte ${resp.length ? "0x" + at(resp, 0).toString(16) : "missing"}`);
  }
  return resp.subarray(1);
}

/** Parse a positive 0x19 0x02 response body (after the 0x59 SID byte). */
export function parseDtcByStatusMask(body: Bytes): { statusAvailabilityMask: number; dtcs: UdsDtc[] } {
  if (at(body, 0) !== 0x02) throw new Error("not a reportDTCByStatusMask response");
  const statusAvailabilityMask = at(body, 1);
  const dtcs: UdsDtc[] = [];
  for (let i = 2; i + 3 < body.length; i += 4) dtcs.push(decodeUdsDtc(body, i, true));
  return { statusAvailabilityMask, dtcs };
}
