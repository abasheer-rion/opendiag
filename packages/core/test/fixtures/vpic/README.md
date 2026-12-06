# Recorded vPIC answers

Recorded 2026-12-05 from the public NHTSA vPIC API (`DecodeVinValues`, JSON). Tests read these files; tests never use the network.

| File | Request (after `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/`) | What it is |
|---|---|---|
| `sample-bmw-x3.json` | `5UXWX7C5*BA?format=json&modelyear=2011` | the sample VIN printed in NHTSA's API documentation |
| `madeup-bmw-no-detail.json` | `WBAZZZZZ*0Z?format=json` | made up: real maker code, invented rest |
| `madeup-mini-no-detail.json` | `WMWZZZZZ*LZ?format=json` | made up: real maker code, invented rest |

Source: https://vpic.nhtsa.dot.gov/api/ . Terms: US government service, "free for public use" per the vPIC FAQ; no formal licence is named (see `docs/research/sprint/rd9-vin-decoding.md`). Confidence: high that this is what the service returned on that date.
