---
name: willow-print-preview
description: "Use when Willow text preview or print geometry differs across fonts, Pitch, XMag/YMag, positioning, rotation, zoom, clipping, native raster, or ClariSoft comparisons."
---

# Willow print preview

## Identify which output is wrong

- Record the smallest reproduction with text, font face, `Pitch`, `PitchResolution`, `XMag/YMag`, character spacing, template target and `XRes/YRes`, `Orientation`, zoom, and whether the field has pending font/geometry edits. Freeze the date/time if the text is dynamic.
- Inspect [04-native-text-preview.js](../../../public/modules/04-native-text-preview.js) for `getNativeTextRequest`, `ensureNativeTextGeometry`, cache/invalidation, and `makeNativeTextPreviewNode`. Follow [rust-preview-adapter.js](../../../public/modules/rust-preview-adapter.js) to [preview.rs](../../../native/glyph-core/src/preview.rs) for Rust resolution, rounding, offsets and style plans.
- Inspect [30-rendering.js](../../../public/modules/30-rendering.js) for `makePreviewNode`, the browser text fallback, clipping, and selection. [02-fonts.js](../../../public/modules/02-fonts.js) and [03-font-catalog.js](../../../public/modules/03-font-catalog.js) provide font-related host helpers.
- Follow `glyphFonts` through [Electron preload](../../../electron/preload.cjs) and [the Rust runtime bridge](../../../electron/rust-runtime.cjs) on desktop. [The Vite font bridge](../../../scripts/vite-fonts.cjs) supports local development. The Rust Windows GDI/Uniscribe service lives in [fonts.rs](../../../native/glyph-runtime/src/fonts.rs). Confirm at runtime whether the native service or browser fallback rendered the observed field.
- Before tracing CIFF or Videojet values, read the matching sections of [GLYPH_CONTEXT.md](../../../GLYPH_CONTEXT.md). Treat past screenshots and printer results as evidence for their documented input and environment.

## Measure before changing

1. Capture the saved CIFF geometry and text parameters, the request and measured printer dots, and the on-screen position, bounds and clipping at known zoom. Check whether the reported discrepancy starts in source data, resolution/metrics, native ink, or canvas transforms.
2. For a known printer, preserve the established capability resolution path. For unknown printers, exercise the file-resolution fallback and separate X/Y axes. Check fractional position rounding in printer dots and the four supported orientations before altering any offset.
3. Keep zoom, content offsets, antialiasing and clipping in the display layer. Preserve `Pitch`, magnification and imported geometry when making a display-only fix. When font edits do require geometry sync, ensure matching native metrics apply to the current field/tab before save. Check that an obsolete async result cannot overwrite a newer edit.
4. Cover the last visible glyph, including long or wide text and Cyrillic if relevant. Check at 100%, the reported fractional scale (for example 110%), and another scale. Compare canvas bounds with selection/hit bounds if the change could affect interaction.
5. For `ComplexText`, compare its declared frame, measured layout and clipped ink. Preserve the imported frame on preview changes. Use the existing bitmap, wrapping, rotation and alignment fixtures when changing native block layout.

## Re-run the relevant path

Select focused tests for the modified layer. The host tests cover cache and geometry behavior and vector clipping across zoom and rotations.

```powershell
node --test tests/native-text-preview.test.cjs tests/native-text-vector-preview.test.cjs tests/preview-performance.test.cjs
```

Run the Rust metric suite with the matching WASM. For the live Windows font worker use the current native executable and installed fonts. The text block suite compares with the frozen raster in [the text block fixtures](../../../tests/fixtures/text-block/README.md).

```powershell
node --test tests/rust/preview-runtime.test.cjs
node --test tests/rust/fonts-runtime.test.cjs tests/rust/text-block-fonts.test.cjs
```

Open the actual editor path, wait for native preview to settle, and compare the corner and last glyph at the selected zoom values. For saved geometry or print parameters use the [CIFF round-trip skill](../willow-ciff-roundtrip/SKILL.md) and reopen the file. For selection or rotation gestures use the [canvas skill](../willow-konva-canvas/SKILL.md).

Report the renderer path, fixture, font and resolution, orientation/zoom, observed bounds and checks run. Describe software raster or visual parity at the measured settings. Claim physical print parity only for tested equipment.
