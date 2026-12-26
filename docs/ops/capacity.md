# How many users can OpenDiag carry

Short answer, with the caveats below it: the website itself has no stated ceiling and is not the first thing to give out. Accounts are. On the free Supabase plan the first walls are sign-up emails, a pause after 7 quiet days, and 50,000 monthly users (egress runs out at about the same point). Nothing here was measured on the real services. The real-service part is a model from published limits, dated 2026-12-26. The measured part is local and is a ceiling for the test machine, not a forecast.

Run the tests: [loadtest.md](loadtest.md).

## 1. What serves users

| Part | Where | Who pays when it is busy |
|---|---|---|
| Website and web app (static files, about 190 files, 10 MB, 345 KB compressed for a first visit to every page) | Cloudflare Pages, `opendiag.endyland.com` | Cloudflare, free plan |
| Accounts (optional): sign up, sign in, saved cars | Supabase project `rnrcofhoofhwiiqjqver`: auth, plus a `vehicles` table with row-level security, 20 cars per account | Supabase, free plan today (assumed) |
| Mac app download, 119 MB zip | GitHub release assets | GitHub |
| Visit counts | Cloudflare Web Analytics beacon | Cloudflare |
| Pro (the Mac app) | The user's own Mac | Nobody. Not part of capacity |

Nothing else serves users. The web app talks to the car in the browser, and scans stay on the visitor's machine.

## 2. Capacity model (published limits)

Sources, all read 2026-12-26: [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/), [Pages pricing](https://developers.cloudflare.com/pages/functions/pricing/), [R2 pricing](https://developers.cloudflare.com/r2/pricing/), [Web Analytics FAQ](https://developers.cloudflare.com/web-analytics/faq/), [Supabase billing quotas](https://supabase.com/docs/guides/platform/billing-on-supabase), [auth rate limits](https://supabase.com/docs/guides/auth/rate-limits), [compute sizes](https://supabase.com/docs/guides/platform/compute-and-disk), [free-plan pausing](https://supabase.com/docs/guides/platform/free-plan-pausing), [going to production](https://supabase.com/docs/guides/platform/going-into-prod), [GitHub releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases). Limits change: check the page before acting on a number.

### Website (Cloudflare Pages)

| Limit | Published value | Us |
|---|---|---|
| Requests and bandwidth for static files | "free and unlimited" on free and paid plans | no cap to hit |
| Files per site | 20,000 (free) | 190 |
| Largest file | 25 MiB | largest is 0.56 MB, so the 119 MB zip cannot live here |
| Builds a month | 500 (free) | far below |
| Concurrent requests | not published | unknown |

Weight of a visit (measured from the build, compressed): first visit to the home page 154 KB, to the web app 327 KB, the whole first journey 345 KB. A returning visitor holds the files for a year (`/assets/*` is cached immutable), so asks only for the page, about 1 KB. Measured average over the test mix (65 percent first-time, 35 percent returning): 235 KB a visit.

- Carried: no stated ceiling. At 1,000,000 visits a month the transfer is about 235 GB, which costs nothing on this plan as published.
- Assumptions: Cloudflare's wider fair-use terms are not repeated on those pages and were not re-read here. Pages with Functions would count against the Workers free quota (100,000 requests a day), but this site has no Functions.
- First bottleneck: not here.

### Accounts (Supabase, free plan assumed)

| Limit | Free | Pro |
|---|---|---|
| Monthly active users | 50,000 | 100,000, then $0.00325 each |
| Database size | 500 MB | 8 GB, then $0.125 per GB |
| Egress | 5 GB | 250 GB, then $0.09 per GB |
| Compute | Nano (shared, up to 0.5 GB, 60 direct connections, 200 pooler clients) | Micro and up (Micro: 1 GB, 60 and 200; Small: 90 and 400; Medium: 120 and 600) |
| Inactivity | project paused after about a week of low activity | cannot be paused |
| Price | $0 | $25 a month (from the pricing page, not re-read today) |

Auth rate limits (defaults, configurable in the dashboard):

| Limit | Default |
|---|---|
| Emails sent by auth, whole project | 2 an hour with the built-in sender, on every plan. With your own SMTP sender it can be raised |
| Sign-ups, magic links, password recovery, per address | 30 per 5 minutes |
| Password sign-ins and token refreshes, per address | 150 per 5 minutes |
| Verify links, per address | 30 per 5 minutes |
| One email to one person | once a minute |

The going-to-production page shows different per-hour numbers for some of these (for example 360 verifies an hour). The two pages disagree. This model uses the rate-limits page.

Per user, assumed (the real figures are not measured):
- A row in `vehicles` is about 0.3 KB with its index. An auth user with sessions is about 2 KB. An account with 2 cars is about 3 KB, so 500 MB holds well over 100,000 accounts. A full account (20 cars) is about 8 KB. The database size is not the wall.
- Traffic per active user a month: 8 sessions, each with a sign-in (about 2 KB), 2 token refreshes (about 1.5 KB each) and 5 reads (about 1 KB each) is about 84 KB. 50,000 such users is about 4.2 GB, against 5 GB of free egress. Egress and the 50,000 MAU limit arrive together.

Carried, by limit:

| Limit | Users it carries | What happens past it |
|---|---|---|
| Sign-up emails (if confirmation email is on and the sender allows 30 an hour, which is an assumption to check in the dashboard) | 30 new accounts an hour, 720 a day | New sign-ups get 429 "email rate limit exceeded". At the built-in 2 an hour it is 48 a day |
| Sign-ups from one address | 30 per 5 minutes, so one office or school can add 360 an hour | 429 for everyone behind that address |
| Free project pause | needs a few requests a day | the whole account service goes dark until someone un-pauses it |
| Egress | about 60,000 active users a month at the assumed traffic | blocked or billed, depending on the plan's spend cap |
| MAU | 50,000 (free), 100,000 (Pro) | restricted or billed |
| Compute (Nano, shared CPU) | not published. Assumed 20 password sign-ins a second (password hashing is the expensive step), which is 1,200 a minute, and a few hundred simple reads a second | slow answers, then errors. Measure it on a test project, do not trust this number |
| Connections | each request holds one only for the length of its query (about 10 ms is assumed). 60 direct connections is about 6,000 a second on paper. The shared CPU is the limit well before that | queueing |

- Concurrent accounts carried: about 6,000 signed-in people making one call every 30 seconds at the assumed 200 calls a second. This is the weakest number in this document.
- First bottleneck: sign-up emails, then the pause on a quiet free project, then compute during a launch burst, then MAU and egress together at about 50,000.

### Mac app download (GitHub releases)

- Published: up to 1,000 files per release, each under 2 GiB, "no limit on the total size of a release, nor bandwidth usage".
- Our file is 119 MB. 1,000 downloads a month is 119 GB. 10,000 is 1.19 TB.
- Carried: no stated ceiling. Assumption: heavy automated use can still be throttled or flagged under GitHub's acceptable-use rules, which are not on that page. The plan is not to find out.
- If it is ever a problem: Cloudflare R2 has free egress. 119 MB is 0.12 GB of the 10 GB free storage, and each download is one read out of 10 million free a month. That is about $0 up to millions of downloads. Moving it is a reviewed change, because the Pro updater reads release addresses (`packages/desktop/src/pro/update.ts`, on the reviewed list).

### Visit counts (Web Analytics)

No page-view cap is stated. Data is not sampled on the way in, and is kept in full for 7 days, then summarised. Nothing to plan for.

### Cost cliffs, in the order a growing site meets them

1. Free Supabase project pauses after a quiet week. Fix: a few requests a day (a free ping is a workaround, not a plan), or Pro.
2. Sign-up email: 2 an hour on the built-in sender. Fix: own SMTP sender (the setup notes in `supabase/README.md` already ask for it), and raise the limit to match what the sender allows.
3. About 50,000 MAU or 5 GB egress: Pro at $25 a month. At 150,000 MAU: $25 plus 50,000 x $0.00325 = $187.50 a month, plus egress over 250 GB at $0.09 per GB.
4. Compute: Nano to Small and up costs more. Prices are on the pricing page.
5. The website and the zip have no cliff on the published terms.

### What to do, in order

1. Check the sign-up email limit and sender in the Supabase dashboard (Authentication, Rate Limits). This decides how many people can join in a day. No code change.
2. Turn on a CAPTCHA for sign-up (Supabase supports it on sign-up, sign-in and password reset; Cloudflare Turnstile is a supported provider per its auth guide, not re-read today). It stops a script from burning the email allowance. The web page needs the Turnstile script allowed in its content security policy (`packages/site/public/_headers`), which is a site change.
3. Decide on Pro before a launch day, not after (no pausing, more room).
4. Put retry and error classes in the web app's account calls ([loadtest.md](loadtest.md), "Retry and error rules"), so a 429 or 503 from the service shows "try again in a minute" and retries, not a raw error.
5. Make creates repeatable: the table already allows a client-made `id`, so a retried save comes back 409 and counts as saved.
6. Keep the zip on GitHub. Move it to R2 only if GitHub starts refusing or slowing downloads.
7. Cache: nothing to add. HTML revalidates, assets are immutable, `version.json` is never cached.

## 3. What was measured here (local)

Machine: Apple M3 Pro, 11 cores, 18 GB, macOS (Darwin 27.3), Node v26.5.0, k6 v2.3.0. k6, the static server and the mock all ran on this one machine, so they fought for the same cores. The test servers are one Node process each. Site build: commit a9ad6d9 plus this branch. A "user" in the table is one virtual user (VU) repeatedly doing the journey with shortened reading pauses (about 2 seconds a visit); a real reader pauses longer, so a VU is busier than a real person.

| Test | Peak VUs | Requests per second | p95 answer | Failed | Notes |
|---|---|---|---|---|---|
| faults (18 failure kinds, shared address, random 5xx) | 25 | 82 | 7 ms | by design | 1,260 of 1,260 checks passed. 1,258 retries. 270 calls gave up: exactly the 9 permanent kinds (400, 401, 403, 404, 405, 409, 422, 501, 505) times 30 rounds, each tried once. Transient ones retried until they cleared (3 tries) |
| browse | 100 | 696 | 1.8 ms | 0 | 2,724 visits, 235 KB per visit, server memory 78 MB |
| account (against the mock) | 50 | 573 | 6.6 ms (p99 10.9) | 0 | 1,904 full journeys. Row-level-security checks held on every one |
| mixed (80 / 12 / 3 / 5) | 200 | 1,327 | 4.8 ms | 0 | 6,023 journeys, all thresholds met |
| spike (10 to 400 in 5 s) | 400 | 1,346 | 1.8 ms | 0 | 7,630 visits, 1.8 GB moved, nothing failed |
| breakpoint, static | up to 3,000 | 3,379 average | passed 1,000 ms | 0 | stopped itself. About 3,400 requests a second of a 150 KB file is where this one server and k6 on this machine stop keeping up |
| breakpoint, mock sign-in | 411 | 2,013 average, climbing to 4,000 | 42 ms | 0 | did not break. The mock's password step is cheap, so this says nothing about Supabase |
| soak, 5 minutes | 42 | 363 | 4.7 ms | 0 | 6,539 journeys, 109,832 requests. Server memory went from 93 and 88 MB at start to 62 and 61 MB at the end: no growth. Only 5 minutes: it cannot show a slow leak |

### What these results tell us, and what they do not

They tell us:
- The scripts work, and every journey passes end to end: the account journey, the row-level-security checks, and the error handling.
- Each visit costs 235 KB on average, which feeds the model above.
- The page and file layout does not do anything silly under load (no 5xx from the static server, no memory growth beyond about 100 MB).
- A client that classifies errors and retries with waits converges: transient faults clear in 3 tries, permanent ones are tried once.

They do not tell us:
- Anything about Cloudflare, Supabase or GitHub. Those are other people's machines, networks and rules. Localhost has no network delay, no TLS, no distance and no other tenants. The 1 to 7 ms answers will not be seen by a real visitor.
- How many accounts the real database holds up. The mock keeps everything in memory, its password step is a few thousand rounds of a fast function, and it has no disk, no row-level-security cost and no shared CPU. The mock imitates the shapes of answers and errors (sign-up, sign-in, refresh, 401, 403, 409, 422, 429, the 20 car limit, the one VIN per account rule), and the limits in the table above. It does not imitate speed.
- Real rate limits per address: on one machine all VUs share one address, so the mock reads a made-up address header per user. The shared-address case is tested on purpose.
- Browsers. k6 fetches the page and the files named in it, like a browser would, but runs no JavaScript, so lazy-loaded files, the Cloudflare beacon and the Supabase library are not exercised.
- Whether a real sign-up works end to end. That sends email, which the mock does not.

## 4. Owner-approved live test (run only if the owner says yes)

Not run. It is written so that it cannot reach anything but the static site and cannot be started by mistake.

What it is: 25 virtual visitors at the peak, about 12 minutes, at most 400 requests a second, about 1,500 visits and 350 MB moved. It checks that the live site answers fast and without errors for a small crowd, and shows what the Cloudflare dashboard shows during it. It cannot tell us the real ceiling: it stays far below it on purpose.

What it does not do:
- It does not touch Supabase. A test against the live project would create real accounts, send real emails (2 an hour on the built-in sender), and could use up the sign-up allowance for real users. If the owner wants account capacity measured: make a separate free Supabase project, apply the migrations, set the auth limits the same as the live one, and point a new reviewed copy of the account journey at it. The kit refuses non-local account targets today.
- It does not download the zip. One by-hand download from a fast connection is enough to check that it works.

Before: the owner says yes in writing, picks a quiet hour (local early morning), opens the Cloudflare Pages analytics page, and tells the person watching how to stop it.

Command (from the repo root; nothing else is needed):

```
LIVE_OK=owner-approved BASE_URL=https://opendiag.endyland.com LIVE_VUS=25 LOADTEST_OUT=/tmp/opendiag-live k6 run scripts/loadtest/live-static.js
```

Make the output folder first: `mkdir -p /tmp/opendiag-live`.

Ramp: 3 minutes to 5 users, 3 minutes to 12, 3 minutes to 25, 2 minutes at 25, 1 minute down. `LIVE_VUS` cannot go above 60.

Kill switches:
- It stops by itself, within about 20 seconds, if more than 1 percent of requests fail, if p95 passes 1.5 seconds, or if the rate passes 400 requests a second.
- Ctrl-C in the terminal, or `pkill k6` from another one. Stopping takes effect in seconds.
- The test sends its own user-agent (`opendiag-loadtest/1 ...`) so the traffic is easy to find in the logs and to block.

After: read the JSON in `/tmp/opendiag-live`, compare with the Cloudflare numbers, and record both here. Bigger numbers are a second decision for the owner, not an automatic next step.
