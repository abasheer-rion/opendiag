/**
 * The tool surface a future model would be given: a fixed list of read-only functions, each with a
 * JSON Schema for its arguments. No model is called and no service is opened here.
 *
 * There is no clear, write, coding, routine or reset tool, and no raw "send these bytes" tool. Any
 * change is future work and must be a proposal a human approves (docs/plan/agent.md).
 *
 * Every result is scrubbed of the VIN and of network addresses before it is returned.
 */
import { DiagClient } from "./client.ts";
import { EnetLink } from "./link.ts";
import { LIVE_PIDS, CarState } from "./car-state.ts";
import type { CarReader, ConnectionInfo, ModuleSeen } from "./car-state.ts";
import { readUdsDtcDetails } from "./dtc-detail.ts";
import type { DtcDetail } from "./dtc-detail.ts";
import { explainCode } from "./dtc-text.ts";
import { describeModule } from "./module-names.ts";
import { loadModules } from "./vehicles.ts";
import { NegativeResponse } from "./uds.ts";
import { ENET_EXCLUDED, ENET_FULL_RANGE, scanModules, scanPlan } from "./scan.ts";
import { readOnly } from "./transport.ts";
import type { DiagTransport } from "./transport.ts";
import type { DoctorResult } from "./doctor.ts";
import type { PidValue } from "./obd.ts";

const ENGINE = 0x12;
/** Same cap the capture session uses for car time. */
const MAX_SCAN_MS = 10 * 60 * 1000;

export interface ReaderOptions {
  /** Used for the module scan. Left out: the same transport, with reconnect off for an ENET link. */
  scanTransport?: DiagTransport;
  connection?: () => ConnectionInfo;
}

/** Read the car over a transport. Everything is wrapped read-only here. */
export function transportReader(transport: DiagTransport, opts: ReaderOptions = {}): CarReader {
  const t = readOnly(transport);
  const client = new DiagClient(t);
  const scanner = new DiagClient(readOnly(opts.scanTransport ?? (transport instanceof EnetLink ? transport.noReconnect() : transport)));
  return {
    vin: () => client.readVinUds(ENGINE),
    async modules() {
      const started = Date.now();
      const out = await scanModules(scanner, scanPlan("enet").addresses, { shouldStop: () => Date.now() - started > MAX_SCAN_MS });
      const rows = loadModules();
      const modules: ModuleSeen[] = out.alive.map((address) => {
        const n = describeModule(address, rows);
        return { address, name: n.label, safetyCritical: n.safetyCritical };
      });
      return { modules, complete: out.complete };
    },
    faults: (address): Promise<DtcDetail[]> => readUdsDtcDetails(t, address),
    async live(pids) {
      const out: PidValue[] = [];
      for (const pid of pids) {
        try {
          const v = await client.readPid(pid, ENGINE);
          if (v) out.push(v);
        } catch (e) {
          if (!(e instanceof NegativeResponse)) throw e;
        }
      }
      return out;
    },
    connection: opts.connection ?? (() => ({ state: "unknown" })),
  };
}

interface IntegerSchema {
  type: "integer";
  minimum?: number;
  maximum?: number;
  enum?: readonly number[];
  description: string;
}
type PropertySchema =
  | IntegerSchema
  | { type: "boolean"; description: string }
  | { type: "string"; pattern: string; description: string }
  | { type: "array"; items: IntegerSchema; minItems: number; maxItems: number; description: string };

export interface ToolDef {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, PropertySchema>;
    required: readonly string[];
    additionalProperties: false;
  };
}

const REFRESH: PropertySchema = { type: "boolean", description: "Ask the car again. Left out: answer from memory, with its age." };

const def = (name: string, description: string, properties: Record<string, PropertySchema> = {}, required: string[] = []): ToolDef => ({
  name,
  description,
  parameters: { type: "object", properties, required, additionalProperties: false },
});

export const AGENT_TOOLS: readonly ToolDef[] = Object.freeze([
  def("connection_status", "State of the link to the car and its counters. Sends nothing."),
  def("run_doctor", "Ordered connection checks with one fix per problem. Sends a discovery message, one identification read and a few pings."),
  def("vehicle_info", "Maker and model year worked out from the VIN. The VIN itself is never returned.", { refresh: REFRESH }),
  def("list_modules", "Modules that answered a scan. A refresh scans the car and can take over a minute.", { refresh: REFRESH }),
  def(
    "read_faults",
    "Fault codes stored in one module. A refresh is only allowed for the engine module or one that answered a scan.",
    { module: { type: "integer", minimum: ENET_FULL_RANGE[0], maximum: ENET_FULL_RANGE[1], description: "Module address, for example 18 (0x12)." }, refresh: REFRESH },
    ["module"],
  ),
  def(
    "read_live",
    "A few plain engine gauges.",
    {
      pids: { type: "array", items: { type: "integer", enum: LIVE_PIDS, description: "OBD-II mode 01 PID." }, minItems: 1, maxItems: LIVE_PIDS.length, description: "Which values." },
      refresh: REFRESH,
    },
    ["pids"],
  ),
  def("explain_fault", "What a fault code means, from our own offline data. Sends nothing.", {
    code: { type: "string", pattern: "^([PCBUpcbu][0-3][0-9A-Fa-f]{3}|[0-9A-Fa-f]{4}|[0-9A-Fa-f]{6})$", description: "For example P0301." },
  }, ["code"]),
  def("snapshot_summary", "Everything already in memory, with ages. Sends nothing."),
]);

function checkInteger(v: unknown, s: IntegerSchema, what: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < (s.minimum ?? -Infinity) || v > (s.maximum ?? Infinity) || (s.enum && !s.enum.includes(v))) {
    throw new RangeError(`${what} is not an allowed value`);
  }
  return v;
}

/** Strict check against the tool's schema: unknown fields are refused, not ignored. */
function checkArgs(tool: ToolDef, args: unknown): Record<string, unknown> {
  const o = args ?? {};
  if (typeof o !== "object" || Array.isArray(o)) throw new RangeError("arguments must be an object");
  const rec = o as Record<string, unknown>;
  const { properties, required } = tool.parameters;
  for (const k of Object.keys(rec)) if (!Object.hasOwn(properties, k)) throw new RangeError(`unknown argument "${k}"`);
  for (const k of required) if (rec[k] === undefined) throw new RangeError(`missing argument "${k}"`);
  for (const [k, s] of Object.entries(properties)) {
    const v = rec[k];
    if (v === undefined) continue;
    if (s.type === "integer") checkInteger(v, s, k);
    else if (s.type === "boolean" && typeof v !== "boolean") throw new RangeError(`${k} must be true or false`);
    else if (s.type === "string" && (typeof v !== "string" || !new RegExp(s.pattern).test(v))) throw new RangeError(`${k} is not in the right form`);
    else if (s.type === "array") {
      if (!Array.isArray(v) || v.length < s.minItems || v.length > s.maxItems) throw new RangeError(`${k} must be a short list`);
      for (const x of v) checkInteger(x, s.items, k);
    }
  }
  return rec;
}

/** 17 VIN characters holding at least one letter and one digit. */
const VIN_LIKE = /(?<![A-Za-z0-9])(?=[A-Za-z0-9]{0,16}[0-9])(?=[A-Za-z0-9]{0,16}[A-Za-z])[A-HJ-NPR-Za-hj-npr-z0-9]{17}(?![A-Za-z0-9])/g;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;

export function redactForTool<T>(value: T, vin?: string): T {
  const text = (s: string): string => (vin ? s.split(vin).join("[VIN]") : s).replace(VIN_LIKE, "[VIN]").replace(IPV4, "[address]");
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return text(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

export type ToolResult = { ok: true; data: unknown } | { ok: false; error: string };

export interface AgentTools {
  list(): readonly ToolDef[];
  call(name: string, args?: unknown): Promise<ToolResult>;
}

export interface AgentToolOptions {
  state: CarState;
  /** Left out: run_doctor says it is not available. */
  doctor?: () => Promise<DoctorResult>;
}

const age = (ms: number): number => Math.round(ms / 1000);
const faultOut = (d: DtcDetail) => ({
  code: d.code,
  meaning: explainCode(d.code)?.text ?? null,
  failureType: d.failureType ?? null,
  status: d.flags.map((f) => f.name),
});
const NEVER_READ = { known: false, note: "Not read yet. Call again with refresh set to true." };

export function createAgentTools(opts: AgentToolOptions): AgentTools {
  const { state } = opts;

  const handlers: Record<string, (a: Record<string, unknown>) => Promise<unknown>> = {
    async connection_status() {
      return state.connection();
    },
    async run_doctor() {
      if (!opts.doctor) throw new Error("the connection checks are not available here");
      return opts.doctor();
    },
    async vehicle_info(a) {
      const id = await state.identity(a.refresh === true);
      return id ? { known: true, ageSeconds: age(id.ageMs), ...id.value, vin: "redacted" } : NEVER_READ;
    },
    async list_modules(a) {
      const m = await state.modules(a.refresh === true);
      return m ? { known: true, ageSeconds: age(m.ageMs), ...m.value } : NEVER_READ;
    },
    async read_faults(a) {
      const address = a.module as number;
      if (ENET_EXCLUDED.has(address)) throw new RangeError("that address is not a module");
      if (a.refresh === true && address !== ENGINE) {
        const seen = (await state.modules())?.value.modules.some((m) => m.address === address);
        if (!seen) throw new RangeError("only the engine module or one that answered a scan can be read: call list_modules first");
      }
      const f = await state.faults(address, a.refresh === true);
      return f ? { known: true, module: address, ageSeconds: age(f.ageMs), faults: f.value.map(faultOut) } : NEVER_READ;
    },
    async read_live(a) {
      const rows = await state.live([...new Set(a.pids as number[])], a.refresh === true);
      return { values: rows.map((r) => ({ pid: r.pid, name: r.name, value: r.value, unit: r.unit, ageSeconds: age(r.ageMs) })) };
    },
    async explain_fault(a) {
      return explainCode(a.code as string) ?? { known: false };
    },
    async snapshot_summary() {
      const s = state.exportSnapshot();
      return {
        connection: state.connection().state,
        vehicle: s.identity ? { ageSeconds: age(s.identity.ageMs), make: s.identity.value.make, modelYear: s.identity.value.usRuleYear } : null,
        modules: s.modules ? { ageSeconds: age(s.modules.ageMs), count: s.modules.value.modules.length, complete: s.modules.value.complete } : null,
        faults: s.faults.map((f) => ({ module: f.address, ageSeconds: age(f.ageMs), codes: f.value.map((d) => d.code) })),
        liveValues: s.live.map((l) => ({ pid: l.pid, name: l.name, samples: l.samples.length })),
      };
    },
  };

  return {
    list: () => AGENT_TOOLS,
    async call(name, args) {
      const tool = AGENT_TOOLS.find((t) => t.name === name);
      if (!tool) return { ok: false, error: "unknown tool" };
      try {
        const data = await (handlers[tool.name] as (a: Record<string, unknown>) => Promise<unknown>)(checkArgs(tool, args));
        return { ok: true, data: redactForTool(data, state.vin()) };
      } catch (e) {
        return { ok: false, error: redactForTool(e instanceof Error ? e.message : String(e), state.vin()) };
      }
    },
  };
}
