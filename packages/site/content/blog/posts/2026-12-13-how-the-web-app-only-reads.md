+++
title = "How the web app is limited to reading"
dek = "Every line the web app sends to an adapter is checked against one short list. Anything else is refused."
slug = "how-the-web-app-only-reads"
date = 2026-12-13
type = "Explainer"
stance = "Fact-based reporting"
status = "published"
authors = ["ayan"]
tags = ["read-only", "adapters"]
related = ["what-tested-means-here"]

[hero]
src = "/art/read-only-gate.jpg"
alt = "Drawing of request lines meeting a gate: some pass through to a car, the others stop."
caption = "Only listed requests get through."
credit = "Drawing: OpenDiag, made for this site."
width = 1280
height = 720

[[sources]]
id = "gate"
title = "The list of allowed requests (gate.ts)"
url = "https://github.com/abasheer-rion/opendiag/blob/main/packages/site/src/coder/car/gate.ts"

[[sources]]
id = "policy"
title = "Safety and use policy"
url = "https://github.com/abasheer-rion/opendiag/blob/main/SAFETY.md"
+++

The web app keeps one list of everything it may write to an adapter, and so send to a car[^gate]. A line that is not on the list is refused.

## What is on the list

- Commands that set up the adapter itself.
- Standard requests for live values, freeze frames, stored, pending and permanent codes, and vehicle details[^gate].
- Requests that read fault details and data from a car's computers, plus the messages that open and keep a basic session[^gate].

There is no request on the list that writes a setting or clears a code[^gate].

## The limits of this

This describes the web app. The command line tool can clear fault codes, and that has only run against the simulator. A list in the code also does not show how a particular adapter behaves, and none has been tried yet.

## Changes we will not make

The project's policy blocks changes to airbags, brakes, steering, immobilisers and mileage, and hiding emissions faults in a car's computer[^policy].
