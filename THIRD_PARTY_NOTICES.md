# Third-Party Notices & Attributions

`pixy-cli` is licensed under the **MIT License** (see `LICENSE`).

## Algorithm Attributions (Ported in `src/lib/`)

- **Perceptual Pixel Diff (`src/lib/pixel-diff.ts`)** — YIQ color distance and Vysniauskas (2009) 3x3 anti-aliasing detection adapted from Mapbox `pixelmatch` (ISC License).
- **Median-Cut Quantization (`src/lib/mmcq.ts`)** — MMCQ color quantization algorithm adapted from `quantize` (MIT License).
- **Oklab / OKLCH Color Math (`src/lib/color.ts`)** — Oklab/OKLCH perceptual color space equations by Bjorn Ottosson (public domain / MIT).

## Runtime Dependencies

- `sharp` — Apache-2.0 (prebuilt `@img/sharp-libvips-*` binaries include `libvips`, `librsvg`, `glib`, `pango`, `cairo`, and `libheif` under `Apache-2.0 AND LGPL-3.0-or-later`)
- `svgo` — MIT
- `beautiful-mermaid` — MIT (uses `elkjs` under `EPL-2.0` as an unmodified external npm module)
- `@viz-js/viz` — MIT wrapper around Graphviz WASM (`EPL-2.0` + Expat `MIT`) as an unmodified external npm module
- `iconv-lite` — MIT
- `fflate` — MIT
- `unpdf` — MIT (bundles `pdfjs-dist` under `Apache-2.0`)
- `saxes` — ISC
- `turndown` & `turndown-plugin-gfm` — MIT
- `@mixmark-io/domino` — BSD-2-Clause AND MIT
- `yaml` — ISC
- `smol-toml` — BSD-3-Clause
- `@decimalturn/toml-patch` — MIT
- `padvinder` — Apache-2.0
- `@cfworker/json-schema` — MIT
- `croner` — MIT
- `commander` — MIT
- `@clack/prompts` — MIT
- `picocolors` — ISC

## Web App Dependencies (`web/`, in addition to the above)

- `@fontsource-variable/inter` — OFL-1.1
- `@fontsource-variable/jetbrains-mono` — OFL-1.1
- `lucide-react` — ISC
- `marked` — MIT
- `qrcode` — MIT
- `react` — MIT
- `react-dom` — MIT
