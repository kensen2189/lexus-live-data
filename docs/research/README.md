# 2024 US Lexus IS 500 diagnostic evidence

ChatGPT research handoff · 2026-12-26 · 2UR-GSE V8 · AA80E · rear drive

**No additional requests are approved.** The scanner does not import these tables. This review covers the public app at [d85dc8c](https://github.com/kensen2189/lexus-live-data/tree/d85dc8c9a1ea98436e790acf7221f8a9bff702db). All checks were offline.

- [Evidence workbook](is-500-evidence.xlsx) includes the top ten review priorities, workshop items, related models, addresses, apps, bulletins, unresolved signals, alternate definitions and 59 ranked references.
- [Searchable 2024 IS readings](is-2024-readings.csv) contains 204 rows. The links point to public response files and decoder definitions. Import hex columns as text to preserve addresses like `7E0`.
- The [engine data list](https://lemon-manuals.la/Lexus/2021/IS%20350%20AWD/Repair%20and%20Diagnosis/External%20Pages/Different%20car/Section%20104%20%28Engine%20Control%20System%20%282UR-GSE%29%20-%20Diagnostics%20-%20Introduction%20%282%20Of%202%29%29/SFI%20System/Data%20List%20%2F%20Active%20Test%20%5B09%2F2022%20-%20%5D/Data%20List%20%2F%20Active%20Test%20%5B09%2F2022%20-%20%5D/) and [transmission data list](https://lemon-manuals.la/Lexus/2024/IS%20350%20F%20Sport%20Design%2C%20RWD/Repair%20and%20Diagnosis/External%20Pages/Different%20car/Section%20104%20%28Automatic%20Transmission%20System%20%28Aa80E%29%20-%20Diagnostics%20-%20Introduction%29/Automatic%20Transmission%20System/Data%20List%20%2F%20Active%20Test%20%5B11%2F2021%20-%20%5D/Data%20List%20%2F%20Active%20Test%20%5B11%2F2021%20-%20%5D/) specifically name the 2024 IS 500 in the applicability notice, despite the IS 350 navigation path. Use the engine section dated September 2022 onward and AA80E section dated November 2021 onward.

## What the evidence proves

The [21 C1 reply](https://github.com/OBDb/Lexus-IS/blob/f7c242151c9509d4a287475397cad9642f90f48b/tests/test_cases/2024/commands/7E0.7E8.21C1.yaml) contains `USE30# 2URGSE`, eight cylinders and destination A. The public decoder returns 2022 for the year byte. The same record appears in the 2023–25 folders. It identifies an IS 500, but the year folder alone cannot identify the source of other responses.

Grade A covers only the four identity fields in that response. B covers a named related vehicle at the stated level of proof. C includes model-family mappings without a confirmed IS 500 source. UNKNOWN means the mapping remains unresolved. A workshop entry can be real even when the exact read request is unknown.

## Existing five disabled trials

Expected sizes below include the positive service and identifier. Data byte A starts immediately after those two bytes. The sizes describe the linked examples. Treat a different layout as unresolved until reviewed.

| Trial | CAN pair | Request | Bytes / frames | Evidence and comparison |
| --- | --- | --- | --- | --- |
| Identity | 7E0 → 7E8 | [21 C1](https://github.com/OBDb/Lexus-IS/blob/f7c242151c9509d4a287475397cad9642f90f48b/tests/test_cases/2024/commands/7E0.7E8.21C1.yaml) | 21 / 4 | Check both ASCII fields and cylinder count. Leave exact year unresolved. |
| ATF | 7E1 → 7E9 | [21 82](https://github.com/OBDb/Lexus-IS/blob/f7c242151c9509d4a287475397cad9642f90f48b/tests/test_cases/2024/commands/7E1.7E9.2182.yaml) | 4 / 1 | A–B as an unsigned big-endian word divided by 256, minus 40 °C. One temperature only. Compare with the AA80E temperature readout. |
| Engine oil | 7E0 → 7E8 | [21 51](https://github.com/OBDb/Lexus-IS/blob/f7c242151c9509d4a287475397cad9642f90f48b/tests/test_cases/2024/commands/7E0.7E8.2151.yaml) | 33 / 5 | J minus 40 °C. H has a different label. Reject a truncated response even if J arrived. |
| Knock | 7E0 → 7E8 | [21 37](https://github.com/OBDb/Lexus-IS/blob/f7c242151c9509d4a287475397cad9642f90f48b/tests/test_cases/2024/commands/7E0.7E8.2137.yaml) | 19 / 3 | Learned correction uses C–D. The separate G–H feedback definition needs independent verification. A single value does not diagnose fuel or engine condition. |
| Selector and brake | 7E0 → 7E8 | [21 25](https://github.com/OBDb/Lexus-IS/blob/f7c242151c9509d4a287475397cad9642f90f48b/tests/test_cases/2024/commands/7E0.7E8.2125.yaml) | 10 / 2 | Range switch and stop lamp observations. Commanded gear, mechanical ratio and converter lockup are separate. |

## Before any trial is enabled

An offline check of [the trial decoder](../../scanner.js#L150) used a simulated stationary speed response and a synthetic 33-byte oil reply with J equal to 0x55. The expected result is 45 °C (113 °F). All five real-adapter approvals remained false.

| Synthetic input | Current observed result | Required handling before approval |
| --- | --- | --- |
| Complete 33 bytes | answered, 113 °F | Accept only after header, prefix, ordering and length validation |
| Demo clone limit of 27 bytes | answered, 113 °F, cut flag set | Incomplete, no measurement |
| Final segment missing | answered, 113 °F, cut flag set | Incomplete, no measurement |
| Numbered segments 2 and 3 swapped | answered, 113 °F, cut flag clear | Invalid sequence, no measurement |

The [parser](../../scanner.js#L21) joins numbered lines in arrival order. The trial path decodes before enforcing its declared byte count. The [mass scan export](../../scans.js#L43) carries the state but loses the separate cut flag. Keep this distinct from the standard self-test path, where independently complete records can still be useful. Preserve incomplete metadata and require a fresh, complete speed response before any future parked comparison. Do not treat a demo result as a vehicle observation.

## Other leads and exclusions

- An [OBDLink owner report, post 8](https://www.clublexus.com/forums/is-500-2022-2025/1007575-does-anyone-use-an-obd-bluetooth-scanner.html) lists ATF, engine oil and two knock readings with the Toyota pack. It supplies no raw trace tying those readings to the target.
- The workshop list has eight misfire counters. The [21 45 example](https://github.com/OBDb/Lexus-IS/blob/f7c242151c9509d4a287475397cad9642f90f48b/tests/test_cases/2024/commands/7E0.7E8.2145.yaml) only assigns four. Do not guess the remaining offsets or rely on its proposed aggregate. Keep standard monitor evidence separate.
- The [position example](https://github.com/OBDb/Lexus-IS/blob/f7c242151c9509d4a287475397cad9642f90f48b/tests/test_cases/2024/commands/750.222021%7Ce=2A,ta=2A,fc=1.yaml) decodes as RL, FL, RR, FR. Do not hard-code that order. Pressure and temperature need extended address 2A, complete flow-controlled messages and same-vehicle slot verification. The current adapter path does not implement those reads.
- Oil pressure and low oil level switches cannot establish pressure in kPa or oil quantity in liters. The [2024 family file](https://github.com/OBDb/Lexus-IS/blob/f7c242151c9509d4a287475397cad9642f90f48b/tests/test_cases/2024/command_support.yaml) lists the alternate 700 / 22 10 74 route as unsuccessful. Numerical oil pressure, confirmed lockup bytes, wheel speeds, steering angle and the scope of gateway restrictions remain open.
- The workshop lists separate port and direct injection, both cam banks, peak RPM and red-zone history. No exact target request was verified for these from their names alone.
- Public family data yielded 188 examples across 48 enhanced requests, 22 with multiple frames. Unclamped replay disagreed on front bank 1 A/F current, cylinder 1 injection volume and total trim 1. Hold those conversions. The 21 B2 knock values also warrant review.

## Attribution

Signal mappings, derived values and replay data adapted from [OBDb contributors](https://github.com/OBDb/Lexus-IS/blob/f7c242151c9509d4a287475397cad9642f90f48b/signalsets/v3/default.json), snapshot `f7c242151c9509d4a287475397cad9642f90f48b`, under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The adapted data retain that license. Changes include field selection, labels, extraction notes, unit presentation, grading and offline arithmetic checks. See [OBDb](https://github.com/OBDb) for product notices. The workbook links to source examples and excludes recordings.
