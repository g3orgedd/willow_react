Before working on CIFF/Videojet/ClStVersionInfo tasks,
read GLYPH_CONTEXT.md.

# Willow / Glyph Studio

- Take the current checkout as the source of truth. Locate the actual entry point, runtime mode and caller before editing. Use [the project map](docs/ai/project-map.md) to narrow the search. Keep the diff focused and preserve existing user changes.
- Reproduce defects with the relevant fixture or smallest existing workflow, then fix the cause and rerun that check. Keep broad refactors outside the task unless requested.
- Preserve CIFF/ClariSoft compatibility and supported inputs. Keep unknown or untouched XML nodes, attributes and ordering, and verify `ClStVersionInfo`, `DesignedFor`, `SubHeader`, dimensions, `Orientation`, DataMatrix and `SrcFieldName`/`DateOffset` links. Distinguish used image bounds, document workspace and hardware capabilities.
- Preserve the current CIFF save contract of UTF-16LE with BOM, the XML declaration followed by CRLF, the body and a trailing CRLF. Preserve meaningful whitespace inside the body. Apply this contract to CIFF output.
- Reuse the controls, CSS tokens, dimensions and motion of the affected UI. Check light and dark, keyboard interaction, narrow layouts and RU/EN when relevant.
- Before finishing, run applicable existing tests and type or build checks, review `git diff --check` and scoped changes, and report what was actually verified. ClariSoft acceptance and printer results require their own evidence.

## Task routing

| Task | Skill |
| --- | --- |
| CIFF/XML open, patch, save or export | [`willow-ciff-roundtrip`](.agents/skills/willow-ciff-roundtrip/SKILL.md) |
| Regression coverage, Undo/Redo and multi-tab workflows | [`willow-regression-tests`](.agents/skills/willow-regression-tests/SKILL.md) |
| Controls, dialogs, styles and responsive layout | [`willow-ui-system`](.agents/skills/willow-ui-system/SKILL.md) |
| Konva interactions, coordinates, snapping and zoom | [`willow-konva-canvas`](.agents/skills/willow-konva-canvas/SKILL.md) |
| DataMatrix profiles, geometry and source segments | [`willow-datamatrix`](.agents/skills/willow-datamatrix/SKILL.md) |
| Hard-to-reproduce or cross-layer defects | [`willow-debugging`](.agents/skills/willow-debugging/SKILL.md) |
| Print text metrics, fonts, Pitch and XMag | [`willow-print-preview`](.agents/skills/willow-print-preview/SKILL.md) |
| UI copy, tooltips, accessibility labels and language | [`willow-i18n`](.agents/skills/willow-i18n/SKILL.md) |
| Multi-step verification and reporting check results | [`verification-before-completion`](.agents/skills/verification-before-completion/SKILL.md), with project-specific checks from `willow-regression-tests` when applicable |

Load only the skills, references and code relevant to the task. See the [usage guide](docs/ai/how-to-use-skills.md) for invocation and maintenance.
