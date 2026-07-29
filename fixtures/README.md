# QA fixture provenance

The image files in this directory are repository-owned synthetic fixtures created for deterministic browser and image-processing QA. They contain no personal data and do not come from external stock libraries.

| Fixture family | Controlled characteristics | Intended checks |
| --- | --- | --- |
| `text-heavy*` | Bright background, repeated small text-like edges and straight lines | document recommendation, text halo, PNG/JPG parity |
| `noisy-low-light*` | Dark exposure and deterministic luminance/chroma noise | low-light recommendation, denoise, shadow detail |
| `haze-heavy*` | Low local contrast and muted color | ambiguous/general fallback, dehaze brightness guard |
| `oversize.png`, `force-downscale-28mp.jpg` | Output above the 24 MP policy | oversize decision and clamp |
| `synthetic-portrait.png` (runtime) | Elliptical face, dark eye/mouth structure and neutral background | portrait recommendation and conservative face candidate checks |
| `synthetic-landscape.png` (runtime) | Wide aspect ratio, saturated sky/terrain and irregular natural edges | landscape recommendation |
| `synthetic-chroma-noise.png` (runtime) | Flat midtone field with deterministic luminance/chroma high-frequency residual | denoise recommendation |
| `synthetic-old-photo.png` (runtime) | Warm low-contrast palette, fading and deterministic dust marks | old-photo recommendation and false-positive tracking |

License: CC0-1.0 for the synthetic fixture pixels and this provenance metadata.

The runtime fixtures are generated deterministically by `scripts/qa-presets.mjs` and written only to `artifacts/generated/qa-presets/` for review. They contain no downloaded assets.

Known coverage gaps: real portraits, group photos, handwriting, old scanned photos and camera-captured monitors are not redistributed in this repository. Unit tests use controlled synthetic pixel buffers for face masks, document shadows, adaptive thresholding and classification edge cases. Real-image manual QA should use images whose tester has permission to process locally; those images and their analysis results must not be committed.
