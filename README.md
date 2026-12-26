# OpenDiag: open-source car diagnostics and coding

A free **OBD-II car diagnostic tool**: read **fault codes** and **live data**, record logs, and (not yet) **code** your car.
BMW first, then Mercedes-Benz and Toyota / Lexus. ENET, DoIP, ELM327 and Bluetooth adapters.

**[Website](https://opendiag.endyland.com)** · **[Try the demo](https://opendiag.endyland.com/coder/#demo)** · **[Blog](https://opendiag.endyland.com/blog/)** · **[Project page](https://endyland.com/projects/opendiag/)**

Built by [Ayan Basheer](https://endyland.com), an electrical engineering student at UT Dallas ([LinkedIn](https://www.linkedin.com/in/ayanbasheer), [GitHub](https://github.com/abasheer-rion)).

![OpenDiag demo dashboard](docs/img/dashboard.jpg)

> **Early.** Not yet tried on a real adapter or car. Coding is not available yet. See [what was tested](docs/tested.md).

## What it is, in plain words

OpenDiag is free, open-source software (Apache-2.0, TypeScript) that talks to a car's computers through an OBD-II adapter. It reads **diagnostic trouble codes** and **live sensor data**, and records logs. It supports ELM327 (Bluetooth), BMW ENET and DoIP adapters. BMW comes first. It runs against a built-in practice car, so you can try it without a vehicle.

## Learn from it

- [How the protocols work (OBD-II, UDS, DoIP)](docs/research/protocols.md)
- [Which adapters work](docs/research/hardware-adapters.md)
- [What has been tested](docs/tested.md)
- [Usage](docs/usage.md)
- [Blog](https://opendiag.endyland.com/blog/)

## Why

Car diagnostics should not be locked behind paid, closed tools. We want free access for everyone, built by the people who use it.

## Help build it

No car needed for most of it.

- **Try it** on your car and report the adapter, car and result (never your VIN).
- **Write code**: TypeScript, React, Electron.
- **Share knowledge**: fault meanings and coding you have checked yourself.

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the [open issues](https://github.com/abasheer-rion/opendiag/issues). To find your way around the code, read the [repo map](docs/REPO-MAP.md). The [docs index](docs/README.md) lists every document by purpose.

## Run it

```bash
git clone https://github.com/abasheer-rion/opendiag.git
cd opendiag
pnpm install
pnpm desktop:dev      # Mac app, with a built-in practice car
```

More commands: [docs/usage.md](docs/usage.md).

## Rules

Original code from public standards. No leaked software or data. No changes to airbags, immobiliser, mileage or emissions faults ([SAFETY.md](SAFETY.md)).
Not affiliated with any car maker. [Apache-2.0](LICENSE).

## Legal

OpenDiag uses no proprietary material from BMW, Mercedes-Benz, Toyota, Lexus or any other carmaker or affiliated company: no factory software, data files, keys or decompiled code. It is written from public standards and open sources, and it is not affiliated with or endorsed by any carmaker. All brand names belong to their owners and appear only to say which cars are meant. You use OpenDiag at your own risk. Changing settings on a car can cause faults, affect its warranty or make it unfit for the road. The software is provided as is, without warranty, and the authors are not liable for loss or damage from using it. Use it only on your own car or with the owner's permission, and follow the laws where you live. See [SAFETY.md](SAFETY.md).
