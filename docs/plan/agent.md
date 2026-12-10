# Agent design: read now, propose later

Status: the read-only tools are built (`packages/core/src/agent-tools.ts`). No model is connected, no service is opened, and nothing in this page about changes is implemented.

## What a model can do today

| Tool | What it does | Sends to the car |
|---|---|---|
| `connection_status` | Link state and counters | nothing |
| `run_doctor` | Connection checks | discovery, one read, a few pings |
| `vehicle_info` | Maker and model year, VIN redacted | one read, on refresh |
| `list_modules` | Modules that answered a scan | a full scan, on refresh |
| `read_faults` | Fault codes of one module | one read, on refresh |
| `read_live` | Plain engine gauges | one read per value, on refresh |
| `explain_fault` | Our offline meaning of a code | nothing |
| `snapshot_summary` | Everything in memory with ages | nothing |

Rules:

- Every tool has a JSON Schema. Unknown arguments are refused.
- Answers come from memory with their age. The car is asked only with `refresh`, and a refresh that comes too soon is answered from memory.
- A module other than the engine can be read only after it answered a scan. There is no identifier or address sweep.
- The VIN and network addresses are removed from every result.
- There is no write, clear, coding, routine, reset or raw-bytes tool.
- Not verified on a car.

The Mac app does not hand these tools to anything yet.

## Changes: proposals only (not built)

A model never executes a change. The most it may ever produce is a proposal, which is data:

```ts
interface Proposal {
  id: string;
  createdAt: string;
  vehicle: string;        // salted fingerprint, never the VIN
  module: number;
  change: string;         // one pack option and its new value, never raw bytes
  currentValue: string;
  reason: string;
  risk: "green" | "amber" | "red";
  expiresAt: string;
}
```

To go further it needs all of this:

1. A separate approval by a person, in the app's own screen, showing the diff. A model cannot create, fill in or click the approval. Chat text saying "approved" counts for nothing.
2. The existing guarded lab path (`packages/lab`): bench module only, verified backup, identity and power checks, journal, verify after write, rollback.
3. A re-check that the car and the current value still match the proposal. If not, it is void.

The agent layer must not import the lab package or the clearing client. Owner decision 2 stands: no write runs on a real car.

Blocked options cannot be proposed at all. See [SAFETY.md](../../SAFETY.md).

## Tuning advice

- Advisory text only: what the data shows, likely causes, what to check or ask a professional.
- It never becomes a proposal. No maps, no calibration files, no flashing.
- It says what it is based on, how old the data is, and how sure it is.

## No emissions defeat

No feature removes, disables or hides emissions equipment or its faults. That covers particulate filter, EGR, SCR/AdBlue, catalyst and oxygen sensor deletes, readiness spoofing and fault suppression. The agent refuses these and offers diagnosis and repair advice instead.

## Open questions

- Where a model would run, and what it may be sent. Needs an owner decision before any network call.
- Whether the redaction of free text is enough for module-supplied strings.
