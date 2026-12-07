/* DOM, translations and animations remain in the existing wizard. */
(function (root) {
  'use strict';
  const call = (method, args) => (root.glyphRust.callUtf16 || root.glyphRust.call)('wizardRules.' + method, args);
  const number = value => Number.isFinite(Number(value)) ? Number(value) : String(Number(value));
  root.getTemplateBuilderControlsModel = (draft, generations) => call('controls', {
    draft: { dataSourceMode: draft.dataSourceMode,
      fields: Object.fromEntries(Object.entries(draft.fields).map(([key, value]) => [key, { enabled: Boolean(value.enabled) }])) }, generations,
  });
  root.getTemplateBuilderStepValidity = () => {
    const draft = readTemplateBuilderDraft();
    const result = call('step', { step: templateBuilderStep,
      draft: { creationKind: Boolean(draft.creationKind), dataSourceMode: Boolean(draft.dataSourceMode),
        base: { widthMm: number(draft.base.widthMm), heightMm: number(draft.base.heightMm) },
        dataMatrix: { moduleSize: number(draft.dataMatrix.moduleSize) } },
      maxWidthMm: templateBuilderStep === 1 ? getTemplateMaxImageWidthInternal(draft.base.printerModel) / 100 : undefined,
      maxHeightMm: templateBuilderStep === 1 ? getTemplateMaxImageHeightInternal(draft.base.printerModel) / 100 : undefined,
      knownSymbol: templateBuilderStep === 3 ? DATA_MATRIX_SYMBOLS_BY_NAME.has(draft.dataMatrix.symbolSize) : undefined,
    });
    return result.renderSummary ? renderTemplateBuilderSummary().ok : result.valid;
  };
  root.GLYPH_RUST_WIZARD_INSTALLED = true;
})(globalThis);
