---
name: willow-datamatrix
description: "Use when changing Willow DataMatrix symbols, encoding or GS1 inputs, ModuleSize, SymbolSize, QuietMargin, BcH, profiles, ordered segments, SrcFieldName links, or DataMatrix layout and resize behavior."
---

# Willow DataMatrix

## Locate the layer that owns the symptom

- Read the relevant DataMatrix sections of [GLYPH_CONTEXT.md](../../../GLYPH_CONTEXT.md) before CIFF changes. Compare the affected version with the current symbol table and fixtures.
- Follow creation and inspector interactions from [DataMatrixModal.tsx](../../../src/components/DataMatrixModal.tsx), `buildDataMatrixPanel` in [40-editor.js](../../../public/modules/40-editor.js) and preset wiring in [45-template-preset.js](../../../public/modules/45-template-preset.js). The profile and composition definitions are in [00-core.js](../../../public/modules/00-core.js).
- In Rust mode, follow [rust-dm-editor-adapter.js](../../../public/modules/rust-dm-editor-adapter.js) to [dm_editor.rs](../../../native/glyph-core/src/dm_editor.rs) for segment values, profile plans, derived data and conflicts. Use `rust-actions-adapter.js` and `editor_actions.rs` for source changes caused by renames or removals.
- In [the Rust CIFF module](../../../native/glyph-core/src/ciff), use `datamatrix.rs` for ECC200 tokenization, capacity and matrix generation, `dm_geometry.rs` for symbol/module dimensions, and `parser.rs`, `field_patch.rs` and `writer.rs` for the persisted model. On the host, [30-rendering.js](../../../public/modules/30-rendering.js) owns drawing and has legacy geometry and encoder implementations.

## Work from measured values

1. Record the input field, ordered segments, referenced source values, profile, symbol choice, module size, quiet margin, `BcH` and model geometry. Note whether the issue is in the serialized model, derived `CalcData`, generated modules or Konva placement.
2. Use the existing symbol and module-size helpers. Verify supported symbols and capacity with the table and fixtures. When `SymbolSize` is `Auto`, resolve the effective rows and columns against the actual tokens. Include an overflow case if changing capacity or tokenization.
3. Keep units explicit. The model presents module size in mm and CIFF writes hundredths of a mm. Canvas geometry can use the exact printer-dot equivalent for snapped values. `QuietMargin` is counted in modules per edge. For a changed geometry compute `BcH` from effective symbol rows × module size in hundredths of a mm, rounded by the existing helper. Keep quiet zones and the full selection rectangle out of that calculation.
4. Distinguish a profile selection from Apply. Check segment order, literal and source data, shared helper fields, rejection without partial mutation, and profile persistence for the active field. Keep valid imported symbol/module spelling and `BcH` on unrelated changes and snapped no-op resize. Check alias migration only when the affected profile uses it.
5. For source edits, compare both model and XML. The model segment stores `srcField` and CIFF serializes `SrcFieldName`. Check rename, deletion and segment reordering, derived `CalcData`, and undo/redo. Include GS1 separator, source selection and length behavior where the modified path consumes them.

## Verify the model and visible result

Choose matching cases from [CIFF fixtures](../../../tests/fixtures/ciff/README.md), [ClariSoft fixtures](../../../tests/fixtures/clarisoft/README.md) and the [party fixtures](../../../tests/fixtures/party). Exercise a no-edit import/save and a targeted mutation. Compare encoded module matrices for an encoder change. Reopen actual bytes for a serialization change using the [CIFF round-trip skill](../willow-ciff-roundtrip/SKILL.md). For resize, move or rotation, also verify the [canvas flow](../willow-konva-canvas/SKILL.md).

Focused checks with the host and legacy harnesses.

```powershell
node --test tests/datamatrix-editor-ui.test.cjs tests/party-dm-profile.test.cjs tests/field-geometry.test.cjs
```

Rust parity checks require the matching WASM build.

```powershell
node --test tests/rust/dm-editor-runtime.test.cjs tests/rust/ciff-runtime.test.cjs
```

In the editor, reproduce the actual gesture or Apply action and confirm model values, preview and saved XML agree. After undo/redo, verify the segment list, references and field dimensions. Include a ClariSoft-origin fixture when evaluating compatibility.

Report runtime, fixture, exact symbol/module inputs, and evidence for the serialized XML and matrix or canvas. Report actual print or scan evidence only when the target device was tested.
