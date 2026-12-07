---
name: willow-i18n
description: Use when adding or changing Willow UI copy, tooltips, accessible names, placeholders, translations or the language preference for Russian and English.
---

# Willow localization

## Trace the text owner

1. Search the original text, translation key and control ID. Start in [`05-i18n.js`](../../../public/modules/05-i18n.js) and the component or classic module that owns the element. `UI_LANGUAGES` declares `en` and `ru`, with English as the fallback.
2. Static shell nodes use `UI_TRANSLATION_TARGETS` for text or attributes. Runtime-generated nodes use `t` (`translateUi`) and may rerender through `onUiLanguageChange`. Some React surfaces derive visible labels from `document.documentElement.lang`. Follow the target surface's current update path and verify it reacts to a language switch.
3. Inspect [`index.html`](../../../index.html), [`src/main.tsx`](../../../src/main.tsx) and [`startupUi.ts`](../../../src/utils/startupUi.ts) only for first-frame or persisted-language defects. `glyphXml.uiLanguage` sets the initial `lang`, the translation script loads before React mounts and `applyInitialUi` handles startup labels.

## Change both languages together

- Reuse an existing key with the same meaning. For new keys, edit both dictionaries and keep matching named `{parameters}`. Interpolate values with `t(key, params)` where that path already owns the label. Keep substitutions out of executable HTML.
- Apply the intended copy to visible text, `aria-label`, tooltip and placeholder as applicable. Keep the actual accessible name even when a tooltip is present. [`appTooltips.ts`](../../../src/utils/appTooltips.ts) reads `data-tooltip` or `title` and manages `aria-describedby`.
- Leave machine-readable values and user content intact, including `FldType`, tags, mode values, date/time format tokens, parameter identifiers and field names saved to CIFF. Translate display labels where the application already differentiates labels from values.
- Preserve the language code, storage key and existing listener lifecycle. Use the current dictionary and helpers instead of adding another localization runtime.

## Verify and report

- Verify the affected screen in EN and RU, first load with a persisted preference when relevant and live switching in both directions. For dynamic controls, include an already mounted instance and one opened after the language change.
- Check placeholder substitution, accessible name and tooltip on keyboard and pointer where supported. Check narrower layouts for truncation. Confirm serialized values are stable if edits touch controls that write to the CIFF model.
- Run the applicable current tests, including [`startup-frontend.test.cjs`](../../../tests/startup-frontend.test.cjs) for first-frame behavior or the owning component's test. State which checks observed rendered text and which only exercised wiring.
- Report the keys or nodes changed, both languages checked and any relevant path left untested.
