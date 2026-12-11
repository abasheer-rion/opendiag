# What was really tested

Nothing has been tried on a real adapter or a real car. "Simulator" means our own simulator, fake adapters, fake gateways and recorded bytes, not hardware. OpenDiag cannot write coding to a car.

| Capability | Unit tests | Simulator | Real adapter | Real car |
|---|---|---|---|---|
| Read the VIN | yes | yes | no | no |
| Decode a VIN offline | yes | yes | no | no |
| Online VIN lookup (NHTSA) | yes, recorded answers | no | no | no |
| Read fault codes (OBD-II and UDS) | yes | yes | no | no |
| Freeze frame and snapshot | yes | yes | no | no |
| Readiness monitors | yes | yes | no | no |
| Fault meanings (offline) | yes | yes | no | no |
| BMW, Toyota and Mercedes maker meanings | yes | no | no | no |
| Live data | yes | yes | no | no |
| Health report (text or web page) | yes | yes | no | no |
| Live gauge picker and stale labels | yes, timing and pick only | yes | no | no |
| Live recording to CSV | yes | yes | no | no |
| Module scan | yes | yes | no | no |
| Vehicle order read | yes | yes | no | no |
| Coding backup, inspect and diff | yes | yes | no | no |
| Connection check and adapter search | yes | yes | no | no |
| Clear fault codes (command line only) | yes | yes | no | no |
| Capture session | yes | yes | no | no |
| ELM327 link | yes | yes, fake adapter | no | no |
| BMW ENET (HSFZ) link | yes | yes, fake gateway | no | no |
| DoIP link | yes | yes, fake gateway | no | no |
| Bluetooth LE link | yes | yes, fake device | no | no |
| Browser app | yes, data layer | yes | no | no |
| Mac desktop app | yes, bridge and security | yes | no | no |

Tried it on your car? Send the adapter, the car and what happened (never the VIN). A row moves to "yes" only with that report.

The website shows this table and reads this file when it is built. After editing it, run `pnpm site:build` to check the page still builds.
