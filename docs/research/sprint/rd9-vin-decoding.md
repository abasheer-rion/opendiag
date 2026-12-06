# RD-9: Identifying the car from its VIN

Checked 2026-12-05. Public sources only. The only VINs sent to NHTSA were the sample printed in its API documentation and made-up partials. Not legal advice.

## Short answer

- A VIN gives the maker reliably. Model and engine need the NHTSA lookup, and are only dependable for cars made for the US market.
- The VIN does **not** give a BMW chassis code (E/F/G number) from any source used here. The owner still has to say the chassis.
- The online lookup can be done without the serial number.

## NHTSA vPIC

| Question | Finding | Source | Confidence |
|---|---|---|---|
| Cost and sign-up | Free for public use, no registration. | [S2] | high |
| Licence | **No licence is named** on the API page, FAQ or About page. The About page says the data is meant to be freely used by the public. The data.gov record says access "public" and names no licence. | [S1] [S2] [S3] [S4] | high that none is named |
| NHTSA site terms | A web search shows the Terms of Use saying information on nhtsa.gov is public and may be copied or distributed. The page returned HTTP 403 to us, so we did not read it ourselves. | [S5] | **unverified** |
| Public domain status of manufacturer-submitted data | Not stated. US government works are generally not copyrighted in the US, but these records are submitted by manufacturers. | | **unverified** |
| Rate limits | "Automated traffic rate control mechanism"; no number published. FAQ: no daily limit; run large batches at night (US Eastern) or weekends. Batch call takes at most 50 VINs. | [S1] [S2] | high |
| Per-client request threshold | Not published. Third-party figures disagree; we do not rely on any. | | **unknown** |
| Partial VINs | Supported. `*` may stand for unavailable characters and "the 9th digit is not necessary". Documented sample: `5UXWX7C5*BA`. | [S1] | high |
| Model year parameter | NHTSA recommends sending it. We do not: the sample answered the same without it. | [S1], our own two requests | medium |
| Uptime | Round the clock apart from maintenance; 99% target in US business hours. | [S2] | medium |

We use NHTSA's answers at run time and ship only a short maker-code list plus three recorded test answers. We do not download or ship the vPIC database.

### Response shape

`GET /vehicles/DecodeVinValues/{vin}?format=json` returns `Count`, `Message`, `SearchCriteria` and `Results`, a list holding one flat object. We saw 154 fields, all strings, many empty or "Not Applicable". We read only: `Make`, `Manufacturer`, `Model`, `ModelYear`, `Series`, `Trim`, `VehicleType`, `BodyClass`, `DriveType`, `FuelTypePrimary`, `DisplacementL`, `EngineCylinders`, `EngineModel`, `EngineHP`, `TransmissionStyle`, `PlantCity`, `PlantCountry`, `ErrorCode`, `ErrorText`. The fields `VIN`, `VehicleDescriptor` and `SuggestedVIN` echo the request and are dropped. A partial VIN always reports error 6, "Incomplete VIN".

### How well BMW and MINI are covered

| Case | What came back | Confidence |
|---|---|---|
| Documented sample `5UXWX7C5*BA` (US-built BMW) | Make, model X3, year 2011, trim xDrive35i, 3.0 L 6 cylinder, 300 hp, AWD, plant Munich | high for this one sample |
| Made-up `WBAZZZZZ*0Z` | Make BMW and vehicle type only; "No detailed data available" | high |
| Made-up `WMWZZZZZ*LZ` | Make MINI, year 2020; no model | high |
| Cars never registered for the US market | The FAQ says foreign vehicles appear only if their maker registered them for the US. Expect maker only. Not tested with a real European VIN. | **unverified** |
| Model years | FAQ: about 99% decoding confidence for 1995 onward for most major brands, 60 to 65% for 1980 to 1994, nothing before 1980. | NHTSA's own claim |
| Chassis code | No chassis-code field was filled for the sample. | high for the sample, **unverified** in general |

## What can be decoded offline

| Part | Rule | Source | Confidence |
|---|---|---|---|
| Length and characters | 17 characters, digits and capitals, never I, O or Q | [S6] | high |
| Maker code | Positions 1 to 3. A third character of 9 means a six-character maker code that also uses positions 12 to 14. | [S7] | high |
| Check digit (position 9) | Letter values, position weights, remainder after dividing by 11 (10 is written X) | [S7] | high |
| Where the check digit applies | Required by US rules. Wikipedia: compulsory in North America and China, not in Europe. | [S7] [S8] | high for the US, medium elsewhere |
| Model year (position 10) | 30-year cycle; never I, O, Q, U, Z or 0. For US cars and light trucks up to 10,000 lb, a letter in position 7 means 2010 to 2039 and a digit means 1980 to 2009. | [S7] [S8] | high for US-market cars |
| Model year elsewhere | Wikipedia: outside North America position 10 is usually 0. What BMW does for each European car is not confirmed. | [S8] | **unverified** for BMW |
| Plant (position 11) | Chosen by each maker. No public table used, so not decoded offline. | | not done |

### Maker codes shipped

Each row in `packages/core/src/vin.ts` was read from `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeWMI/{code}?format=json` on 2026-12-05 and carries that link. The country in NHTSA's list is not shipped: it does not reliably say where a car was built (the list gives Germany for `3MW` and for the MINI code `WMW`). Asking NHTSA for MINI's codes by maker name returned only unrelated companies, so `WMW` and `WMZ` were confirmed one by one.

## What the online lookup sends

Positions 1 to 8, then `*`, then positions 10 and 11. Example for a made-up VIN `WBAZZZZZ0LZ123456`:

```
https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/WBAZZZZZ*LZ?format=json
```

- The serial number (positions 12 to 17) is never sent.
- The check digit is replaced by `*` as well, because it is calculated from the serial number.
- NHTSA still sees the caller's IP address, and the 11 characters narrow down the kind of car, year and plant.
- Small makers with a six-character code will decode poorly, since positions 12 to 14 are not sent.
- Nothing is cached or saved.

## Open items

- Read the NHTSA Terms of Use page in a normal browser and record the wording.
- Check one real European BMW by running `opendiag vehicle --online` on the owner's car; record only the fields returned, never the VIN.
- A chassis-code source with a usable licence.

## Sources

- [S1] vPIC API page: https://vpic.nhtsa.dot.gov/api/
- [S2] vPIC FAQ: https://vpic.nhtsa.dot.gov/api/home/index/faq
- [S3] About vPIC: https://vpic.nhtsa.dot.gov/about
- [S4] data.gov record: https://catalog.data.gov/dataset/nhtsa-product-information-catalog-and-vehicle-listing-vpic-vehicle-api-json
- [S5] NHTSA Terms of Use (seen through search only): https://www.nhtsa.gov/about-nhtsa/terms-use
- [S6] 49 CFR 565.13: https://www.law.cornell.edu/cfr/text/49/565.13
- [S7] 49 CFR 565.15: https://www.ecfr.gov/current/title-49/subtitle-B/chapter-V/part-565/subpart-B/section-565.15
- [S8] Wikipedia, Vehicle identification number (CC BY-SA, facts restated): https://en.wikipedia.org/wiki/Vehicle_identification_number
