# OpenDiag: open-source car diagnostics and coding

A free **OBD-II car diagnostic tool**: read **fault codes** and **live data**, record logs, and (not yet) **code** your car.
BMW first, then Mercedes-Benz and Toyota / Lexus. ENET, DoIP, ELM327 and Bluetooth adapters.

**[Website](https://opendiag.endyland.com)** · **[Try the demo](https://opendiag.endyland.com/coder/#demo)** · **[Blog](https://opendiag.endyland.com/blog/)**

![OpenDiag demo dashboard](docs/img/dashboard.jpg)

> **Early.** Not yet tried on a real adapter or car. Coding is not available yet. See [what was tested](docs/tested.md).

## Why

Car diagnostics should not be locked behind paid, closed tools. We want free access for everyone, built by the people who use it.

## Help build it

No car needed for most of it.

- **Try it** on your car and report the adapter, car and result (never your VIN).
- **Write code**: TypeScript, React, Electron.
- **Share knowledge**: fault meanings and coding you have checked yourself.

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the [open issues](https://github.com/abasheer-rion/opendiag/issues).

## Run it

```bash
git clone https://github.com/abasheer-rion/opendiag.git
cd opendiag
pnpm install
pnpm desktop:dev      # desktop app (Windows/Mac/Linux): ENET cable or WiFi, plus a SIMULATED practice car
pnpm helper           # or ENET in the browser: local helper + pairing code (see docs/browser-enet-helper.md)
```

More commands: [docs/usage.md](docs/usage.md).

## Rules

Original code from public standards. No leaked software or data. No changes to airbags, immobiliser, mileage or emissions faults ([SAFETY.md](SAFETY.md)).
Not affiliated with any car maker. [Apache-2.0](LICENSE).
