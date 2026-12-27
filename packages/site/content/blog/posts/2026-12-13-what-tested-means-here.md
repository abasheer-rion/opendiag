+++
title = "What \"tested\" means here"
dek = "Unit tests and a simulator are not a car. Here is how to read the table of what was checked."
slug = "what-tested-means-here"
date = 2026-12-13
type = "Explainer"
stance = "Fact-based reporting"
status = "published"
authors = ["ayan"]
tags = ["testing"]
related = ["what-works-today"]

[hero]
src = "/art/tested-columns.jpg"
alt = "Drawing of four columns: the first two are ticked, the last two are still empty."
caption = "Code tests and simulator ticked, real adapter and real car not yet."
credit = "Drawing: OpenDiag, made for this site."
width = 1280
height = 720

[[sources]]
id = "tested"
title = "What was really tested"
url = "https://github.com/abasheer-rion/opendiag/blob/main/docs/tested.md"
+++

The project keeps one table of what was checked and how[^tested]. It has four columns, and two of them are all "no" today.

## The four columns

| Column | What a yes means |
| --- | --- |
| Unit tests | Code checks its own behaviour on set inputs |
| Simulator | It ran against our simulator, fake adapters, fake gateways or recorded bytes |
| Real adapter | It ran through physical adapter hardware |
| Real car | It ran on a car |

## Why the difference matters

A simulator answers the way we wrote it to answer. A real adapter or car can be slower, send something we did not expect or not answer at all. So a simulator pass is a reason to try something, not proof that it works[^tested].

## How a row changes

Someone tries it and sends the adapter, the car and what happened, without the VIN. Only then does the row move to "yes"[^tested].
