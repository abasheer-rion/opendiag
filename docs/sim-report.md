# Production rehearsal report

Profile **smoke**, seed 11. Result: **PASS**. Everything here is made up: no real people, cars or services were used. Design: [production-simulation.md](design/production-simulation.md).

## Population

users 150, cars 200, serviceLogs 1232, backups 250, scans 294, datalogs 174, adapters 185, sessions 394, missingKm 41, duplicateVin 9, nastyName 9, skewed 9, offline 20, halfOnboarded 35, noVin 25, corruptBackup 12, partialScan 21

## Load

150 people, 2 rounds, 2377 actions over 25 simulated hours. Latency is simulated time, so it measures the effect of the injected faults on the site's own logic, not real network speed.

| Budget | Limit | Actual | Result |
| --- | --- | --- | --- |
| p95 latency (ms) | 3000 | 761 | pass |
| p99 latency (ms) | 12000 | 1266 | pass |
| visible error rate | 0.05 | 0.009 | pass |
| rule violations | 0 | 0 | pass |
| heap growth after warm-up (MB) | 60 | 0.3 | pass |

| Action | Count | Failed | p50 ms | p95 ms | p99 ms |
| --- | --- | --- | --- | --- | --- |
| add service entry | 1172 | 0 | 1 | 1 | 1 |
| sign in | 292 | 6 | 197 | 388 | 10000 |
| load garage | 292 | 21 | 224 | 386 | 706 |
| reload burst | 276 | 8 | 208 | 382 | 400 |
| add car | 200 | 6 | 619 | 1081 | 10239 |
| add document | 55 | 0 | 1 | 1 | 1 |
| load garage (retry) | 34 | 26 | 202 | 351 | 382 |
| neighbour probe | 23 | 0 | 246 | 385 | 397 |
| remove car | 9 | 1 | 217 | 344 | 344 |
| form check | 8 | 0 | 1 | 1 | 1 |
| add car (retry) | 7 | 1 | 586 | 886 | 886 |
| sign in (retry) | 6 | 0 | 203 | 326 | 326 |
| add car (two tabs) | 2 | 0 | 1 | 1 | 1 |
| remove car (retry) | 1 | 0 | 141 | 141 | 141 |

Injected: calls 1869, injected5xx 33, injectedTimeouts 12, rateLimited 1, expired 1, outage 44.

## Car side fault injection

| Scenario | Runs | Problems | Outcomes |
| --- | --- | --- | --- |
| coding: link dies at every request | 46 | 0 | aborted x16, rolled-back x20, rollback-failed x10 |
| clear: link dies at every request | 46 | 0 | aborted x46 |
| frames: lost, stale and swapped replies | 45 | 0 | timeout:done x8, timeout:aborted x7, stale:done x9, stale:aborted x6, swap:done x4, swap:aborted x11 |
| coding: power lost mid-write | 1 | 0 | job rollback-failed; recovered [{"txn":"f08feaa2-da5b-4991-b784-7840d83bd251","state":"ROLLED_BACK"}] |
| vault: a damaged backup stops the next job | 1 | 0 | job aborted: The backup folder has a damaged file, so no new copy can be trusted. Nothing was changed on the car. Move the damaged file out and try again. |
| battery: sags before and during a write | 2 | 0 | after-review: aborted; during-write: rolled-back |
| two sessions on one car | 1 | 0 | A rolled-back, B done; clear A done, B done; both clears reported all clear (the second found nothing left) |
| adapter swapped mid-job | 1 | 0 | coding after swap: rolled-back; clear after swap: aborted |

Known gaps (real, understood, not fixed here):

- two sessions on one car: B said done but the other session's rollback put the old value back (no lock across sessions on one car)

## Migration rehearsal

PostgreSQL 14.19 (Homebrew) on a private socket in a scratch folder. Status: **ok**.

Applied: 20261120000000_init.sql, 20261213000000_vehicles.sql.

| Row rule check | Result |
| --- | --- |
| owner sees own car | pass |
| stranger sees nothing | pass |
| stranger deletes nothing | pass |
| cannot write as someone else | pass |
| no updates at all | pass |
| signed out reads nothing | pass |
| signed out cannot delete accounts | pass |

Same inserts through the real rules and the fake backend: 196 of 196 answered the same (7 were refusals).

_Run took 15.8 s._

---

# Production rehearsal report

Profile **standard**, seed 21. Result: **PASS**. Everything here is made up: no real people, cars or services were used. Design: [production-simulation.md](design/production-simulation.md).

## Population

users 2000, cars 2969, serviceLogs 18244, backups 3600, scans 4521, datalogs 2615, adapters 2618, sessions 5597, missingKm 597, duplicateVin 124, nastyName 108, skewed 151, offline 216, halfOnboarded 370, noVin 264, corruptBackup 133, partialScan 450

## Load

2000 people, 3 rounds, 41144 actions over 49 simulated hours. Latency is simulated time, so it measures the effect of the injected faults on the site's own logic, not real network speed.

| Budget | Limit | Actual | Result |
| --- | --- | --- | --- |
| p95 latency (ms) | 3000 | 756 | pass |
| p99 latency (ms) | 12000 | 1203 | pass |
| visible error rate | 0.05 | 0.0128 | pass |
| rule violations | 0 | 0 | pass |
| heap growth after warm-up (MB) | 120 | 0.5 | pass |

| Action | Count | Failed | p50 ms | p95 ms | p99 ms |
| --- | --- | --- | --- | --- | --- |
| add service entry | 19458 | 0 | 1 | 1 | 1 |
| sign in | 5778 | 140 | 216 | 383 | 398 |
| load garage | 5778 | 379 | 220 | 391 | 619 |
| reload burst | 4056 | 260 | 223 | 392 | 590 |
| add car | 2969 | 74 | 636 | 1114 | 10276 |
| add document | 1128 | 0 | 1 | 1 | 1 |
| load garage (retry) | 625 | 488 | 214 | 395 | 613 |
| neighbour probe | 590 | 0 | 209 | 381 | 399 |
| form check | 222 | 0 | 1 | 1 | 1 |
| remove car | 218 | 11 | 230 | 392 | 713 |
| sign in (retry) | 143 | 3 | 207 | 390 | 397 |
| add car (two tabs) | 82 | 3 | 1 | 1 | 1 |
| add car (retry) | 78 | 6 | 547 | 887 | 10173 |
| remove car (retry) | 19 | 16 | 232 | 353 | 353 |

Injected: calls 33167, injected5xx 632, injectedTimeouts 177, rateLimited 11, expired 18, outage 1158.

## Car side fault injection

| Scenario | Runs | Problems | Outcomes |
| --- | --- | --- | --- |
| coding: link dies at every request | 141 | 0 | aborted x16, rolled-back x20, rollback-failed x10, done x95 |
| clear: link dies at every request | 221 | 0 | aborted x84, changed x1, done x136 |
| frames: lost, stale and swapped replies | 162 | 0 | timeout:done x44, timeout:aborted x10, stale:done x42, stale:aborted x12, swap:done x35, swap:aborted x17, swap:changed x2 |
| coding: power lost mid-write | 1 | 0 | job rollback-failed; recovered [{"txn":"c8033f24-8118-40ad-83cf-f1c433a13d5f","state":"ROLLED_BACK"}] |
| vault: a damaged backup stops the next job | 1 | 0 | job aborted: The backup folder has a damaged file, so no new copy can be trusted. Nothing was changed on the car. Move the damaged file out and try again. |
| battery: sags before and during a write | 2 | 0 | after-review: aborted; during-write: rolled-back |
| two sessions on one car | 1 | 0 | A rolled-back, B done; clear A done, B done; both clears reported all clear (the second found nothing left) |
| adapter swapped mid-job | 1 | 0 | coding after swap: rolled-back; clear after swap: aborted |

Known gaps (real, understood, not fixed here):

- two sessions on one car: B said done but the other session's rollback put the old value back (no lock across sessions on one car)

## Migration rehearsal

PostgreSQL 14.19 (Homebrew) on a private socket in a scratch folder. Status: **ok**.

Applied: 20261120000000_init.sql, 20261213000000_vehicles.sql.

| Row rule check | Result |
| --- | --- |
| owner sees own car | pass |
| stranger sees nothing | pass |
| stranger deletes nothing | pass |
| cannot write as someone else | pass |
| no updates at all | pass |
| signed out reads nothing | pass |
| signed out cannot delete accounts | pass |

Same inserts through the real rules and the fake backend: 589 of 589 answered the same (11 were refusals).

_Run took 67.7 s._

---

# Production rehearsal report

Profile **rough**, seed 31. Result: **PASS**. Everything here is made up: no real people, cars or services were used. Design: [production-simulation.md](design/production-simulation.md).

## Population

users 1500, cars 2144, serviceLogs 12980, backups 2691, scans 3236, datalogs 1937, adapters 1926, sessions 4205, missingKm 401, duplicateVin 81, nastyName 70, skewed 102, offline 180, halfOnboarded 330, noVin 239, corruptBackup 116, partialScan 336

## Load

1500 people, 3 rounds, 31098 actions over 49 simulated hours. Latency is simulated time, so it measures the effect of the injected faults on the site's own logic, not real network speed.

| Budget | Limit | Actual | Result |
| --- | --- | --- | --- |
| p95 latency (ms) | 8000 | 1866 | pass |
| p99 latency (ms) | 25000 | 10116 | pass |
| visible error rate | 0.25 | 0.0248 | pass |
| rule violations | 0 | 0 | pass |
| heap growth after warm-up (MB) | 120 | 0.3 | pass |

| Action | Count | Failed | p50 ms | p95 ms | p99 ms |
| --- | --- | --- | --- | --- | --- |
| add service entry | 13939 | 0 | 1 | 1 | 1 |
| sign in | 4296 | 412 | 492 | 878 | 10000 |
| load garage | 4289 | 600 | 487 | 889 | 10000 |
| reload burst | 3204 | 530 | 489 | 899 | 10000 |
| add car | 2142 | 222 | 1389 | 10479 | 11460 |
| add document | 846 | 0 | 1 | 1 | 1 |
| load garage (retry) | 821 | 407 | 501 | 880 | 1557 |
| sign in (retry) | 459 | 54 | 501 | 880 | 10000 |
| neighbour probe | 422 | 0 | 473 | 859 | 10000 |
| add car (retry) | 242 | 24 | 1282 | 3420 | 11429 |
| form check | 204 | 0 | 1 | 1 | 1 |
| remove car | 166 | 13 | 525 | 869 | 985 |
| add car (two tabs) | 50 | 2 | 1 | 1 | 1 |
| remove car (retry) | 18 | 10 | 462 | 896 | 896 |

Injected: calls 25710, injected5xx 1924, injectedTimeouts 528, rateLimited 67, expired 24, outage 889.

## Car side fault injection

| Scenario | Runs | Problems | Outcomes |
| --- | --- | --- | --- |
| coding: link dies at every request | 141 | 0 | aborted x16, rolled-back x20, rollback-failed x10, done x95 |
| clear: link dies at every request | 221 | 0 | aborted x84, changed x1, done x136 |
| frames: lost, stale and swapped replies | 162 | 0 | timeout:done x44, timeout:aborted x10, stale:done x42, stale:aborted x12, swap:done x35, swap:aborted x17, swap:changed x2 |
| coding: power lost mid-write | 1 | 0 | job rollback-failed; recovered [{"txn":"3cbf997e-1c38-4a20-9e69-15ad12cd7875","state":"ROLLED_BACK"}] |
| vault: a damaged backup stops the next job | 1 | 0 | job aborted: The backup folder has a damaged file, so no new copy can be trusted. Nothing was changed on the car. Move the damaged file out and try again. |
| battery: sags before and during a write | 2 | 0 | after-review: aborted; during-write: rolled-back |
| two sessions on one car | 1 | 0 | A rolled-back, B done; clear A done, B done; both clears reported all clear (the second found nothing left) |
| adapter swapped mid-job | 1 | 0 | coding after swap: rolled-back; clear after swap: aborted |

Known gaps (real, understood, not fixed here):

- two sessions on one car: B said done but the other session's rollback put the old value back (no lock across sessions on one car)

## Migration rehearsal

PostgreSQL 14.19 (Homebrew) on a private socket in a scratch folder. Status: **ok**.

Applied: 20261120000000_init.sql, 20261213000000_vehicles.sql.

| Row rule check | Result |
| --- | --- |
| owner sees own car | pass |
| stranger sees nothing | pass |
| stranger deletes nothing | pass |
| cannot write as someone else | pass |
| no updates at all | pass |
| signed out reads nothing | pass |
| signed out cannot delete accounts | pass |

Same inserts through the real rules and the fake backend: 589 of 589 answered the same (11 were refusals).

_Run took 69.7 s._

---

# Production rehearsal report

Profile **soak**, seed 41. Result: **PASS**. Everything here is made up: no real people, cars or services were used. Design: [production-simulation.md](design/production-simulation.md).

## Population

users 4000, cars 5777, serviceLogs 35095, backups 6976, scans 8690, datalogs 5250, adapters 5215, sessions 11014, missingKm 1125, duplicateVin 239, nastyName 228, skewed 289, offline 381, halfOnboarded 792, noVin 556, corruptBackup 285, partialScan 875

## Load

4000 people, 12 rounds, 249502 actions over 265 simulated hours. Latency is simulated time, so it measures the effect of the injected faults on the site's own logic, not real network speed.

| Budget | Limit | Actual | Result |
| --- | --- | --- | --- |
| p95 latency (ms) | 3000 | 430 | pass |
| p99 latency (ms) | 12000 | 900 | pass |
| visible error rate | 0.05 | 0.0222 | pass |
| rule violations | 0 | 0 | pass |
| heap growth after warm-up (MB) | 80 | 13 | pass |

| Action | Count | Failed | p50 ms | p95 ms | p99 ms |
| --- | --- | --- | --- | --- | --- |
| add service entry | 92721 | 0 | 1 | 1 | 1 |
| sign in | 45924 | 1182 | 216 | 384 | 399 |
| load garage | 45924 | 3819 | 221 | 392 | 606 |
| reload burst | 32820 | 2520 | 220 | 391 | 614 |
| add document | 9295 | 0 | 1 | 1 | 1 |
| load garage (retry) | 6588 | 5511 | 221 | 391 | 560 |
| add car | 5777 | 132 | 639 | 1073 | 10287 |
| neighbour probe | 4541 | 0 | 215 | 383 | 398 |
| remove car | 2129 | 129 | 220 | 393 | 627 |
| form check | 2076 | 0 | 1 | 1 | 1 |
| sign in (retry) | 1212 | 30 | 212 | 383 | 398 |
| remove car (retry) | 215 | 172 | 224 | 392 | 480 |
| add car (two tabs) | 145 | 3 | 1 | 1 | 1 |
| add car (retry) | 135 | 5 | 598 | 1133 | 10193 |

Injected: calls 208780, injected5xx 3885, injectedTimeouts 1011, rateLimited 89, expired 24, outage 12733.

## Car side fault injection

| Scenario | Runs | Problems | Outcomes |
| --- | --- | --- | --- |
| coding: link dies at every request | 141 | 0 | aborted x16, rolled-back x20, rollback-failed x10, done x95 |
| clear: link dies at every request | 221 | 0 | aborted x84, changed x1, done x136 |
| frames: lost, stale and swapped replies | 162 | 0 | timeout:done x44, timeout:aborted x10, stale:done x42, stale:aborted x12, swap:done x35, swap:aborted x17, swap:changed x2 |
| coding: power lost mid-write | 1 | 0 | job rollback-failed; recovered [{"txn":"45dea790-f5c7-48b3-9e73-9547a9efe79a","state":"ROLLED_BACK"}] |
| vault: a damaged backup stops the next job | 1 | 0 | job aborted: The backup folder has a damaged file, so no new copy can be trusted. Nothing was changed on the car. Move the damaged file out and try again. |
| battery: sags before and during a write | 2 | 0 | after-review: aborted; during-write: rolled-back |
| two sessions on one car | 1 | 0 | A rolled-back, B done; clear A done, B done; both clears reported all clear (the second found nothing left) |
| adapter swapped mid-job | 1 | 0 | coding after swap: rolled-back; clear after swap: aborted |

Known gaps (real, understood, not fixed here):

- two sessions on one car: B said done but the other session's rollback put the old value back (no lock across sessions on one car)

## Migration rehearsal

PostgreSQL 14.19 (Homebrew) on a private socket in a scratch folder. Status: **ok**.

Applied: 20261120000000_init.sql, 20261213000000_vehicles.sql.

| Row rule check | Result |
| --- | --- |
| owner sees own car | pass |
| stranger sees nothing | pass |
| stranger deletes nothing | pass |
| cannot write as someone else | pass |
| no updates at all | pass |
| signed out reads nothing | pass |
| signed out cannot delete accounts | pass |

Same inserts through the real rules and the fake backend: 589 of 589 answered the same (11 were refusals).

_Run took 103.9 s._
