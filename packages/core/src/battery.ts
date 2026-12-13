/**
 * Rough health of a 12 V car battery from one voltage. General lead-acid and AGM figures, not any
 * maker's specification, and no substitute for a load test. A lithium battery reads differently.
 */
export type BatteryHealth = "good" | "watch" | "bad";

export const BATTERY_WORD: Record<BatteryHealth, string> = { good: "Healthy", watch: "Getting there", bad: "Failing or faulty" };

/** `min` and `max` are the healthy band. Past `lowest` or `highest` is the red one. */
export const BATTERY_LIMITS = {
  off: { label: "Engine off, rested", min: 12.4, max: 13, lowest: 12, highest: 15.3 },
  // BMWs pause charging now and then, so a running car can dip towards resting voltage.
  running: { label: "Engine running", min: 13.2, max: 15, lowest: 12.2, highest: 15.3 },
} as const;

export function batteryHealth(volts: number, running: boolean): BatteryHealth {
  const l = BATTERY_LIMITS[running ? "running" : "off"];
  if (volts < l.lowest || volts > l.highest) return "bad";
  // A rested battery just off charge reads high for a while: that is not a fault.
  return volts >= l.min && (!running || volts <= l.max) ? "good" : "watch";
}
