// Ramps read from the environment so the same script serves a quick check and a long run.
// VUS = peak users, RAMP = seconds to climb, HOLD = seconds at the top.
export const num = (name, def) => (__ENV[name] !== undefined ? Number(__ENV[name]) : def);
export function rampStages(peakDefault, rampDefault, holdDefault) {
  const peak = num("VUS", peakDefault);
  const ramp = num("RAMP", rampDefault);
  const hold = num("HOLD", holdDefault);
  return [
    { duration: `${ramp}s`, target: peak },
    { duration: `${hold}s`, target: peak },
    { duration: `${Math.max(1, Math.round(ramp / 4))}s`, target: 0 },
  ];
}
export const LOCAL_THRESHOLDS = {
  http_req_failed: ["rate<0.01"],
  http_req_duration: ["p(95)<800"],
  journey_ok: ["rate>0.99"],
};
