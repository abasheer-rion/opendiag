# Load tests: how to run them

Plain version: `pnpm loadtest:local` starts two small servers on this Mac (the built website, and a stand-in for the account service), runs the k6 tests against them, and writes the numbers to `scripts/loadtest/results/` (ignored by git). It never touches the internet. What the numbers mean is in [capacity.md](capacity.md).

## Run

| Command | What it does | Time |
|---|---|---|
| `pnpm loadtest:local` | Quick profile: every test, peak 100 to 400 users | about 7 min |
| `pnpm loadtest:local --full` | Longer ramps, peaks 300 to 1000 users | about 15 min |
| `pnpm loadtest:local --only faults` | One test (faults, browse, account, mixed, spike, breakpoint-static, breakpoint-api, soak) | 1 to 3 min |
| `pnpm loadtest:local --soak 1800` | Adds a soak test of 1800 seconds | plus 30 min |
| `pnpm loadtest:local --build` | Rebuilds the site first (otherwise uses `packages/site/dist`) | plus 10 s |

k6 is the one already installed (`/opt/homebrew/bin/k6`). Nothing to install. Run long jobs in the background to a file (`pnpm loadtest:local > /tmp/x.log 2>&1 &`): this Mac can stall under load, and k6 plus both servers compete for the same 11 cores.

## The tests (`scripts/loadtest/`)

| File | What it does | Stops by itself when |
|---|---|---|
| `browse.js` | Visitor: home, downloads, blog, support, version check, web app with all its files. 35 percent are returning visitors who already hold the files | p95 over 800 ms, failures over 1 percent |
| `account.js` | Sign up, sign in, save two cars, read back, check that a second account sees nothing of the first, cannot forge an owner, cannot delete, and that the key is required; sign out; delete the account | any journey step fails, or a row-level-security check fails |
| `mixed.js` | A day: 80 percent read the site, 12 percent open the web app, 3 percent sign up, 5 percent sign in again | same thresholds, plus rls and retry success |
| `spike.js` | Quiet site, then 40 times the users in 5 seconds, held 30 s, then back | same thresholds |
| `soak.js` | Steady load, 5 minutes by default (`SOAK=3600` for an hour) | same thresholds. Memory of both servers is printed per run |
| `breakpoint.js` | Arrivals per second climb until answers slow or fail (`BP_TARGET=static` or `api`) | p95 over `BP_P95` (1000 ms) or errors over 5 percent. It aborts there and the summary shows how far it got |
| `faults.js` | Every kind of failure sent on purpose: 408, 429, 500, 502, 503, 504, connection reset, a maintenance page where data was expected, an empty answer, an expired login, 400 to 405, 409, 422, 501, 505, a broken body, and 30 sign-ups from one address | any answer put in the wrong class, a transient fault not retried to success, a permanent fault retried, or fewer than 90 runs finished (a dead mock cannot pass) |
| `live-static.js` | The owner-approved live test. Refuses to start without the owner's yes. See [capacity.md](capacity.md) | see there |

Shared pieces are in `scripts/loadtest/lib/`: `target.js` (where a test may point), `resilient.js` (classify and retry), `journeys.js` (what a user does), `report.js` (JSON summary).

## Retry and error rules the tests use

Every call goes through one function (`call` in `lib/resilient.js`) which names what went wrong and acts on the name:

| Class | Examples | Action |
|---|---|---|
| network | reset, timeout, refused | retry with growing, randomised waits (up to 4 tries). A create that may have been applied is only retried if it carries a client-made id, so a repeat comes back 409 and counts as done |
| ratelimited | 429, 425 | wait as `Retry-After` says (capped at 3 s in tests), retry |
| transient | 408, 500, 502, 503, 504, a web page where JSON was expected, an empty 200 | retry |
| token | 401 with "JWT expired" | refresh the session once, retry once |
| conflict | 409 | not an error for a repeated create |
| rejected | 400, 401, 403, 404, 405, 422 | our request is wrong or not allowed: tried once, never hammered |
| unsupported | 501, 505 and above | tried once |

Counters in the JSON summary: `op_retries`, `op_gave_up`, `op_errors_by_class` (tagged by class and status), `op_attempts_per_call`, `op_call_ok`.

The website's own account code (`packages/site/src/coder/account/`) does not retry or classify yet: it shows the library's error as it comes. The retry rules above are what the tests expect a client to do, and what to port if the owner wants the app to behave the same way. That is a separate change.

## Settings

Environment values, read by the scripts: `VUS` (peak users), `RAMP`, `HOLD` (seconds), `THINK_SCALE` (1 is real reading time, 0.3 is faster), `SPIKE`, `SOAK`, `BP_TARGET`, `BP_RAMP`, `BP_MAX_RATE`, `BP_P95`, `MAX_ATTEMPTS`, `BACKOFF_MS`, `SHARED_IP`. Output folder: `LOADTEST_OUT`.

The mock reads `MOCK_RATELIMIT` (on or off), `MOCK_EMAIL_CONFIRM` (on makes sign-up send a confirmation email, capped at 2 an hour like the built-in sender), `MOCK_LATENCY_MS`, `MOCK_FAULT_RATE` (random 5xx on any call), and per call the headers `x-mock-fault` (`503`, `503*2` for the first two calls with the same `x-mock-fault-key`, `reset`, `slow`, `html`, `empty`, `expired`) and `x-mock-ip` (so one machine can act as many addresses). Its counters are at `/__mock/stats`.

## Safety of the tests themselves

- Every script calls `checkTargets` first. Anything that is not `127.0.0.1`, `localhost` or `[::1]` is refused. A breakpoint run that stops before it has climbed (for example because the server is down) counts as a failure. The account service is never allowed to be anything but local.
- The one exception is `live-static.js`, for the static site only, and only with both `LIVE_OK=owner-approved` and `LIVE_CONFIRM=opendiag.endyland.com`, and a BASE_URL naming that host. It is for the owner to run by hand, for one approved run. It does nothing else.
- Test data is `@example.test` addresses and made-up names. The mock makes a new signing secret each time it starts and accepts a fixed fake key (`mock_anon_local`). No real key is in any script.
- The mock and the static server are on the reviewed list in `docs/safety/static-scan.json` (network import, environment reads) with reasons. They listen on 127.0.0.1 only and have no path to a car or an adapter.

## Why there is no CI job

- The numbers depend on the machine. A shared CI runner is slower, noisier and different each time, so a threshold would fail at random or be set so loose it proves nothing.
- It would burn CI minutes on every pull request for a result nobody can compare.
- The tests do not guard a safety rule, so skipping them cannot let a change through that should not pass.
- What CI does cover: the scripts are scanned by `pnpm safety` like every other file under `scripts/`.
- If the owner wants a regression guard later: run `pnpm loadtest:local --only faults` (it is about 1 minute, checks behaviour not speed, and passes or fails the same on any machine). That one could be added to `nightly.yml`.
