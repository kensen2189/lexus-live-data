# LexusScan

A read-only web page for a 2024 Lexus IS 500 and an ELM327-style Bluetooth scanner. Open it in Chrome on Android or a computer.

It can't clear codes, run tests, change settings or read the VIN. Recordings stay in your browser. It is a hobby project, not a diagnosis, and has not been proven on a real car yet.

Request data for the "More data" page comes from [OBDb Lexus-IS](https://github.com/OBDb/Lexus-IS), licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). It was changed: formulas were rewritten in JavaScript and some readings were left out. That data, in `vehicle.js`, stays under the same license.

The Barlow fonts are under the SIL Open Font License, in `fonts/LICENSE.txt`.

## Research

See the [IS 500 evidence and developer handoff](docs/research/README.md) for the workshop data lists, the five disabled trials, reply lengths, open questions and linked public examples. These files are for offline review. They grant no permission to send requests.
