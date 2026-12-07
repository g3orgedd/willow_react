# Frozen CLARiSOFT Text Block oracles

Generated on 2026-11-14 using the installed CLCSBlockTextField.dll public Draw
interface. SHA256 `443175b5452295fd1c638da06ee5f3d9ff0f5e292dcc746628e18996a1eb3d6c`.
Inputs are listed in cases.json; PNGs are the original 1bpp printer rasters.
See research/text-block-20261114/README.md and oracle-cases.ps1 for provenance
and reproduction. These are not screenshots of the CLARiSOFT GUI.

Do not regenerate these from Glyph output. tests/rust/text-block-fonts.test.cjs
compares every bit of the runtime raster, accounting only for the requested
rotation. No CLARiSOFT DLL is distributed with the fixture.
