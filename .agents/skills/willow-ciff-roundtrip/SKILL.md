---
name: willow-ciff-roundtrip
description: "Use when importing, parsing, editing, creating, saving, or exporting Willow .ciff/.xml templates, or comparing serialized CIFF with ClariSoft and Videojet references."
---

# Willow CIFF round-trip

## Find the active path

- Read the relevant sections of [GLYPH_CONTEXT.md](../../../GLYPH_CONTEXT.md) for the affected feature and recent Rust migration. Verify historical observations against the current code and fixtures.
- Follow the operation from `readFileSmart` and `loadXml` in [20-xml-load.js](../../../public/modules/20-xml-load.js) or `prepareCiffForSave` and `patchXmlLosslessV2` in [60-history-save.js](../../../public/modules/60-history-save.js). The save path prepares and validates an in-memory draft before download or handoff.
- Follow the matching adapter in [public/modules](../../../public/modules). Start with `rust-ciff-adapter.js`, `rust-load-save-adapter.js`, `rust-save-adapter.js`, or `rust-validation-adapter.js` for normal Rust mode. Use the classic implementations for the explicit legacy mode and parity comparison.
- In [the Rust CIFF module](../../../native/glyph-core/src/ciff), start with `parser.rs` for the model, `field_patch.rs` and `lossless.rs` for edits to imported blocks, and `writer.rs` for new blocks. Header and offset patching lives in [save_metadata.rs](../../../native/glyph-core/src/save_metadata.rs). Check [load_save_rules.rs](../../../native/glyph-core/src/load_save_rules.rs) for the output envelope.

## Open, parse, edit, serialize, reopen, compare

1. Select immutable source fixtures for the changed contract. Start with [ClariSoft comparisons](../../../tests/fixtures/clarisoft/README.md), [geometry and format fixtures](../../../tests/fixtures/ciff/README.md), and [optional fields and ordering](../../../tests/fixtures/conservative/README.md). Keep test edits and emitted bytes in memory or a temporary copy.
2. Record the starting field order, names, relevant values and references. Run a no-edit save, followed by one targeted edit. Freeze the clock and use the existing test harness's explicit ClSt selection where required for deterministic byte comparisons.
3. Patch the smallest known block. Preserve untouched XML, including unknown elements and attributes, ordering, comments and CDATA. Check absent, empty and explicit zero values separately. Check direct-child scope where vendor metadata contains identical tag names in nested blocks.
4. Reopen exported bytes through the same import path. Verify the edited model values and the surrounding field order, source links (`SrcFieldName`), named `DateOffset` links, and unrelated properties. For renames account for dependent references and maintain block identity.
5. Compare the ordered XML and byte envelope. Inspect declared encoding, BOM, newline placement and any unexpected field metadata or byte changes. List intentional differences by XML path and explain generated values such as `ClStVersionInfo`.

## Preserve save contracts

- Preserve the established ClSt generation and validation pipeline. Generation observes the final field and DateOffset structures. Keep UTF-16 code-unit behavior at the Rust adapter boundary and hold the clock and native selection fixed when reproducing byte equality.
- Preserve `DesignedFor`, the known printer capability rules, `SubHeader`, image mapping and quarter-turn `Orientation` through the existing helpers. Track used-content `ImageWidth/ImageHeight`, declared workspace `MaxImageWidth/MaxImageHeight` and hardware limits independently.
- Leave optional nodes such as `FixedLen` at their original presence and value until the affected feature requires a change. For DataMatrix segment and geometry changes, apply the [DataMatrix skill](../willow-datamatrix/SKILL.md).
- CIFF save uses UTF-16LE with an `FF FE` BOM, a single UTF-16 declaration line followed by CRLF, then the document body and terminal CRLF. Preserve embedded SQL and CDATA line breaks. Import also accepts UTF-16BE with BOM, heuristically detected UTF-16LE and UTF-8. Apply the export envelope only to the CIFF path.

## Checks and evidence

Run the fixture suite for the affected contract from the repository root. The legacy host harness covers ordered edits and reopening.

```powershell
node --test tests/ciff-conservative-roundtrip.test.cjs tests/ciff-clarisoft-roundtrip.test.cjs
npm run ciff:compare -- './reference.ciff' './candidate.ciff'
```

Substitute real file paths for the comparator operands. Add `--json` for a structured report or `--fail-on-diff` when equality is expected.

In Rust mode, use the matching current WASM build. The focused suites exercise the adapter boundary, UTF-16 and the save envelope.

```powershell
node --test tests/rust/ciff-runtime.test.cjs tests/rust/utf16-save-runtime.test.cjs tests/rust/load-save-rules-wasm.test.cjs
```

Report the runtime and fixtures used, observed no-edit and targeted-edit differences, and reopen results. Record ClariSoft loading and physical Videojet acceptance only when each was actually exercised on a known target.
