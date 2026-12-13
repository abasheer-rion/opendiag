// Things F30 owners commonly ask to have coded, in our own words. A wish list, not a promise:
// none can be changed here, no bytes or addresses are known to us, and not every car has each one.
import type { Feature } from "./catalogue.ts";

type Row = [name: string, does: string, legal?: string];

const ROAD = "Road rules on lights vary. Check yours.";
const WATCH = "Watch for trapped people, pets or obstacles.";
const EYES = "Keep your eyes on the road.";

const LISTS: Record<Extract<Feature["group"], "lighting" | "comfort" | "locking" | "cluster" | "idrive">, Row[]> = {
  lighting: [
    ["Follow-me-home time", "How long headlights stay on after you leave."],
    ["Fog lamps with high beam", "Keeps front fog lamps on when high beam is used.", ROAD],
    ["Cornering lights", "Lights the side you are turning towards at low speed.", ROAD],
    ["Tail lamps with daytime lights", "Rear lamps come on with the daytime lights.", ROAD],
    ["Front fogs as daytime lights", "Uses the fog lamps in daylight.", ROAD],
    ["Indicators as daytime lights", "How the amber lamps behave in daylight.", ROAD],
    ["Parking lights brightness", "Brightness of the small front lights.", ROAD],
    ["Interior light fade", "How softly cabin lights come on and off."],
    ["Footwell light level", "Brightness of the lights by your feet."],
    ["Ambient light brightness", "Brightness of the cabin strip lighting."],
    ["Door handle lights", "When the handle lamps light up."],
    ["Puddle lamp time", "How long the ground lights stay on."],
    ["Lights on unlock in daylight", "Whether welcome lights also run by day."],
    ["Headlight washer interval", "How often washers clean the headlamps."],
    ["Automatic headlight sensitivity", "How dark it gets before the lights come on.", ROAD],
    ["Rain-triggered headlights", "Lights come on when the wipers run."],
    ["Third brake light behaviour", "How the high-mounted lamp works.", ROAD],
    ["Hazards when reversing", "Flashes indicators in reverse.", ROAD],
  ],
  comfort: [
    ["Close windows with mirror fold", "Folding and closing from one button press.", WATCH],
    ["Open windows from the door key", "Hold the key in the lock to open or close.", WATCH],
    ["Windows work after ignition off", "Keeps windows and roof working longer.", WATCH],
    ["One-touch rear windows", "A single tap opens or closes the back windows.", WATCH],
    ["Sunroof one-touch close", "A single tap closes the sunroof.", WATCH],
    ["Close sunroof in rain", "Closes when rain is sensed and the car is parked.", WATCH],
    ["Mirrors fold on locking", "Folds without holding the button."],
    ["Mirrors unfold with ignition", "Unfolds when you start the car."],
    ["Mirror tilt angle", "How far the mirror dips in reverse."],
    ["Heated seat memory", "Restores the seat heat level after a restart."],
    ["Heated wheel memory", "Restores the wheel heater after a restart."],
    ["Seat easy entry", "Moves the seat back when you get out.", WATCH],
    ["Climate memory per key", "Which settings follow each key."],
    ["Recirculation memory", "Remembers the fresh-air choice."],
    ["Air conditioning default", "Whether cooling starts on or off."],
    ["Rear wiper in reverse", "Wipes the back window when reversing in rain."],
    ["Wipe after washing", "One extra wipe after the washers."],
    ["Tailgate from remote", "What the boot button on the key does.", WATCH],
    ["Boot close from inside", "Lets the cabin switch close a powered boot.", WATCH],
    ["Parking sensor volume", "Loudness of the parking beeps."],
    ["Parking sensors with handbrake", "When the sensors wake up."],
    ["Reversing camera stays on", "How long the picture stays after reverse.", EYES],
  ],
  locking: [
    ["Lock when driving off", "Doors lock above a low speed."],
    ["Unlock when parked", "Doors unlock when you switch off or stop."],
    ["Unlock driver door first", "One press opens one door, two open all."],
    ["Confirmation beep on lock", "A sound when the car locks."],
    ["Confirmation beep on unlock", "A sound when the car unlocks."],
    ["Relock timer", "Locks again if no door is opened."],
    ["Comfort access on rear doors", "Which handles respond to the key in your pocket."],
    ["Fuel flap locking", "When the flap locks with the car."],
    ["Boot stays locked", "What unlocking does to the boot."],
    ["Walk-away locking", "Locks when the key leaves, where fitted."],
  ],
  cluster: [
    ["Sport displays", "Power and torque on the instrument panel.", EYES],
    ["Gear indicator", "Shows the gear in the automatic."],
    ["Shift point lights", "A prompt for when to change gear.", EYES],
    ["Speed limit display", "Shows the limit read by camera, where fitted."],
    ["Speed warning memory", "Keeps your chosen speed chime."],
    ["Outside temperature warning", "The ice warning sound and message."],
    ["Fuel range display", "How low the range reading goes."],
    ["Fuel use units", "Which units consumption is shown in."],
    ["Clock format", "12 or 24 hour."],
    ["Needle sweep", "Dials sweep when you start."],
    ["Start-up logo style", "The picture shown on the panel at start."],
    ["Door open picture", "Which warning picture is shown."],
    ["Oil temperature readout", "Adds oil temperature where the panel allows."],
    ["Lap timer", "A stopwatch on the display.", EYES],
    ["Head-up display content", "What the windscreen display shows.", EYES],
    ["Eco tips", "Turns driving-economy prompts on or off."],
  ],
  idrive: [
    ["Video from USB while parked", "Plays films only when stopped."],
    ["Full-screen CarPlay", "Uses the whole screen, on head units that allow it."],
    ["Start-up screen picture", "The logo shown while the screen starts."],
    ["M style screens", "A different colour theme and logo."],
    ["Option menus", "Which car settings appear in the menus."],
    ["Phone list sorting", "How contacts are ordered."],
    ["Text message reading", "Whether messages are read out."],
    ["Navigation entry while moving", "Typing an address on the move.", EYES],
    ["Speed camera warnings", "Alerts where the maps provide them.", "Illegal in some countries."],
    ["Radio station logos", "Logos beside station names."],
    ["Radio traffic text", "Extra traffic information on screen."],
    ["Startup volume limit", "Caps how loud audio starts."],
    ["Reverse audio dip", "How much music quietens when reversing."],
    ["Parking tone balance", "Where the parking beeps come from."],
    ["Bluetooth audio extras", "Cover art and track details."],
    ["Voice control options", "Which voice features are offered."],
    ["Screen off button", "Adds a way to darken the screen."],
    ["Engine gauges page", "Live readings on the centre screen.", EYES],
  ],
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const PLANNED: readonly Feature[] = (Object.keys(LISTS) as (keyof typeof LISTS)[]).flatMap((group) =>
  LISTS[group].map(([name, does, legal]): Feature => ({ id: `want-${slug(name)}`, group, name, does, status: "later", fit: "Depends on your car. Unverified.", ...(legal ? { legal } : {}) })),
);
