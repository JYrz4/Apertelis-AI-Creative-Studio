# Dependency & Weight License Audit

Generated on `2026-12-26` by `npm run audit:licenses -- --write` against `package-lock.json` for **lumora 1.0.0-rc.1**.

## Summary

- **Production npm packages:** 341
- **Development npm packages:** 372
- **Strong copyleft / NC / unknown in production:** 0
- **Weak copyleft (dynamic native libvips bindings via `sharp`):** 14

## Production Dependency Licenses

| SPDX / Declared License | Count |
|---|---:|
| `MIT` | 285 |
| `Apache-2.0` | 17 |
| `ISC` | 15 |
| `LGPL-3.0-or-later` | 10 |
| `BSD-3-Clause` | 5 |
| `Apache-2.0 AND LGPL-3.0-or-later` | 3 |
| `Apache-2.0 AND LGPL-3.0-or-later AND MIT` | 1 |
| `Unlicense` | 1 |
| `CC-BY-4.0` | 1 |
| `CC0-1.0` | 1 |
| `0BSD` | 1 |
| `MIT AND ISC` | 1 |

## Development Dependency Licenses

| SPDX / Declared License | Count |
|---|---:|
| `MIT` | 313 |
| `Apache-2.0` | 18 |
| `ISC` | 15 |
| `MPL-2.0` | 13 |
| `BSD-2-Clause` | 7 |
| `BlueOak-1.0.0` | 2 |
| `0BSD` | 1 |
| `Python-2.0` | 1 |
| `BSD-3-Clause` | 1 |
| `CC0-1.0` | 1 |

## Strong Copyleft / NC / Unknown Production Packages

No strong-copyleft, non-commercial, or unknown licenses were found in production npm dependencies.

## Weak Copyleft Notice (`LGPL-3.0-or-later`)

The packages below are optional platform-specific prebuilt bindings for `sharp` / `libvips` installed dynamically at runtime (not statically merged into Apertelis's source code). Preserve their notices when redistributing binaries or container images:

- `@img/sharp-libvips-darwin-arm64@1.3.5`: `LGPL-3.0-or-later`
- `@img/sharp-libvips-darwin-x64@1.3.5`: `LGPL-3.0-or-later`
- `@img/sharp-libvips-linux-arm@1.3.5`: `LGPL-3.0-or-later`
- `@img/sharp-libvips-linux-arm64@1.3.5`: `LGPL-3.0-or-later`
- `@img/sharp-libvips-linux-ppc64@1.3.5`: `LGPL-3.0-or-later`
- `@img/sharp-libvips-linux-riscv64@1.3.5`: `LGPL-3.0-or-later`
- `@img/sharp-libvips-linux-s390x@1.3.5`: `LGPL-3.0-or-later`
- `@img/sharp-libvips-linux-x64@1.3.5`: `LGPL-3.0-or-later`
- `@img/sharp-libvips-linuxmusl-arm64@1.3.5`: `LGPL-3.0-or-later`
- `@img/sharp-libvips-linuxmusl-x64@1.3.5`: `LGPL-3.0-or-later`
- `@img/sharp-wasm32@0.35.6`: `Apache-2.0 AND LGPL-3.0-or-later AND MIT`
- `@img/sharp-win32-arm64@0.35.6`: `Apache-2.0 AND LGPL-3.0-or-later`
- `@img/sharp-win32-ia32@0.35.6`: `Apache-2.0 AND LGPL-3.0-or-later`
- `@img/sharp-win32-x64@0.35.6`: `Apache-2.0 AND LGPL-3.0-or-later`

## Bundled Assets

- **Geist & Geist Mono fonts** (`src/app/fonts/`): SIL Open Font License 1.1 (`OFL.txt`).
- **Studio illustrations** (`public/lumora-logo.svg`, `public/lumora-horizon.webp`): Project logo and maintainer-approved original AI-generated castle-and-valley illustration.
- **Adapted shadcn/ui primitives** (`src/components/ui/`): MIT notice in `docs/licenses/shadcn-ui-MIT.txt`.
- **Screenshots** (`docs/capturas/*.webp`): Generated from offline simulated demo session, stripped of EXIF/XMP metadata.

## External Software & Weights (NOT Bundled)

| Component | Declared Terms | Status |
|---|---|---|
| ComfyUI (optional external engine) | GPL-3.0 | Not bundled; invoked only over local loopback HTTP API. |
| Juggernaut XL v9 (SDXL checkpoint) | CreativeML Open RAIL-M (with commercial API clauses) | Not bundled; operator must review terms before use. |
| Pony Diffusion V6 XL & workflow LoRAs | Third-party terms vary by variant/hash | Not bundled; verify exact source & license before downloading. |
| 4x-UltraSharp upscaler | CC BY-NC-SA 4.0 (Kim2091 hash match) | Not bundled; restricted to non-commercial unless replaced. |
| Ollama / LM Studio / Cloud LLM models | Provider & model-specific licenses | Not bundled; operator supplies authorized server/API access. |

> **Repository license note:** Apertelis's own source code and associated documentation are available under the [MIT License](../LICENSE), copyright (c) 2026 JYrz4. Third-party components, assets and external model weights retain their respective terms.
