---
name: willow-ui-system
description: Use when editing Willow controls, inspector panels, modals, search, focus, spacing, motion, responsive layout or light and dark theme styles.
---

# Willow UI system

## Locate the live control

1. Find the JSX entry in [`AppLayout.tsx`](../../../src/components/AppLayout.tsx) or the affected modal or panel. Search its ID, class and `data-*` hooks in `public/modules/` before changing markup. The mounted React shell shares DOM controls and events with the classic runtime and Rust adapters.
2. Compare the nearest shipped instance of the same control. Start with [`TextFieldModal.tsx`](../../../src/components/TextFieldModal.tsx), [`NewTemplateModal.tsx`](../../../src/components/NewTemplateModal.tsx) or [`RightPanel.tsx`](../../../src/components/RightPanel.tsx) for editor fields and actions.
3. Search [`public/styles.css`](../../../public/styles.css) for its base class, later scoped overrides, the breakpoint and the theme definition. Read component CSS only where imported by the affected component.

## Reuse existing controls

- Use `.btn` variants and `.input`/`.select` conventions. Reuse [`ModalCloseButton`](../../../src/components/ModalCloseButton.tsx) for dialog dismissal, [`SearchField`](../../../src/components/SearchField.tsx) where its search-and-clear interaction fits and [`MaterialSelect`](../../../src/components/MaterialSelect.tsx) for React-controlled choices that use the shared custom select.
- Check [`50-inputs.js`](../../../public/modules/50-inputs.js) before changing `select` or numeric inputs. `enhanceSelectControl` and `enhanceNumberControl` wrap native controls. Keep their DOM, event and value contracts intact. Use the neighboring checkbox or switch markup and preserve its actual input, label and checked state.
- Use the closest existing `--md-sys-color-*` and `--app-*` variables. Shared fields derive dimensions and surfaces from `--app-field-height`, `--app-field-radius`, `--app-field-background` and related state tokens. Match existing padding, radius, type and transition behavior, including `prefers-reduced-motion`.
- Preserve labels, title or tooltip triggers, focus return, keyboard dismissal, disabled semantics and validation feedback. Follow the current [`focusVisibility.ts`](../../../src/utils/focusVisibility.ts) and [`appTooltips.ts`](../../../src/utils/appTooltips.ts) behaviors. Route visible strings and accessible names through the existing language path with `willow-i18n`.
- Keep the change scoped to the requested surface. Avoid adding a parallel control library or unrelated visual changes.

## Verify and report

- Open the affected view in light and dark at the same viewport. Check default, hover, keyboard focus, disabled, invalid and open states where supported. Test Tab order, Escape, focus return and whether labels remain associated with inputs.
- Repeat at the relevant narrow breakpoint and with RU/EN text. Check clipping, scroll, dropdown position and dialog height. Check reduced motion when animation changes and maintain the existing theme across reload when relevant.
- Pick the matching existing UI assertions or smoke test. [`mobile-responsive-behavior.test.cjs`](../../../tests/mobile-responsive-behavior.test.cjs), [`template-builder-ui.test.cjs`](../../../tests/template-builder-ui.test.cjs) and [`inspector-navigation.test.cjs`](../../../tests/inspector-navigation.test.cjs) cover different surfaces. A static wiring test cannot exercise layout or keyboard focus in the renderer.
- Report the control and tokens reused, browser or desktop mode, tested viewport, theme/state coverage, commands and any visual checks left open.
