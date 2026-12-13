// The one list of everything that may be written to an adapter, and so reach a car. Anything else is refused.
// Adapter setup (AT) commands, OBD modes 01, 02, 03, 07, 09, 0A, and UDS 0x19, 0x22, 0x3E and 10 01.
// AT syntax: ELM327 datasheet (Elm Electronics, ELM327DSI), "AT Command Descriptions", "Altering Flow Control
// Messages" and "Using CAN Extended Addresses".

const B = "(?:[0-9A-F]{2})";

const SETUP = [
  "ATZ", "ATE0", "ATL0", "ATS0", "ATH0", "ATCAF1", "ATSP0", "ATDPN", `ATST${B}`,
  // The adapter's own guess at how long to wait: off while a computer asks for more time.
  "ATAT0", "ATAT1",
  // Who is asked: the OBD ids, or the BMW tester id 6F1.
  "ATSH(7DF|7E[0-7]|6F1)",
  // Extended addressing: module address byte, reply filter 600 + address, and our own flow control frame.
  "ATCEA", "ATCEA([0-9A-E][0-9A-F])", "ATCRA", "ATCRA6[0-9A-F]{2}", "ATAR",
  "ATFCSH6F1", `ATFCSD${B}300000`, "ATFCSM0", "ATFCSM1",
];

const REQUESTS = [
  `01${B}`, `02${B}${B}`, "03", "07", `09${B}`, "0A",
  `1902${B}`, `1904${B}{4}`, `1906${B}{4}`, `22${B}{2}`, "3E00", "1001",
];

const SETUP_LINE = new RegExp(`^(${SETUP.join("|")})\\r$`);
const REQUEST_LINE = new RegExp(`^(${REQUESTS.join("|")})\\r$`);

/** A request to the car, as the hex line the adapter is given. */
export const isRequestLine = (line: string): boolean => REQUEST_LINE.test(line);

/** `line` exactly as written, ending in its carriage return. */
export const allowedLine = (line: string): boolean => SETUP_LINE.test(line) || REQUEST_LINE.test(line);
