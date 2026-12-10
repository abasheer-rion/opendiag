import body from "../../../core/data/dtc/body.json" with { type: "json" };
import chassis from "../../../core/data/dtc/chassis.json" with { type: "json" };
import imported from "../../../core/data/dtc/imported.json" with { type: "json" };
import network from "../../../core/data/dtc/network.json" with { type: "json" };
import powertrain from "../../../core/data/dtc/powertrain.json" with { type: "json" };
import { explainDtc } from "./dtc-generic.ts";
import type { DtcInfo } from "./dtc-generic.ts";

interface Entry {
  code: string;
  text: string;
  source: "own-words" | "caruspex";
  confidence: "high" | "medium" | "low";
  reviewed: boolean;
}

const TABLE = new Map<string, Entry>(([body, chassis, imported, network, powertrain] as Entry[][]).flat().map((e) => [e.code, e]));

export interface FaultText extends Omit<DtcInfo, "source"> {
  source: Entry["source"];
  /** True when a person has checked the wording. */
  reviewed: boolean;
}

/** Plain text for a fault: our shipped fault data first, then the starter list. undefined when we have neither. */
export function faultText(code: string): FaultText | undefined {
  const own = TABLE.get(code.toUpperCase());
  if (own) return { code: own.code, meaning: own.text, source: own.source, confidence: own.confidence, reviewed: own.reviewed };
  const generic = explainDtc(code);
  return generic ? { ...generic, reviewed: false } : undefined;
}
