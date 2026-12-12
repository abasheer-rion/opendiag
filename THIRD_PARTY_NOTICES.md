# Third-party notices

OpenDiag is Apache-2.0. The data below comes from other projects. Each row in the data files names its source.

| Our files | From | Version read | Licence | What was taken |
|---|---|---|---|---|
| `packages/core/data/dtc/imported.json` | [Caruspex](https://github.com/SenseiIssei/Caruspex), `tools/dtc/extended.csv` and `phrases.py` | 1e1605e | MIT | Generic fault code texts (rows marked `caruspex`) |
| `packages/core/data/dtc-maker/toyota.json`, `mercedes.json` | Caruspex, `tools/dtc/brand_codes.csv` and `phrases.py` | 1e1605e | MIT | Toyota and Mercedes rows, each with its NHTSA bulletin number |
| `packages/core/data/dtc-maker/bmw.json` | [bmw-enet-diag](https://github.com/sembsa/bmw-enet-diag), `data/known_codes.json` | 4295cc1 | MIT | Code, module address, English title and description of entries sourced only from NHTSA. No advice text |
| `packages/ui/src/fonts/` | [Inter](https://rsms.me/inter/) | n/a | SIL OFL 1.1 | Font (variable woff2). Copyright 2016 The Inter Project Authors. Licence in `packages/ui/src/fonts/OFL-Inter.txt` |
| `packages/ui/src/fonts/` | [Roboto Mono](https://github.com/googlefonts/robotomono) | n/a | SIL OFL 1.1 | Font (variable woff2). Copyright 2015 The Roboto Mono Project Authors. Licence in `packages/ui/src/fonts/OFL-Roboto-Mono.txt` |

Caruspex states that its generic code meanings were checked against [OBDex](https://github.com/foerbsnavi/OBDex) (data CC0-1.0, `LICENSE-DATA` read at 9ba1ffa), General Motors OBD documents and NHTSA bulletins, with its own wording. Rows from one source only are shipped as low confidence. It also states that no paid standard was used as a source.

This file is also placed in the built web and Mac app as `THIRD_PARTY_NOTICES.txt`.

## Caruspex

```
MIT License

Copyright (c) 2026 SenseiIssei

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## bmw-enet-diag

```
MIT License

Copyright (c) 2026 Sebastian Trześniewski

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Car photos

The pictures in `packages/site/public/cars/` come from Wikimedia Commons. Each one was changed: background removed, cropped, resized and re-encoded as WebP. Title, author, licence, licence link and source page for every picture are in `packages/site/src/data/car-photos.json`, and are listed on the site at `/credits/`.

The licences are Public domain, CC0, CC BY and CC BY-SA. A changed picture made from a CC BY-SA original is shared under the same CC BY-SA licence. These pictures are not covered by the licence of the code. No author endorses this project.
