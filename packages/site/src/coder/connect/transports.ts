// The two ways a browser can reach an adapter. Each picker must be called straight from a click.
import { BleStream, DEFAULT_ATT_MTU, OBDLINK_BLE, type BleLink } from "../../../../core/src/ble.ts";
import { ConnectError, type Opener, type Port } from "./session.ts";

// The parts of Web Serial and Web Bluetooth used here; TypeScript's DOM types have neither.
interface SerialPort {
  open(o: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}
interface Characteristic extends EventTarget {
  value?: DataView;
  startNotifications(): Promise<unknown>;
  writeValueWithResponse(v: Uint8Array): Promise<void>;
}
interface BluetoothDevice extends EventTarget {
  id: string;
  gatt?: {
    connected: boolean;
    connect(): Promise<{ getPrimaryService(id: number): Promise<{ getCharacteristic(id: number): Promise<Characteristic> }> }>;
    disconnect(): void;
  };
}
type Nav = {
  serial?: { requestPort(): Promise<SerialPort> };
  bluetooth?: { requestDevice(o: { acceptAllDevices: boolean; optionalServices: number[] }): Promise<BluetoothDevice> };
};
const nav = () => navigator as unknown as Nav;

export const support = () => ({ serial: !!nav().serial, bluetooth: !!nav().bluetooth });

/** Closing the browser's chooser is not a failure. */
const dismissed = (e: unknown): undefined => {
  if (e instanceof Error && e.name === "NotFoundError") return undefined;
  throw new ConnectError("open");
};

function serialPort(port: SerialPort, baudRate: number): Opener {
  return async (): Promise<Port> => {
    await port.open({ baudRate });
    const reader = port.readable!.getReader();
    const writer = port.writable!.getWriter();
    let data: (c: string) => void = () => {};
    let lost: () => void = () => {};
    let closing: Promise<void> | undefined;
    const text = new TextDecoder();
    const reading = (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          data(text.decode(value, { stream: true }));
        }
      } catch {
        // Unplugged.
      }
      if (!closing) lost();
    })();
    const close = () => {
      closing ??= (async () => {
        await reader.cancel().catch(() => undefined);
        await reading;
        reader.releaseLock();
        await writer.abort().catch(() => undefined);
        writer.releaseLock();
        await port.close().catch(() => undefined);
      })();
    };
    return {
      write: (s) => void writer.write(new TextEncoder().encode(s)).catch(() => { if (!closing) lost(); }),
      onData: (cb) => void (data = cb),
      onClose: (cb) => void (lost = cb),
      close,
      released: () => closing ?? Promise.resolve(),
    };
  };
}

/** USB cables, and classic Bluetooth adapters already paired in the computer. Undefined when nothing was picked. */
export async function pickSerial(): Promise<Opener[] | undefined> {
  try {
    const port = await nav().serial!.requestPort();
    return [38400, 115200, 9600].map((baud) => serialPort(port, baud));
  } catch (e) {
    return dismissed(e);
  }
}

const uuid = (short: string) => parseInt(short, 16);

/** The serial service differs by maker: each is [service, notify, write]. */
const SERIAL_SERVICES = [
  [OBDLINK_BLE.service, OBDLINK_BLE.notify, OBDLINK_BLE.write],
  ["18f0", "2af0", "2af1"],
  ["ffe0", "ffe1", "ffe1"],
] as const;

/** Bluetooth LE adapters with the published serial service. */
export async function pickBluetooth(): Promise<Opener[] | undefined> {
  let device: BluetoothDevice;
  try {
    device = await nav().bluetooth!.requestDevice({ acceptAllDevices: true, optionalServices: SERIAL_SERVICES.map(([s]) => uuid(s)) });
  } catch (e) {
    return dismissed(e);
  }
  return [async () => {
    const gatt = device.gatt;
    if (!gatt) throw new ConnectError("open");
    try {
      const server = await gatt.connect();
      let found: { notify: Characteristic; write: Characteristic } | undefined;
      for (const [id, from, to] of SERIAL_SERVICES) {
        try {
          const service = await server.getPrimaryService(uuid(id));
          found = { notify: await service.getCharacteristic(uuid(from)), write: await service.getCharacteristic(uuid(to)) };
          break;
        } catch {
          // Not this kind of adapter: try the next.
        }
      }
      if (!found) throw new ConnectError("open");
      const { notify, write } = found;
      await notify.startNotifications();
      let heard: (e: Event) => void = () => {};
      let gone: () => void = () => {};
      const link: BleLink = {
        scan: async () => [],
        connect: async () => ({ mtu: DEFAULT_ATT_MTU }),
        write: (chunk) => write.writeValueWithResponse(chunk),
        onNotify: (cb) => {
          heard = () => {
            const v = notify.value;
            if (v) cb(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
          };
          notify.addEventListener("characteristicvaluechanged", heard);
        },
        onDisconnect: (cb) => {
          gone = cb;
          device.addEventListener("gattserverdisconnected", gone);
        },
        disconnect: async () => {
          notify.removeEventListener("characteristicvaluechanged", heard);
          device.removeEventListener("gattserverdisconnected", gone);
          gatt.disconnect();
        },
      };
      return new BleStream(link, DEFAULT_ATT_MTU);
    } catch {
      gatt.disconnect();
      throw new ConnectError("open");
    }
  }];
}
