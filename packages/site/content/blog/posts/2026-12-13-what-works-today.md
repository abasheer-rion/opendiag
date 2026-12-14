+++
title = "What works today, and what does not"
dek = "OpenDiag reads faults and live data against a simulator and fake adapters. Nothing has been tried on a real car."
slug = "what-works-today"
date = 2026-12-13
type = "Project update"
stance = "Fact-based reporting"
status = "published"
featured = true
authors = ["ayan"]
tags = ["status", "testing"]
related = ["what-tested-means-here"]

[hero]
src = "/shots/logs.jpg"
alt = "The OpenDiag log reader showing live engine values in the demo."
caption = "The log reader, running the demo."
credit = "Image: OpenDiag, demo data."
width = 1280
height = 800

[[sources]]
id = "tested"
title = "What was really tested"
url = "https://github.com/abasheer-rion/opendiag/blob/main/docs/tested.md"

[[sources]]
id = "log"
title = "Changelog"
url = "https://github.com/abasheer-rion/opendiag/blob/main/CHANGELOG.md"
+++

OpenDiag is early. The Mac app and the web app can read, and nothing has been tried on a real adapter or a real car[^tested].

## What is built

- A Mac app that reads fault codes and live data, and records logs.
- A web app that connects over a USB or Bluetooth OBD adapter and reads the VIN and code counts[^log].
- A Scan page for the VIN, odometer, computers and their codes, with saved scans[^log].
- A Sensors page with live values, low and high, and CSV recording[^log].
- A demo with a car of your choice, and optional accounts.

## What is not

OpenDiag cannot write coding to a car[^tested]. The demo shows switches for features, but they change a simulated car.

> [!pull] A row in our test table moves to "yes" only when someone reports a real run.

If you try it on your car, send the adapter, the car and what happened. Never send the VIN.
