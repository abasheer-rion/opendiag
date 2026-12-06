import type { BleDevice, BleLink } from "../../core/src/index.ts";

export interface BleScanOptions {
  link: BleLink;
  json: boolean;
  seconds?: number;
  log: (line: string) => void;
}

/** Likely adapters first (OBDLink names start with "OBDLink"), then strongest signal. */
export function sortDevices(devices: BleDevice[]): BleDevice[] {
  const rank = (d: BleDevice) => (/obdlink|obd|elm|vlink|icar/i.test(d.name ?? "") ? 0 : d.name ? 1 : 2);
  return [...devices].sort((a, b) => rank(a) - rank(b) || (b.rssi ?? -999) - (a.rssi ?? -999));
}

/** Lists nearby BLE devices. Connects to nothing and sends nothing. */
export async function bleScanCommand(o: BleScanOptions): Promise<number> {
  const devices = sortDevices(await o.link.scan((o.seconds ?? 6) * 1000));
  if (o.json) {
    o.log(JSON.stringify(devices, null, 2));
    return 0;
  }
  if (!devices.length) {
    o.log("no Bluetooth LE devices found. Is the adapter powered (plug it in the car's OBD port) and is Bluetooth on?");
    return 0;
  }
  for (const d of devices) {
    o.log([d.name ?? "(no name)", d.address ?? d.id, d.rssi !== undefined ? `${d.rssi} dBm` : ""].filter(Boolean).join("  "));
  }
  o.log('use: --adapter "ble:NAME" or --adapter "ble:ADDRESS"');
  return 0;
}
