// Frozen 2.4.13 oracle, captured before migration.
function syncTemplateBuilderConditionalControls() {
  const draft = readTemplateBuilderDraft();
  const partyCode = draft.dataSourceMode === "party-code";
  if ($("builderPartyGtinRow")) $("builderPartyGtinRow").hidden = !partyCode;
  document.querySelectorAll("[data-builder-party-gtin]").forEach((button) => {
    const isActive = button.dataset.builderPartyGtin === draft.partyCode.gtinFieldName;
    button.classList.toggle("fieldFilter__button--active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
  if ($("builderPartyOptions")) $("builderPartyOptions").hidden = !partyCode;
  if ($("builderPartyWeightOptions")) $("builderPartyWeightOptions").hidden = !partyCode;
  document.querySelectorAll("[data-builder-party-weight]").forEach((button) => {
    const isActive = (button.dataset.builderPartyWeight === "true") === draft.partyCode.withWeight;
    button.classList.toggle("fieldFilter__button--active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
  document.querySelectorAll("[data-builder-box-counter]").forEach((button) => {
    const isActive = (button.dataset.builderBoxCounter === "true") === draft.partyCode.withBoxCounter;
    button.classList.toggle("fieldFilter__button--active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
  if ($("builderSnLengthRow")) $("builderSnLengthRow").hidden = partyCode;
  TEMPLATE_PRESET_FIELD_ORDER.forEach(([key, defaultName]) => {
    const checkbox = document.querySelector(`[data-builder-field="${key}"]`);
    const choice = checkbox?.closest(".builderFieldChoice");
    const available = isTemplatePresetFieldAvailable(key, draft.dataSourceMode);
    if (choice) choice.hidden = !available;
    if (checkbox) {
      checkbox.disabled = !available;
      if (!available) checkbox.checked = false;
    }
    const displayName = builderCopy(TEMPLATE_PRESET_FIELD_LABEL_KEYS[key] || defaultName);
    const label = document.querySelector(`[data-builder-field-label="${key}"]`);
    const settingsTitle = document.querySelector(`[data-builder-settings-title="${key}"]`);
    if (label) label.textContent = displayName;
    if (settingsTitle) settingsTitle.textContent = displayName;
  });
  TEMPLATE_PRESET_DATE_KEYS.forEach((key) => {
    const settings = document.querySelector(`[data-builder-settings="${key}"]`);
    const enabled = !!draft.fields[key].enabled;
    const serverFull = draft.dataSourceMode === "server-full" || partyCode;
    setTemplateBuilderRevealState(settings, enabled && !serverFull);
    const generation = document.querySelector(`[data-builder-date-generation="${key}"]`);
    if (generation) {
      generation.disabled = false;
      if (!["printer-current", "printer-offset"].includes(generation.value)) {
        generation.value = key === "expirationDate" ? "printer-offset" : "printer-current";
      }
      if (typeof syncCustomSelectControl === "function") syncCustomSelectControl(generation);
    }
    const offset = document.querySelector(`[data-builder-offset="${key}"]`);
    setTemplateBuilderRevealState(offset, enabled && !serverFull && generation?.value === "printer-offset");
  });
  const timeCheckbox = document.querySelector('[data-builder-field="time"]');
  const timeSettings = document.querySelector('[data-builder-settings="time"]');
  setTemplateBuilderRevealState(timeSettings, !!timeCheckbox?.checked && !timeCheckbox?.disabled);
  const availableFields = TEMPLATE_PRESET_FIELD_ORDER.filter(([key]) => isTemplatePresetFieldAvailable(key, draft.dataSourceMode));
  const fieldCount = $("builderFieldsCount");
  if (fieldCount) fieldCount.textContent = builderCopy("selectedFields", {
    selected: availableFields.filter(([key]) => draft.fields[key].enabled).length,
    total: availableFields.length
  });
}

function getTemplateBuilderStepValidity() {
  const draft = readTemplateBuilderDraft();
  if (templateBuilderStep === 0) return !!draft.creationKind;
  if (templateBuilderStep === 1) {
    const maxWidthMm = getTemplateMaxImageWidthInternal(draft.base.printerModel) / 100;
    const maxHeightMm = getTemplateMaxImageHeightInternal(draft.base.printerModel) / 100;
    return draft.base.widthMm > 0 && draft.base.widthMm <= maxWidthMm && draft.base.heightMm > 0 && draft.base.heightMm <= maxHeightMm;
  }
  if (templateBuilderStep === 2) return !!draft.dataSourceMode;
  if (templateBuilderStep === 3) return DATA_MATRIX_SYMBOLS_BY_NAME.has(draft.dataMatrix.symbolSize) && draft.dataMatrix.moduleSize > 0;
  if (templateBuilderStep === 5) return renderTemplateBuilderSummary().ok;
  return true;
}
