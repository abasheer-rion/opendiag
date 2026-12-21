// The typed shape of window.opendiag, which the Mac app's preload script adds to the page.
// Types only: nothing here is imported at run time, and the page never gets a generic "send" call.
import type { AdapterInfo, ConnectArgs, DoctorArgs, LinkStatus } from "../../../desktop/src/contract.ts";
import type { DoctorResult } from "../../../core/src/doctor.ts";
import type { FoundAdapter } from "../../../core/src/discovery.ts";
import type { Sensor } from "../../../core/src/sensors.ts";
import type { DtcDetail, OrderReadResult, VinResult } from "./core.ts";

export type { AdapterInfo, ConnectArgs, DoctorArgs, DoctorResult, FoundAdapter, LinkStatus, Sensor };

export interface ConnectReply {
  connected: true;
  adapter: ConnectArgs["adapter"];
  /** ENET only: the address actually connected to (found by discovery when none was typed). */
  host?: string;
  name: string;
  readOnly: true;
  /** Where the pretend cars keep their made-up order. null for a real car: the real place is not known. */
  orderHint: { target: number; did: number } | null;
}

export interface ScanReply {
  range: [number, number];
  complete: boolean;
  modules: { address: string; name: { label: string; safetyCritical: boolean } }[];
}

export interface FaultsReply {
  module: string;
  faults: { detail: DtcDetail }[];
}

export interface VehicleInfoReply {
  vin: string;
  decoded: VinResult;
  online: false;
}

export interface LiveReply {
  pid: number;
  name: string;
  value: number;
  unit: string;
}

/** Read-only by construction: there is no clear, write, reset or restore call here. */
export interface OpenDiagApi {
  listAdapters(): Promise<AdapterInfo[]>;
  connect(args: ConnectArgs): Promise<ConnectReply>;
  disconnect(): Promise<{ connected: false }>;
  scan(args?: { quick?: boolean; range?: [number, number] }): Promise<ScanReply>;
  readFaults(args?: { target?: number }): Promise<FaultsReply>;
  vehicleInfo(): Promise<VehicleInfoReply>;
  vehicleOrder(args: { target: number; did: number }): Promise<OrderReadResult>;
  readLive(args: { pids: number[] }): Promise<LiveReply[]>;
  listSensors(): Promise<Sensor[]>;
  findAdapters(): Promise<FoundAdapter[]>;
  runDoctor(args?: DoctorArgs): Promise<DoctorResult>;
  linkStatus(): Promise<LinkStatus>;
}

declare global {
  interface Window {
    opendiag?: OpenDiagApi;
  }
}

/** The Mac app's bridge, or undefined in a plain browser. */
export function getBridge(w: { opendiag?: OpenDiagApi } = window): OpenDiagApi | undefined {
  return w.opendiag;
}
