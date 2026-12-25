/**
 * The airbag (SRS) fault investigator. READ ONLY, always.
 *
 * What it does: reads the airbag module's fault list and the two extra records of each code (services 0x19 and 0x22, nothing
 * else), and turns them into an investigation: what each code is, how serious, what usually causes it on this car, what to
 * check in what order, and who should do it. Two reads of the same car can be compared, so a repair can be shown to have worked
 * or not.
 *
 * What it never does: clear, write, run a routine, test an output, or hide anything. An airbag code is never left out of a
 * view, a report or a count. If the cause is not known, the code stays unknown, with its raw bytes, and no cause is invented.
 *
 * Clean-room: written from public bulletins and general knowledge (see docs/research/srs-fault-investigation.md). Every
 * claim carries a tag: verified-public (a public document says it), community-lore (widely repeated, not confirmed), guess
 * (our own inference), or product-rule (a decision of this product). Codes invented for the simulator are marked and are only
 * recognised on the simulator.
 */

/** Where the airbag control module (ACSM) sits in our module table. */
export const SRS_ADDRESS = 0x01;
export const isSrsAddress = (a: number): boolean => a === SRS_ADDRESS;

export type SrsEvidence = "verified-public" | "community-lore" | "guess" | "product-rule";
export type SrsConfidence = SrsEvidence | "unknown";
export type SrsUrgency = "red" | "yellow" | "green";
export type SrsWho = "owner" | "owner-if-competent" | "garage" | "dealer-or-specialist";
export type SrsState = "active" | "intermittent" | "stored" | "pending" | "not-completed" | "empty";

/* ----------------------------------------------------------------- what a read gives */

export interface SrsRowIn {
  /** The three code bytes, six upper-case hex digits. */
  raw: string;
  status: number;
  /** The module's 0x19 04 reply after 0x59, hex without spaces. */
  snapshotHex?: string;
  /** The module's 0x19 06 reply after 0x59, hex without spaces. */
  extendedHex?: string;
  /** The read of the record failed (no answer, or a busy module). Not the same as "the module holds none". */
  snapshotUnread?: boolean;
  extendedUnread?: boolean;
}

export interface SrsOther {
  address: number;
  answered: boolean;
  count: number;
  active: number;
}

export interface SrsRead {
  answered: boolean;
  rows: SrsRowIn[];
  /** The 0x19 02 reply after 0x59, exactly as it came. */
  rawHex: string;
  availability?: number;
  identity: { name: string; hex: string; text: string }[];
  others: SrsOther[];
}

/* ----------------------------------------------------------------- status bits */

export interface SrsBit {
  bit: number;
  name: string;
  set: boolean;
  plain: string;
}

const BITS: readonly { name: string; plain: string }[] = [
  { name: "testFailed", plain: "Failing right now" },
  { name: "testFailedThisOperationCycle", plain: "Failed at some point during this ignition cycle" },
  { name: "pendingDTC", plain: "Failed once, not yet confirmed" },
  { name: "confirmedDTC", plain: "Confirmed and stored in the module" },
  { name: "testNotCompletedSinceLastClear", plain: "Has not been re-checked since the last clear" },
  { name: "testFailedSinceLastClear", plain: "Has failed since the last clear" },
  { name: "testNotCompletedThisOperationCycle", plain: "Has not been checked yet this ignition cycle" },
  { name: "warningIndicatorRequested", plain: "The module is asking for the airbag light" },
];

/** All eight bits of the status byte (ISO 14229), set or not, with a plain line each. */
export function decodeSrsStatus(status: number): SrsBit[] {
  const s = status & 0xff;
  return BITS.map((b, bit) => ({ bit, name: b.name, set: (s & (1 << bit)) !== 0, plain: b.plain }));
}

export const srsStatusHex = (status: number): string => (status & 0xff).toString(16).toUpperCase().padStart(2, "0");

/**
 * One word for the pattern. Worst first. A code with only "not checked" bits is `not-completed`, and that is never a pass.
 * `intermittent` means it failed during this ignition cycle and is not failing now: it came and went.
 */
export function srsStateOf(status: number): SrsState {
  const s = status & 0xff;
  if (s & 0x01) return "active";
  if (s & 0x02) return "intermittent";
  if (s & 0x08) return "stored";
  if (s & 0x04) return "pending";
  if (s & 0x20) return "stored";
  if (s & 0x50) return "not-completed";
  return s & 0x80 ? "stored" : "empty";
}

export const SRS_STATE_WORD: Record<SrsState, string> = {
  active: "Failing now",
  intermittent: "Came and went",
  stored: "Stored, not failing now",
  pending: "Seen once, not confirmed",
  "not-completed": "Not re-checked yet",
  empty: "Listed, nothing set",
};

/* ----------------------------------------------------------------- families */

export type SrsFamilyId = "seat-occupancy" | "belt-switch" | "seat-connector" | "clock-spring" | "power" | "crash-sensor" | "bus" | "crash-record" | "module" | "unknown";

export interface SrsCause {
  text: string;
  evidence: SrsEvidence;
}

export interface SrsFamily {
  id: SrsFamilyId;
  label: string;
  /** What this part does, in one line. */
  about: string;
  /** What it means for the airbag while the fault is there. */
  airbag: string;
  causes: readonly SrsCause[];
  /** Check ids, in order, for this family. */
  checks: readonly string[];
  /** Who should do the work when the fault is active, and when it is only stored. */
  whoActive: SrsWho;
  whoStored: SrsWho;
}

export const SRS_FAMILIES: Record<SrsFamilyId, SrsFamily> = {
  "seat-occupancy": {
    id: "seat-occupancy",
    label: "Passenger seat occupancy mat",
    about: "A mat under the passenger seat cover decides if someone is sitting there. That decides whether the passenger airbag is on or off.",
    airbag: "The passenger airbag may stay off with an adult in the seat, or be on when it should be off. This code is about that one airbag. Other airbags have their own codes, so read the whole list.",
    causes: [
      { text: "Moisture or a stain on the seat (a spilled drink, wet clothes, a damp car)", evidence: "verified-public" },
      { text: "A loose ground connection of the mat", evidence: "verified-public" },
      { text: "Wiring too far from its shield, or poorly shielded", evidence: "verified-public" },
      { text: "The seat heater interfering with the mat", evidence: "verified-public" },
      { text: "High resistance in the seat connector", evidence: "verified-public" },
      { text: "A laptop, phone or bag on the seat", evidence: "verified-public" },
      { text: "The mat itself, only once everything above is excluded", evidence: "verified-public" },
    ],
    checks: ["power", "seat-objects", "seat-wet", "seat-heater", "look-connectors", "dealer-seat-plan"],
    whoActive: "dealer-or-specialist",
    whoStored: "owner",
  },
  "belt-switch": {
    id: "belt-switch",
    label: "Seat belt buckle switch",
    about: "A small switch in the buckle tells the airbag module whether the belt is fastened.",
    airbag: "The module may fire late, or ignore the belt. The belt warning may also be wrong.",
    causes: [
      { text: "A poor contact in the small connector under the seat", evidence: "community-lore" },
      { text: "The buckle switch itself", evidence: "community-lore" },
    ],
    checks: ["recent-work", "look-connectors", "reseat-battery-off", "book-specialist"],
    whoActive: "owner-if-competent",
    whoStored: "owner-if-competent",
  },
  "seat-connector": {
    id: "seat-connector",
    label: "Plug or wiring under a front seat",
    about: "The plugs under the front seats carry the side airbag, belt tightener, buckle switch and (passenger side) occupancy mat.",
    airbag: "A side airbag or belt tightener on that seat may not fire. Treat that seat as unprotected.",
    causes: [
      { text: "High resistance in a plug between the module and the airbag part, or a short in the seat wiring", evidence: "verified-public" },
      { text: "Sliding the seat or objects stuffed under it loosening or squashing a plug", evidence: "community-lore" },
    ],
    checks: ["recent-work", "look-connectors", "reseat-battery-off", "book-specialist"],
    whoActive: "dealer-or-specialist",
    whoStored: "dealer-or-specialist",
  },
  "clock-spring": {
    id: "clock-spring",
    label: "Steering wheel airbag circuit (clock spring)",
    about: "A flat coiled cable in the steering column carries the driver airbag signal while the wheel turns.",
    airbag: "The driver airbag may not fire. Treat the steering wheel airbag as not working.",
    causes: [
      { text: "A worn clock spring, giving a break that comes and goes as the wheel turns", evidence: "community-lore" },
      { text: "A steering wheel or column job where a plug was left loose", evidence: "community-lore" },
    ],
    checks: ["recent-work", "wheel-angle", "book-specialist"],
    whoActive: "dealer-or-specialist",
    whoStored: "dealer-or-specialist",
  },
  power: {
    id: "power",
    label: "Supply voltage to the airbag module",
    about: "The module needs a steady supply to check and fire its circuits.",
    airbag: "With low voltage the module may not be able to fire. Other control units often show codes at the same time.",
    causes: [
      { text: "A weak battery, a recent jump start or a charging fault", evidence: "community-lore" },
      { text: "Power management faults, which a public bulletin says to look at first", evidence: "verified-public" },
    ],
    checks: ["power", "other-codes", "book-garage"],
    whoActive: "garage",
    whoStored: "owner-if-competent",
  },
  "crash-sensor": {
    id: "crash-sensor",
    label: "Crash sensor or its connection",
    about: "Sensors in the front, the doors and the pillars tell the module that a crash is happening.",
    airbag: "The module may fire late or not at all for a crash from that side.",
    causes: [
      { text: "Corrosion at a connector, or cable damage after bodywork", evidence: "community-lore" },
      { text: "A door or panel replaced and a connector missed", evidence: "community-lore" },
    ],
    checks: ["recent-work", "look-connectors", "book-garage"],
    whoActive: "garage",
    whoStored: "garage",
  },
  bus: {
    id: "bus",
    label: "Messages from other control units",
    about: "The airbag module listens to other control units on the car's network.",
    airbag: "The module is missing information it needs. Some functions may be switched off.",
    causes: [
      { text: "A fault in the gateway, instrument cluster or seat module (it usually shows in other modules too)", evidence: "guess" },
    ],
    checks: ["other-codes", "power", "book-garage"],
    whoActive: "garage",
    whoStored: "garage",
  },
  "crash-record": {
    id: "crash-record",
    label: "Crash record or an airbag part that has gone off",
    about: "After a crash the module keeps a record, and often codes for the parts that fired.",
    airbag: "Do not rely on the airbag. The module may have used up what it had and may not work as designed.",
    causes: [{ text: "A previous accident", evidence: "verified-public" }],
    checks: ["crash-stop"],
    whoActive: "dealer-or-specialist",
    whoStored: "dealer-or-specialist",
  },
  module: {
    id: "module",
    label: "The airbag module itself",
    about: "The module found a fault in its own electronics or software.",
    airbag: "The whole airbag system may be down.",
    causes: [
      { text: "Supply or network trouble first, so exclude those", evidence: "guess" },
      { text: "A software fault that a reprogramming fixed on another car (a public bulletin)", evidence: "verified-public" },
      { text: "The module failing, which is rare", evidence: "guess" },
    ],
    checks: ["power", "other-codes", "book-specialist"],
    whoActive: "dealer-or-specialist",
    whoStored: "dealer-or-specialist",
  },
  unknown: {
    id: "unknown",
    label: "Not a code we know",
    about: "We do not know what this code means. We will not guess.",
    airbag: "The car says something is wrong with the airbag system. Treat the airbag as not working until someone who can read this code says otherwise.",
    causes: [],
    checks: ["power", "other-codes", "book-specialist"],
    whoActive: "dealer-or-specialist",
    whoStored: "dealer-or-specialist",
  },
};

export interface SrsKnownCode {
  family: SrsFamilyId;
  title: string;
  evidence: SrsEvidence;
  /** True for a made-up simulator code: it is recognised on the simulator only. */
  simulated?: boolean;
}

/** The only codes we claim to know on a real car, both from public bulletins on the passenger seat occupancy fault. */
export const SRS_PUBLIC_CODES: Readonly<Record<string, SrsKnownCode>> = Object.freeze({
  "930A60": { family: "seat-occupancy", title: "Passenger seat occupancy: malfunction", evidence: "verified-public" },
  "930A1C": { family: "seat-occupancy", title: "Passenger seat occupancy: transmission fault, moisture is a known cause", evidence: "verified-public" },
});

/** Made-up codes for the simulator's airbag module. They mean nothing on a real car and are never recognised there. */
export const SRS_SIM_CODES: Readonly<Record<string, SrsKnownCode>> = Object.freeze({
  "93F001": { family: "belt-switch", title: "Driver belt buckle switch (simulator code)", evidence: "guess", simulated: true },
  "93F010": { family: "seat-connector", title: "Passenger seat side airbag circuit, resistance too high (simulator code)", evidence: "guess", simulated: true },
  "93F020": { family: "clock-spring", title: "Driver airbag circuit open (simulator code)", evidence: "guess", simulated: true },
  "93F030": { family: "power", title: "Supply voltage too low (simulator code)", evidence: "guess", simulated: true },
  "93F040": { family: "crash-sensor", title: "Door crash sensor, no signal (simulator code)", evidence: "guess", simulated: true },
  "93F050": { family: "bus", title: "Lost messages from the instrument cluster (simulator code)", evidence: "guess", simulated: true },
  "93F060": { family: "crash-record", title: "Crash recorded (simulator code)", evidence: "guess", simulated: true },
  "93F061": { family: "crash-record", title: "Driver belt tightener has fired (simulator code)", evidence: "guess", simulated: true },
  "93F070": { family: "module", title: "Module internal fault (simulator code)", evidence: "guess", simulated: true },
});

export interface SrsClassification {
  family: SrsFamilyId;
  title: string;
  confidence: SrsConfidence;
  /** One line on why we say this, or why we do not. */
  basis: string;
  known: boolean;
}

/**
 * What family a code belongs to. A real car gets only the public codes. A code we do not know stays unknown, with the raw bytes
 * shown and no cause: a code that starts with 93 is only said to be the airbag module's kind of number (community-lore).
 */
export function classifySrsCode(raw: string, simulated = false): SrsClassification {
  const code = raw.toUpperCase();
  const pub = SRS_PUBLIC_CODES[code];
  if (pub) return { family: pub.family, title: pub.title, confidence: pub.evidence, basis: "Named in public BMW service bulletins on the passenger seat occupancy fault.", known: true };
  const sim = simulated ? SRS_SIM_CODES[code] : undefined;
  if (sim) return { family: sim.family, title: sim.title, confidence: sim.evidence, basis: "A made-up simulator code. It means nothing on a real car.", known: true };
  const lore = code.startsWith("93") ? " Codes starting 93 are reported by owners and garages as airbag module codes (community-lore)." : "";
  return { family: "unknown", title: "Unknown airbag code", confidence: "unknown", basis: `We have no public source for ${code}.${lore}`, known: false };
}

/* ----------------------------------------------------------------- the checks */

export interface SrsCheck {
  id: string;
  title: string;
  detail: string;
  who: SrsWho;
  evidence: SrsEvidence;
  /** Plain warning shown with the step. */
  danger?: string;
}

export const SRS_CHECKS: Readonly<Record<string, SrsCheck>> = Object.freeze({
  "read-save": { id: "read-save", title: "Read and save the fault list", detail: "Read the airbag module, save the result, and keep the printout. Do this before touching anything.", who: "owner", evidence: "product-rule" },
  "lamp-note": { id: "lamp-note", title: "Note what the lamps do", detail: "Is the airbag light on with the engine running? Is the passenger airbag status lamp showing on or off with someone sitting there?", who: "owner", evidence: "community-lore" },
  "other-codes": { id: "other-codes", title: "Look at the other control units", detail: "Codes in the gateway, body module or engine computer at the same time may point to a supply or network cause. That is our inference, not a published rule. If you see them, look at them first.", who: "owner", evidence: "guess" },
  power: { id: "power", title: "Test the battery and charging", detail: "Low voltage causes airbag codes. Test the battery and the charging with a normal battery check and fix any weakness before anything else. A public bulletin says to look at power management faults first. That the battery itself is the usual cause is garage lore.", who: "owner-if-competent", evidence: "community-lore" },
  "seat-objects": { id: "seat-objects", title: "Clear the passenger seat", detail: "Nothing on the passenger seat: no laptop, phone or bag. A 2025 bulletin says objects on the seat can set the light.", who: "owner", evidence: "verified-public" },
  "seat-wet": { id: "seat-wet", title: "Check the passenger seat for moisture", detail: "Look for a wet patch or a stain on the seat cover. Dry it as the car's owner manual describes, and let it dry fully. Public bulletins list moisture first, and say a stored code with the light off is probably humidity.", who: "owner", evidence: "verified-public" },
  "seat-heater": { id: "seat-heater", title: "Switch the seat heater off", detail: "Bulletins say the heater can interfere with the mat. Switch it off and read again.", who: "owner", evidence: "verified-public" },
  "recent-work": { id: "recent-work", title: "Think what was touched", detail: "Seat, door, bodywork, steering wheel or battery work shortly before the light came on points at a plug that was missed or loosened.", who: "owner", evidence: "community-lore" },
  "look-connectors": { id: "look-connectors", title: "Look at the yellow plugs, do not touch them", detail: "Look under the front seats for dirt, bent wires or things stuffed there. Look only. Do not unplug, wiggle or measure anything.", who: "owner-if-competent", evidence: "community-lore", danger: "Yellow plugs are airbag circuits. Never put a meter, test lamp or battery on them." },
  "wheel-angle": { id: "wheel-angle", title: "Note when it happens", detail: "Does the fault only show at some steering wheel angles? Write it down for the specialist. Do not test the circuit yourself.", who: "owner", evidence: "community-lore" },
  "reseat-battery-off": { id: "reseat-battery-off", title: "Battery off, wait, then reseat the plugs", detail: "Only if you are competent and have the official wait time for this car. Disconnect the battery, wait that time, reseat the plugs under the seat, reconnect. If you do not have the official time, stop and book a specialist.", who: "owner-if-competent", evidence: "community-lore", danger: "Touching an airbag plug with the battery connected, or too soon after disconnecting, can set an airbag off. We do not give a wait time: use the official repair information." },
  "dealer-seat-plan": { id: "dealer-seat-plan", title: "Dealer: seat occupancy test plan and cover", detail: "If it is still failing after the steps above, the dealer has the test plan. Ask whether your VIN is covered by the seat mat warranty extension. Replacing the airbag module usually does not fix this fault.", who: "dealer-or-specialist", evidence: "verified-public" },
  "book-garage": { id: "book-garage", title: "Book a garage", detail: "Take the saved report. This needs a battery or network check with proper tools.", who: "garage", evidence: "guess" },
  "book-specialist": { id: "book-specialist", title: "Book a dealer or airbag specialist", detail: "Take the saved report. They have the tools and the official procedure to test the circuit. This is not a job for a meter in the garage.", who: "dealer-or-specialist", evidence: "product-rule", danger: "Do not measure airbag circuits yourself." },
  "crash-stop": { id: "crash-stop", title: "Stop. Do not rely on the airbag", detail: "The module shows a crash record or parts that have gone off. Have the car checked by a dealer or an airbag specialist before it is relied on. Do not reuse a part that has gone off.", who: "dealer-or-specialist", evidence: "product-rule" },
  "many-stop": { id: "many-stop", title: "Stop. Do not rely on the airbag", detail: "Several codes are failing at once. That can follow a crash, and it can follow a power or network fault. We cannot tell which. Until it is found, treat the airbag as not working. Check the battery and the other control units, then book a dealer or airbag specialist.", who: "dealer-or-specialist", evidence: "guess" },
  reread: { id: "reread", title: "After any repair, read again. Do not clear.", detail: "Reconnect, start the car, read again, then drive several ignition cycles and read again. Some faults drop the light by themselves once the cause is gone. Others stay stored until a dealer clears them. This app never clears airbag codes.", who: "owner", evidence: "community-lore" },
});

/** The order checks are shown in, whatever order the families list them. Power first, the final read last. */
const CHECK_ORDER = ["crash-stop", "many-stop", "read-save", "lamp-note", "other-codes", "power", "seat-objects", "seat-wet", "seat-heater", "recent-work", "wheel-angle", "look-connectors", "reseat-battery-off", "dealer-seat-plan", "book-garage", "book-specialist", "reread"];

export interface SrsDanger {
  text: string;
  evidence: SrsEvidence;
}

/** Shown before any physical check, always. */
export const SRS_DANGERS: readonly SrsDanger[] = Object.freeze([
  { text: "Never probe airbag or belt tightener wires with a meter, test lamp or battery. Current into one can set it off. Yellow plugs are airbag circuits.", evidence: "community-lore" },
  { text: "Disconnect the battery and wait before touching any airbag plug or unbolting any airbag part. Use the wait time in the official repair information for this car. We do not give a number.", evidence: "community-lore" },
  { text: "Do not unplug seat plugs with the battery connected, and do not wiggle them with the ignition on.", evidence: "community-lore" },
  { text: "Never refit an airbag or belt tightener that has gone off, and never fit a used one of unknown history.", evidence: "community-lore" },
  { text: "Keep laptops, phones and bags off the passenger seat while testing.", evidence: "verified-public" },
  { text: "With the airbag light on, treat the airbag as not available. Do not drive on thinking it is fine.", evidence: "product-rule" },
]);

/** What to do when a stored code is left after a repair. The product never clears it. */
export const SRS_CLEAR_ROUTE: readonly string[] = Object.freeze([
  "This app does not clear airbag codes, and it is built so that it cannot.",
  "A code that stays stored after a repair can remain until it is cleared with a tool made for the airbag module. A dealer or an airbag specialist does that.",
  "Take the saved report. Ask them to read the module first and keep a copy, so the before and after are on record, then clear it, then run the system check or a test drive and read again.",
  "Clearing removes the stored record, not the cause. A clear can turn the light off for a while. That proves nothing until the module has tested itself over several ignition cycles. If the cause is still there, the code and the light come back, and that is how you know the repair did not hold.",
  "Do not buy a plug-in that switches the light off. It leaves the airbag unprotected and the car looks fine.",
]);

export const SRS_WHO_WORD: Record<SrsWho, string> = {
  owner: "You can do this",
  "owner-if-competent": "You, if you are competent. Otherwise a specialist",
  garage: "A garage",
  "dealer-or-specialist": "A dealer or airbag specialist",
};
const WHO_RANK: Record<SrsWho, number> = { owner: 0, "owner-if-competent": 1, garage: 2, "dealer-or-specialist": 3 };
const worstWho = (list: readonly SrsWho[]): SrsWho => list.reduce<SrsWho>((m, w) => (WHO_RANK[w] > WHO_RANK[m] ? w : m), "owner");

/* ----------------------------------------------------------------- the investigation */

export type SrsLamp = "on" | "off" | "unknown";

export interface SrsCode {
  raw: string;
  /** `93 0A 60`. */
  spaced: string;
  status: number;
  statusHex: string;
  bits: SrsBit[];
  state: SrsState;
  stateWord: string;
  /** Bit 7: the module asks for the airbag light for this code. */
  lampRequested: boolean;
  classification: SrsClassification;
  urgency: SrsUrgency;
  /** What this code means for the airbag right now, in plain words. */
  meaning: string;
  causes: readonly SrsCause[];
  who: SrsWho;
  snapshot: { present: boolean; hex?: string; note: string; unread?: boolean };
  extended: { present: boolean; hex?: string; note: string; unread?: boolean };
}

export interface SrsInvestigation {
  schema: 1;
  address: 1;
  answered: boolean;
  simulated: boolean;
  urgency: SrsUrgency;
  headline: string;
  /** The honest line on what this means for the airbag right now. */
  airbagNow: string;
  lamp: SrsLamp;
  crashPlausible: boolean;
  crashReasons: string[];
  codes: SrsCode[];
  checks: SrsCheck[];
  dangers: readonly SrsDanger[];
  who: SrsWho;
  identity: SrsRead["identity"];
  others: SrsOther[];
  /** The module's 0x19 02 reply as it came. */
  rawHex: string;
  notes: string[];
}

const spaced = (raw: string): string => raw.match(/../g)?.join(" ") ?? raw;

function meaningOf(state: SrsState, lamp: boolean, f: SrsFamily, known: boolean): string {
  const now =
    state === "active"
      ? "It is failing now."
      : state === "intermittent"
        ? "It failed during this ignition cycle and is not failing now. It comes and goes."
        : state === "stored"
          ? "It is stored and is not failing now. It may be healed, or it may come and go."
          : state === "pending"
            ? "It was seen once and is not confirmed yet."
            : state === "not-completed"
              ? "The module has not re-checked this yet. That is not a pass."
              : "It is listed with nothing set. That is not a pass.";
  const lampLine = lamp ? " The module is asking for the airbag light." : "";
  const what = known ? f.airbag : "We do not know what this code means. " + f.airbag;
  return `${now}${lampLine} ${what}`;
}

/** The urgency of one code: red when the module asks for the lamp, when it is failing now, or when it is a crash record. */
function codeUrgency(state: SrsState, lamp: boolean, family: SrsFamilyId): SrsUrgency {
  if (lamp || state === "active" || family === "crash-record") return "red";
  return "yellow";
}

export interface SrsInvestigateIn {
  read: SrsRead;
  simulated: boolean;
  lamp?: SrsLamp;
}

/**
 * The investigation. Pure: the same read gives the same answer. Every code in the read comes out as a row. Nothing is dropped,
 * merged away or ranked out of sight. A code we do not know is `unknown` and carries no cause.
 */
export function investigateSrs(input: SrsInvestigateIn): SrsInvestigation {
  const { read, simulated } = input;
  const lamp = input.lamp ?? "unknown";
  const codes: SrsCode[] = read.rows.map((r) => {
    const raw = r.raw.toUpperCase();
    const classification = classifySrsCode(raw, simulated);
    const f = SRS_FAMILIES[classification.family];
    const state = srsStateOf(r.status);
    const lampRequested = (r.status & 0x80) !== 0;
    const snap = r.snapshotHex;
    const ext = r.extendedHex;
    return {
      raw,
      spaced: spaced(raw),
      status: r.status & 0xff,
      statusHex: srsStatusHex(r.status),
      bits: decodeSrsStatus(r.status),
      state,
      stateWord: SRS_STATE_WORD[state],
      lampRequested,
      classification,
      urgency: codeUrgency(state, lampRequested, f.id),
      meaning: meaningOf(state, lampRequested, f, classification.known),
      causes: f.causes,
      who: state === "active" || lampRequested ? f.whoActive : f.whoStored,
      snapshot: snap ? { present: true, hex: spaced(snap), note: "Bytes as the module sent them. The layout is the module's own and is not decoded here." } : { present: false, ...(r.snapshotUnread ? { unread: true } : {}), note: r.snapshotUnread ? "The read of the snapshot failed, so we cannot say whether the module stored one. Read again." : "This module did not store a snapshot for this code." },
      extended: ext ? { present: true, hex: spaced(ext), note: "Bytes as the module sent them. The layout is the module's own and is not decoded here." } : { present: false, ...(r.extendedUnread ? { unread: true } : {}), note: r.extendedUnread ? "The read of the extended data failed, so we cannot say whether the module stored any. Read again." : "This module did not store extended data for this code." },
    };
  });

  const crashReasons: string[] = [];
  const crashRecorded = codes.some((c) => c.classification.family === "crash-record");
  if (crashRecorded) crashReasons.push("A code says a crash was recorded or a part has gone off.");
  const activeCount = codes.filter((c) => c.state === "active").length;
  if (activeCount >= 4) crashReasons.push(`${activeCount} codes are failing at once. That can follow a crash, and it can follow a power or network fault. We cannot tell which (guess).`);
  const crashPlausible = crashReasons.length > 0;

  let urgency: SrsUrgency = "green";
  if (codes.some((c) => c.urgency === "red") || crashPlausible) urgency = "red";
  else if (codes.length > 0) urgency = "yellow";
  if (!read.answered) urgency = "red";
  else if (lamp === "on") urgency = "red";

  const lampOnCodes = codes.filter((c) => c.lampRequested).length;
  let headline: string;
  let airbagNow: string;
  if (!read.answered) {
    headline = "The airbag module did not answer";
    airbagNow = "No answer is not the same as no fault. If the airbag light is on, treat the airbag as not working. Check the battery and the connection, then read again.";
  } else if (codes.length === 0 && lamp === "on") {
    headline = "The airbag light is on and no code is readable";
    airbagNow = "The module shows no code, but you say the light is on. Treat the airbag as not working. Do not take a clean list as good news. Book a dealer or specialist.";
  } else if (codes.length === 0) {
    headline = "No airbag codes stored";
    airbagNow = lamp === "off" ? "The module lists no codes and you say the light is off. Nothing is reported now. An empty list does not prove the system is perfect: it only means nothing is stored." : "The module lists no codes. If the airbag light is on in the car, say so and read again: a light with no code is not a clean result.";
  } else if (crashPlausible) {
    headline = crashRecorded ? "A crash record is possible: do not rely on the airbag" : "Several airbag codes are failing at once: do not rely on the airbag";
    airbagNow = crashRecorded ? "The data points at a crash. Treat the airbag system as not working, and have it checked by a dealer or an airbag specialist." : "Several parts are failing together. That can be a crash, or a power or network fault. Treat the airbag system as not working until it is found, and check the battery and the other control units first.";
  } else if (lamp === "on") {
    headline = "You say the airbag light is on: treat the airbag as not working";
    airbagNow = "The light is on in the car, whatever the codes say. One or more airbags or belt tighteners may not fire. Do not rely on them until the cause is found and the light is off.";
  } else if (urgency === "red") {
    headline = lampOnCodes > 0 ? "The airbag light is requested: treat the airbag as not working" : "An airbag code is failing now: treat the airbag as not working";
    airbagNow = "The car considers this a warning. One or more airbags or belt tighteners may not fire. Do not rely on them until the cause is found and the light is off.";
  } else {
    headline = "Airbag codes are stored, but none is failing now";
    airbagNow = "The module remembers a fault that is not there at this moment. It can come back. If the airbag light is on in the car, treat the airbag as not working.";
  }
  // Said whatever else is true: a code we cannot rate is never a reassurance, and a light the owner reports is never talked down.
  if (read.answered && codes.some((c) => !c.classification.known)) airbagNow += " Some codes are not known to us, so we cannot say how serious they are. Treat the colour above as the least it can be.";
  if (read.answered && lamp === "off" && lampOnCodes > 0) airbagNow += " You said the light is off, but the module is asking for it. Believe the module.";

  const ids = new Set<string>(["read-save", "lamp-note"]);
  if (codes.length > 0 || !read.answered || lamp === "on") {
    ids.add("other-codes");
    for (const c of codes) for (const id of SRS_FAMILIES[c.classification.family].checks) ids.add(id);
    if (!read.answered || codes.length === 0) {
      ids.add("power");
      ids.add("book-specialist");
    }
    ids.add("reread");
  }
  // A crash record stops the plan: the only step is to stop. Several codes failing at once may still be a power or network fault, so the
  // plan keeps the checks that find that, after the stop step, and drops the ones that put hands on airbag plugs.
  const HANDS_ON = new Set(["look-connectors", "reseat-battery-off", "wheel-angle"]);
  if (crashPlausible && !crashRecorded) {
    ids.add("many-stop");
    ids.add("book-specialist");
    for (const h of HANDS_ON) ids.delete(h);
  }
  const ordered = crashRecorded ? ["crash-stop", "read-save", "reread"] : CHECK_ORDER.filter((id) => ids.has(id));
  const checks = ordered.map((id) => SRS_CHECKS[id] as SrsCheck);

  const who = !read.answered || (codes.length === 0 && lamp === "on") ? "dealer-or-specialist" : worstWho([...codes.map((c) => c.who), ...(crashPlausible ? (["dealer-or-specialist"] as SrsWho[]) : [])]);
  const notes = [
    "This page only reads. It does not clear, write or test anything in the airbag system, and it cannot be made to.",
    "A cleared code that comes back means the cause is still there. A code that is gone because someone cleared it is not proof of a repair.",
  ];
  if (codes.some((c) => !c.classification.known)) notes.push("Some codes are not known to us. They are shown as raw bytes with no cause. We do not guess.");
  if (!simulated && codes.some((c) => c.classification.known)) notes.push("Only the passenger seat occupancy codes are named in public sources we hold. Everything else about this car is shown as the module sent it.");

  return {
    schema: 1,
    address: 1,
    answered: read.answered,
    simulated,
    urgency,
    headline,
    airbagNow,
    lamp,
    crashPlausible,
    crashReasons,
    codes,
    checks,
    dangers: SRS_DANGERS,
    who,
    identity: read.identity,
    others: read.others,
    rawHex: read.rawHex,
    notes,
  };
}

/* ----------------------------------------------------------------- before and after */

export type SrsCodeChange = "gone" | "still-active" | "better" | "worse" | "still-stored" | "changed" | "came-back" | "new";

export interface SrsCodeDiff {
  raw: string;
  change: SrsCodeChange;
  before?: { status: number; state: SrsState };
  after?: { status: number; state: SrsState };
  /** The module's own record bytes differ. We cannot say what that means. */
  snapshotChanged: boolean;
  extendedChanged: boolean;
  line: string;
}

export type SrsVerdict = "gone" | "better" | "same" | "worse" | "mixed" | "unreadable";

export interface SrsDiff {
  verdict: SrsVerdict;
  headline: string;
  countBefore: number;
  countAfter: number;
  countChanged: boolean;
  codes: SrsCodeDiff[];
  /** Honest lines that always apply, plus those the result calls for. */
  honest: string[];
  /** Shown when a code is still stored: how the owner can have it cleared by the proper route. */
  clearRoute: readonly string[] | null;
  lampStillRequested: boolean;
  /** The module still asks for the light, or a crash record or the owner's lit light is in the newer read. Never shown as a good result. */
  warned: boolean;
}

/**
 * Before and after. `earlier` are older reads of the same car: a code that was in one of them, was absent in `before`, and is
 * present again is `came-back`, not `new`. Nothing here depends on a clear: the car dropped the code, or someone else cleared it.
 */
export function compareSrs(before: SrsInvestigation, after: SrsInvestigation, earlier: readonly SrsInvestigation[] = []): SrsDiff {
  const b = new Map(before.codes.map((c) => [c.raw, c]));
  const a = new Map(after.codes.map((c) => [c.raw, c]));
  const seenBefore = new Set(earlier.flatMap((e) => e.codes.map((c) => c.raw)));
  const rows: SrsCodeDiff[] = [];
  const rank: Record<SrsState, number> = { active: 3, intermittent: 2, stored: 1, pending: 1, "not-completed": 1, empty: 0 };
  for (const [raw, was] of b) {
    const now = a.get(raw);
    if (!now) {
      rows.push({ raw, change: "gone", before: { status: was.status, state: was.state }, snapshotChanged: false, extendedChanged: false, line: "No longer listed. Either the car dropped it, or someone cleared it. Watch the next drives." });
      continue;
    }
    // A record that could not be read on one side says nothing about a change.
    const snapshotChanged = !was.snapshot.unread && !now.snapshot.unread && (was.snapshot.hex ?? "") !== (now.snapshot.hex ?? "");
    const extendedChanged = !was.extended.unread && !now.extended.unread && (was.extended.hex ?? "") !== (now.extended.hex ?? "");
    let change: SrsCodeChange;
    let line: string;
    if (now.state === "active" && was.state === "active") (change = "still-active"), (line = "Still failing now. The cause is still there.");
    else if (now.state === "active") (change = "worse"), (line = "Failing now, and it was not before.");
    else if (was.state === "active") (change = "better"), (line = "No longer failing now, but still stored. A stored code can stay until it is cleared.");
    else if (rank[now.state] < rank[was.state]) (change = "better"), (line = "Quieter than before, still stored.");
    else if (now.status === was.status) (change = "still-stored"), (line = "Stored and unchanged. It stays until cleared, or until the car drops it.");
    else (change = "changed"), (line = "Still stored, with a different status byte.");
    if (snapshotChanged || extendedChanged) line += " The module's own record bytes changed. We cannot say what that means.";
    rows.push({ raw, change, before: { status: was.status, state: was.state }, after: { status: now.status, state: now.state }, snapshotChanged, extendedChanged, line });
  }
  for (const [raw, now] of a) {
    if (b.has(raw)) continue;
    const back = seenBefore.has(raw);
    rows.push({ raw, change: back ? "came-back" : "new", after: { status: now.status, state: now.state }, snapshotChanged: false, extendedChanged: false, line: back ? "It was gone and is back. The cause is still there." : "A code that was not in the first read." });
  }

  const countBefore = before.codes.length;
  const countAfter = after.codes.length;
  const bad = rows.some((r) => r.change === "worse" || r.change === "new" || r.change === "came-back");
  const lampStillRequested = after.codes.some((c) => c.lampRequested);
  let verdict: SrsVerdict;
  let headline: string;
  if (!after.answered) (verdict = "unreadable"), (headline = "The airbag module did not answer this time");
  else if (!before.answered) (verdict = "unreadable"), (headline = "The first read did not get an answer, so there is nothing to compare with");
  else if (countAfter === 0 && countBefore > 0) (verdict = "gone"), (headline = "The codes are no longer listed");
  else if (bad) (verdict = "worse"), (headline = "Something is worse, new or has come back");
  else if (rows.length > 0 && rows.every((r) => r.change === "gone" || r.change === "better")) (verdict = "better"), (headline = "Better: nothing is failing now, but some codes are still stored");
  else if (rows.every((r) => r.change === "still-active" || r.change === "still-stored")) (verdict = "same"), (headline = "No change");
  else (verdict = "mixed"), (headline = "Some change, not all of it good");

  // The car's own warnings outrank a tidy-looking list: a better list never reads as a good result while the module still asks for the
  // light, a crash record is there, or the owner says the light is on.
  const stillWarned = after.answered && before.answered && (lampStillRequested || after.crashPlausible || after.lamp === "on");
  if (stillWarned && (verdict === "gone" || verdict === "better")) {
    verdict = "mixed";
    headline = lampStillRequested ? "Not failing now, but the module still asks for the airbag light" : after.crashPlausible ? "The list is shorter, but the airbag still shows signs of a crash or several faults at once" : "The list is shorter, but you say the airbag light is still on";
  }
  const honest = [
    "A stored code can stay until it is cleared. That does not mean the repair failed.",
    "This product does not clear airbag codes. Gone from the list is only proof if the car dropped it itself.",
  ];
  if (verdict === "gone") honest.push("Drive several ignition cycles and read again. A cause that is still there brings the code back.");
  if (lampStillRequested) honest.push("The module still asks for the airbag light. Treat the airbag as not working until the light is off.");
  if (after.lamp === "on" && !lampStillRequested) honest.push("You say the airbag light is on. Treat the airbag as not working until it is off, whatever the list says.");
  if (before.crashPlausible || after.crashPlausible) honest.push("A crash record is not repaired by this kind of check. Have a dealer or specialist look.");
  if (verdict === "unreadable") honest.push("No answer is not the same as a clean list.");
  const stored = after.codes.some((c) => c.state !== "active");
  // The way to a proper clear is only shown when the list is quiet. With the light still requested, a crash record, or a fault that is
  // still failing, the cause comes first and a clear would only hide it for a while.
  const quiet = !lampStillRequested && !before.crashPlausible && !after.crashPlausible && !after.codes.some((c) => c.state === "active") && after.lamp !== "on";
  return { verdict, headline, countBefore, countAfter, countChanged: countBefore !== countAfter, codes: rows, honest, clearRoute: stored && verdict !== "worse" && verdict !== "unreadable" && quiet ? SRS_CLEAR_ROUTE : null, lampStillRequested, warned: stillWarned || (after.answered && after.urgency === "red") };
}

/* ----------------------------------------------------------------- the saved snapshot */

export const SRS_LABELS = ["first read", "before repair", "after repair", "re-check"] as const;
export type SrsLabel = (typeof SRS_LABELS)[number];

/** What goes in the vault for each saved read. The vault adds its own time and hash. */
export interface SrsSnapshot {
  schema: 1;
  kind: "srs-snapshot";
  label: SrsLabel;
  takenAt: string;
  adapter: string;
  investigation: SrsInvestigation;
}

const STATES: readonly string[] = ["active", "intermittent", "stored", "pending", "not-completed", "empty"];
const FAMILIES: readonly string[] = Object.keys(SRS_FAMILIES);
const isSrsCode = (c: unknown): boolean => {
  const o = c as Partial<SrsCode> | null;
  return typeof o === "object" && o !== null && typeof o.raw === "string" && /^[0-9A-F]{6}$/.test(o.raw) && typeof o.status === "number" && Number.isInteger(o.status) && o.status >= 0 && o.status <= 0xff && typeof o.state === "string" && STATES.includes(o.state) && typeof o.lampRequested === "boolean" && typeof o.classification === "object" && o.classification !== null && typeof o.classification.family === "string" && FAMILIES.includes(o.classification.family) && typeof o.snapshot === "object" && o.snapshot !== null && typeof o.extended === "object" && o.extended !== null;
};

/**
 * A saved read must have the whole shape of an investigation before it may be compared with. A file that is only roughly right is
 * not trusted: it is left out of the comparison, and the history still lists it.
 */
export const isSrsSnapshot = (v: unknown): v is SrsSnapshot => {
  const o = v as Partial<SrsSnapshot> | null;
  if (typeof o !== "object" || o === null || o.schema !== 1 || o.kind !== "srs-snapshot" || typeof o.takenAt !== "string" || typeof o.label !== "string" || !(SRS_LABELS as readonly string[]).includes(o.label) || typeof o.adapter !== "string") return false;
  const i = o.investigation as Partial<SrsInvestigation> | null | undefined;
  return typeof i === "object" && i !== null && i.schema === 1 && typeof i.answered === "boolean" && typeof i.simulated === "boolean" && typeof i.crashPlausible === "boolean" && (i.urgency === "red" || i.urgency === "yellow" || i.urgency === "green") && typeof i.headline === "string" && (i.lamp === "on" || i.lamp === "off" || i.lamp === "unknown") && Array.isArray(i.codes) && i.codes.length <= 512 && i.codes.every(isSrsCode);
};

/* ----------------------------------------------------------------- the owner's checklist */

export interface SrsChecklistItem {
  id: string;
  done: boolean;
  note?: string;
}

/* ----------------------------------------------------------------- the report */

export interface SrsReportOpts {
  vin?: string;
  takenAt?: string;
  label?: string;
  diff?: SrsDiff | undefined;
  done?: readonly string[];
}

/**
 * The plain-text report. Every airbag row is in it, whatever its state or family. It is written to be taken to a dealer.
 */
export function srsReportText(inv: SrsInvestigation, o: SrsReportOpts = {}): string {
  const L: string[] = [];
  L.push("AIRBAG (SRS) FAULT REPORT");
  L.push(`Car: ${o.vin || "unknown"}${inv.simulated ? "  (simulated car)" : ""}`);
  L.push(`Read: ${o.takenAt ?? "time not recorded"}${o.label ? `  (${o.label})` : ""}`);
  L.push("Read only. This report was made without clearing or changing anything.");
  L.push("");
  L.push(`Result: ${inv.urgency.toUpperCase()}  ${inv.headline}`);
  L.push(inv.airbagNow);
  if (inv.crashReasons.length) for (const r of inv.crashReasons) L.push(`Crash note: ${r}`);
  L.push(`Airbag light, as you told us: ${inv.lamp}`);
  L.push("");
  L.push(`AIRBAG CODES (${inv.codes.length})`);
  if (!inv.answered) L.push("The airbag module did not answer. That is not the same as no codes.");
  else if (inv.codes.length === 0) L.push("None stored.");
  for (const c of inv.codes) {
    L.push(`${c.spaced}  status ${c.statusHex}  ${c.stateWord}${c.lampRequested ? "  LIGHT REQUESTED" : ""}  [${c.urgency}]`);
    L.push(`  ${c.classification.known ? c.classification.title : "Unknown code. Raw bytes only."}  (${c.classification.confidence})`);
    L.push(`  ${c.meaning}`);
    L.push(`  Set bits: ${c.bits.filter((b) => b.set).map((b) => b.name).join(", ") || "none"}`);
    L.push(`  Snapshot: ${c.snapshot.present ? c.snapshot.hex : c.snapshot.note}`);
    L.push(`  Extended: ${c.extended.present ? c.extended.hex : c.extended.note}`);
    if (c.causes.length) L.push(`  Usual causes: ${c.causes.map((x) => `${x.text} [${x.evidence}]`).join("; ")}`);
  }
  if (inv.identity.length) {
    L.push("");
    L.push("MODULE");
    for (const i of inv.identity) L.push(`${i.name}: ${i.text || i.hex}`);
  }
  const noisy = inv.others.filter((x) => x.count > 0 || !x.answered);
  if (inv.others.length) {
    L.push("");
    L.push(`OTHER CONTROL UNITS: ${inv.others.length} read, ${noisy.filter((x) => x.count > 0).length} with codes, ${noisy.filter((x) => !x.answered).length} silent`);
    for (const x of noisy) L.push(`  0x${x.address.toString(16).toUpperCase().padStart(2, "0")}  ${x.answered ? `${x.count} code${x.count === 1 ? "" : "s"}, ${x.active} failing now` : "did not answer"}`);
  }
  L.push("");
  L.push(`WHO SHOULD DO THE WORK: ${SRS_WHO_WORD[inv.who]}`);
  L.push("");
  L.push("WHAT TO CHECK, IN ORDER");
  inv.checks.forEach((c, i) => L.push(`${i + 1}. [${o.done?.includes(c.id) ? "x" : " "}] ${c.title}  (${c.evidence})`));
  L.push("");
  L.push("BEFORE YOU TOUCH ANYTHING");
  for (const d of inv.dangers) L.push(`- ${d.text}`);
  if (o.diff) {
    L.push("");
    L.push(`BEFORE AND AFTER: ${o.diff.headline}`);
    L.push(`Codes before ${o.diff.countBefore}, after ${o.diff.countAfter}${o.diff.countChanged ? " (changed)" : ""}`);
    for (const d of o.diff.codes) L.push(`${d.raw.match(/../g)?.join(" ") ?? d.raw}  ${d.change}  ${d.line}`);
    for (const h of o.diff.honest) L.push(`- ${h}`);
    if (o.diff.clearRoute) {
      L.push("");
      L.push("IF A CODE STAYS STORED AFTER THE REPAIR");
      for (const r of o.diff.clearRoute) L.push(`- ${r}`);
    }
  }
  L.push("");
  for (const n of inv.notes) L.push(n);
  return L.join("\n");
}

/* ----------------------------------------------------------------- what the desktop returns */

export interface SrsSavedMeta {
  id: string;
  seq: number;
  label: SrsLabel;
  takenAt: string;
  created: string;
}

export interface SrsHistoryItem extends SrsSavedMeta {
  ok: boolean;
  urgency?: SrsUrgency;
  headline?: string;
  codeCount?: number;
  problem?: string;
}

export interface SrsReply {
  vin: string;
  takenAt: string;
  investigation: SrsInvestigation;
  /** Present when the read was saved. */
  saved?: SrsSavedMeta;
  /** Present when saving failed. The read itself is still shown. */
  saveError?: string;
  /** The saved read this one was compared with, and the comparison. */
  against?: SrsSavedMeta;
  diff?: SrsDiff;
}
