// Frozen 2.4.14 workflow implementations for independent behavioral parity.
function readTemplateBuilderDraft() {
  const draft = templateBuilderDraft;
  draft.base = {
    printerModel: elNewTemplatePrinterModel?.value,
    printMode: elNewTemplatePrintMode?.value,
    widthMm: Number(elNewTemplateWidth?.value),
    heightMm: Number(elNewTemplateHeight?.value)
  };
  draft.dataMatrix = {
    symbolSize: $("builderSymbolSize")?.value,
    snValue: $("builderSnValue")?.value,
    moduleSize: Number($("builderModuleSize")?.value)
  };
  TEMPLATE_PRESET_FIELD_ORDER.forEach(([key]) => {
    draft.fields[key].enabled = !!document.querySelector(`[data-builder-field="${key}"]`)?.checked;
  });
  TEMPLATE_PRESET_DATE_KEYS.forEach((key) => {
    const generation = document.querySelector(`[data-builder-date-generation="${key}"]`)?.value;
    const formatValue = document.querySelector(`[data-builder-date-format="${key}"]`)?.value || "dd/MM/yy::en";
    const [format, locale] = formatValue.split("::");
    draft.fields[key] = {
      ...draft.fields[key],
      generation,
      format,
      locale: locale || "en",
      separator: document.querySelector(`[data-builder-date-separator="${key}"]`)?.value ?? ".",
      offset: {
        years: Number(document.querySelector(`[data-builder-offset-years="${key}"]`)?.value),
        months: Number(document.querySelector(`[data-builder-offset-months="${key}"]`)?.value),
        days: Number(document.querySelector(`[data-builder-offset-days="${key}"]`)?.value)
      }
    };
  });
  draft.fields.time.format = $("builderTimeFormat")?.value || "HH:mm";
  draft.fields.time.separator = $("builderTimeSeparator")?.value ?? ":";
  templateBuilderDraft = normalizeTemplatePresetDraft(draft);
  return templateBuilderDraft;
}
function syncTemplateBuilderSnLengthControl(snValue = $("builderSnValue")?.value) {
  const length = String(snValue) === "0000000000000" ? "13" : "6";
  document.querySelectorAll("[data-builder-sn-length]").forEach((button) => {
    const isActive = button.dataset.builderSnLength === length;
    button.classList.toggle("fieldFilter__button--active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
}
function renderTemplateBuilderSummary() {
  const draft = readTemplateBuilderDraft();
  const preview = generateTemplatePreset(draft);
  const summary = $("builderSummary");
  const validation = $("builderValidation");
  if (summary) {
    const selected = TEMPLATE_PRESET_FIELD_ORDER.filter(([key]) => (
      isTemplatePresetFieldAvailable(key, draft.dataSourceMode) && draft.fields[key].enabled
    ));
    const summaryText = escapeTemplateBuilderSummaryHtml;
    const symbolSize = String(draft.dataMatrix.symbolSize || "").replace(/X/i, " × ");
    const partyCode = draft.dataSourceMode === "party-code";
    const sourceLabel = partyCode
      ? builderCopy("sourcePartyCode")
      : draft.dataSourceMode === "server-full"
      ? builderCopy("sourceServerFull")
      : builderCopy("sourcePrinterRest");
    const row = (label, value) => `<div class="builderSummary__row"><dt>${summaryText(label)}</dt><dd>${summaryText(value)}</dd></div>`;
    const fieldDetails = (key) => {
      const field = draft.fields[key];
      if (draft.dataSourceMode === "server-full") return builderCopy("server");
      if (partyCode) return builderCopy("printerInput");
      if (key === "time") return `${builderCopy("printer")} · ${field.format.replace(/:/g, field.separator)}`;
      const parts = [builderCopy(field.generation === "printer-offset" ? "dateCalculated" : "dateCurrent"), field.format.replace(/\//g, field.separator)];
      if (field.format.includes("MMM")) parts.push(builderCopy(field.locale === "ru" ? "localeRu" : "localeEn"));
      if (field.generation === "printer-offset") parts.push(builderCopy("offsetSummary", field.offset));
      return parts.join(" · ");
    };
    const additionalFields = `
      <section class="builderSummary__section">
        <h3 class="builderSummary__sectionTitle">${summaryText(builderCopy("summaryAdditionalFields"))}</h3>
        ${selected.length ? `<dl class="builderSummary__rows">${selected.map(([key, name]) => row(builderCopy(TEMPLATE_PRESET_FIELD_LABEL_KEYS[key] || name), fieldDetails(key))).join("")}</dl>` : `<div class="builderSummary__source">${summaryText(builderCopy("noFields"))}</div>`}
      </section>`;
    summary.innerHTML = `
      <section class="builderSummary__section">
        <h3 class="builderSummary__sectionTitle">${summaryText(builderCopy("summaryTemplate"))}</h3>
        <dl class="builderSummary__rows">
          <div class="builderSummary__row"><dt>${summaryText(builderCopy("summaryPrinter"))}</dt><dd>${summaryText(formatPrinterModelDisplayLabel(draft.base.printerModel))}</dd></div>
          <div class="builderSummary__row"><dt>${summaryText(builderCopy("summaryPrintMode"))}</dt><dd>${summaryText(draft.base.printMode)}</dd></div>
          <div class="builderSummary__row"><dt>${summaryText(builderCopy("summarySize"))}</dt><dd>${summaryText(`${draft.base.widthMm.toFixed(2)} × ${draft.base.heightMm.toFixed(2)} mm`)}</dd></div>
        </dl>
      </section>
      <section class="builderSummary__section">
        <h3 class="builderSummary__sectionTitle">${summaryText(builderCopy("summaryDataMatrix"))}</h3>
        <dl class="builderSummary__rows">
          <div class="builderSummary__row"><dt>${summaryText(builderCopy("summaryCodeFormat"))}</dt><dd>${summaryText(symbolSize)}</dd></div>
          <div class="builderSummary__row"><dt>${summaryText(builderCopy("summaryModuleSize"))}</dt><dd>${summaryText(formatDataMatrixModuleSize(draft.dataMatrix.moduleSize))}</dd></div>
          <div class="builderSummary__row"><dt>${summaryText(builderCopy("summarySerialNumber"))}</dt><dd>${summaryText(draft.dataSourceMode === "party-code" ? builderCopy("partySerialNumber") : `SN ${draft.dataMatrix.snValue.length}`)}</dd></div>
          ${partyCode ? [
            row(builderCopy("partyGtinField"), draft.partyCode.gtinFieldName),
            row(builderCopy("partyBoxCounter"), builderCopy(draft.partyCode.withBoxCounter ? "partyCounterOn" : "partyCounterOff")),
            row(builderCopy("partyWeight"), builderCopy(draft.partyCode.withWeight ? "partyWeightOn" : "partyWeightOff"))
          ].join("") : ""}
        </dl>
      </section>
      <section class="builderSummary__section">
        <h3 class="builderSummary__sectionTitle">${summaryText(builderCopy("summaryDataSource"))}</h3>
        <div class="builderSummary__source">${summaryText(sourceLabel)}</div>
        <p class="note">${summaryText(builderCopy(partyCode ? "sourcePartyCodeDescription" : draft.dataSourceMode === "server-full" ? "sourceServerFullDescription" : "sourcePrinterRestDescription"))}</p>
        ${draft.dataSourceMode === "party-code" ? `<p class="note">${summaryText(getPartyCodeComposition(draft.partyCode.withBoxCounter, draft.partyCode.gtinFieldName, draft.partyCode.withWeight).requiredSegments.join(" → "))}</p>` : ""}
      </section>
      ${additionalFields}`;
  }
  if (validation) {
    validation.textContent = preview.issues.filter((issue) => issue.severity === "error").map((issue) => (
      issue.code === "layoutOverflow"
        ? builderCopy("overflow", { names: issue.details.join(", ") })
        : builderCopy(issue.code, {
          max: (getTemplateMaxImageWidthInternal(draft.base.printerModel) / 100).toFixed(2),
          ...(issue.code === "invalidHeight" ? { max: (getTemplateMaxImageHeightInternal(draft.base.printerModel) / 100).toFixed(2) } : {})
        })
    )).join(" ");
  }
  return preview;
}
function renderTemplateBuilderStep() {
  const stepChanged = templateBuilderRenderedStep !== templateBuilderStep;
  const finishResize = stepChanged ? beginTemplateBuilderResize() : () => {};
  templateBuilderRenderedStep = templateBuilderStep;
  if (typeof syncNewTemplatePrinterWidthLimit === "function") syncNewTemplatePrinterWidthLimit();
  const draft = readTemplateBuilderDraft();
  syncTemplateBuilderSnLengthControl(draft.dataMatrix.snValue);
  document.querySelectorAll("[data-builder-step]").forEach((element) => {
    element.hidden = Number(element.dataset.builderStep) !== templateBuilderStep;
  });
  document.querySelectorAll("[data-builder-kind]").forEach((element) => {
    const isSelected = element.dataset.builderKind === draft.creationKind;
    element.classList.toggle("is-selected", isSelected);
    element.setAttribute("aria-checked", String(isSelected));
    element.tabIndex = isSelected || (!draft.creationKind && element.dataset.builderKind === "empty") ? 0 : -1;
  });
  document.querySelectorAll("[data-builder-source]").forEach((element) => {
    const isSelected = element.dataset.builderSource === draft.dataSourceMode;
    element.classList.toggle("is-selected", isSelected);
    element.setAttribute("aria-checked", String(isSelected));
    element.tabIndex = isSelected || (!draft.dataSourceMode && element.dataset.builderSource === "server-full") ? 0 : -1;
  });
  document.querySelectorAll("[data-builder-i18n]").forEach((element) => {
    element.textContent = builderCopy(BUILDER_I18N_KEYS[element.dataset.builderI18n] || element.dataset.builderI18n);
  });
  document.querySelectorAll("[data-builder-i18n-option]").forEach((option) => {
    option.textContent = builderCopy(BUILDER_I18N_KEYS[option.dataset.builderI18nOption] || option.dataset.builderI18nOption);
    const select = option.closest("select");
    if (select && typeof syncCustomSelectControl === "function") syncCustomSelectControl(select);
  });
  const titles = ["choose", "base", "source", "dm", "fields", "summary"];
  if ($("templateBuilderSubtitle")) $("templateBuilderSubtitle").textContent = builderCopy(titles[templateBuilderStep]);
  const stepCount = draft.creationKind === "empty" ? 1 : 5;
  if ($("templateBuilderProgress")) {
    $("templateBuilderProgress").hidden = templateBuilderStep === 0;
    $("templateBuilderProgress").textContent = templateBuilderStep ? builderCopy("step", { current: templateBuilderStep, total: stepCount }) : "";
  }
  const progress = $("templateBuilderSteps");
  if (progress) {
    progress.hidden = templateBuilderStep === 0;
    progress.setAttribute("aria-label", builderCopy("progress"));
    progress.querySelectorAll("[data-builder-progress-step]").forEach((segment) => {
      const step = Number(segment.dataset.builderProgressStep);
      segment.hidden = step > stepCount;
      segment.toggleAttribute("data-complete", step < templateBuilderStep);
      segment.setAttribute("aria-label", `${builderCopy("step", { current: step, total: stepCount })}: ${builderCopy(titles[step])}`);
      if (step === templateBuilderStep) segment.setAttribute("aria-current", "step");
      else segment.removeAttribute("aria-current");
    });
  }
  $("btnCloseNewTemplate")?.setAttribute("aria-label", builderCopy("close"));
  if ($("btnBuilderBack")) $("btnBuilderBack").hidden = templateBuilderStep === 0;
  const isEmptyReady = draft.creationKind === "empty" && templateBuilderStep === 1;
  const valid = getTemplateBuilderStepValidity();
  if ($("btnBuilderNext")) {
    $("btnBuilderNext").hidden = isEmptyReady || templateBuilderStep === 5;
    $("btnBuilderNext").disabled = !valid;
    $("btnBuilderNext").textContent = builderCopy("next");
  }
  if ($("btnCreateNewTemplate")) {
    $("btnCreateNewTemplate").hidden = !(isEmptyReady || templateBuilderStep === 5);
    $("btnCreateNewTemplate").disabled = !valid;
    $("btnCreateNewTemplate").textContent = builderCopy("create");
  }
  if ($("btnBuilderBack")) $("btnBuilderBack").textContent = builderCopy("back");
  if ($("btnCancelNewTemplate")) $("btnCancelNewTemplate").textContent = builderCopy("cancel");
  syncTemplateBuilderConditionalControls();
  // The shared selects render a button; keep its accessible name in sync with
  // the visible label, including after a language change.
  elNewTemplateModal?.querySelectorAll("select").forEach((select) => {
    const label = select.labels?.[0];
    const labelText = label?.querySelector(":scope > span")?.textContent || label?.textContent;
    if (labelText) select._customSelectButton?.setAttribute("aria-label", labelText.trim());
  });
  finishResize();
  if (stepChanged) {
    elNewTemplateModal?.querySelector(".templateWizard__content")?.scrollTo({ top: 0, behavior: "instant" });
    if (!elNewTemplateModal?.classList.contains("hidden")) {
      elNewTemplateModal?.querySelector(".templateWizard")?.focus({ preventScroll: true });
    }
  }
}
function initTemplatePresetBuilder() {
  const modal = elNewTemplateModal;
  if (!modal || modal.dataset.builderReady === "1") return;
  modal.dataset.builderReady = "1";
  modal.addEventListener("pointerdown", (event) => {
    const card = modal.querySelector(".templateWizard");
    if (!card?.contains(event.target)) return;
    const control = event.target.closest("button, input, select, textarea, label, a, [tabindex], [contenteditable]");
    if (!control || control === card) card.focus({ preventScroll: true });
  });
  $("btnCloseNewTemplate")?.addEventListener("click", closeNewTemplateModal);
  modal.querySelectorAll("[data-builder-kind]").forEach((button) => button.addEventListener("click", () => {
    templateBuilderDraft.creationKind = button.dataset.builderKind;
    renderTemplateBuilderStep();
  }));
  modal.querySelectorAll("[data-builder-source]").forEach((button) => button.addEventListener("click", () => {
    templateBuilderDraft.dataSourceMode = button.dataset.builderSource;
    renderTemplateBuilderStep();
  }));
  modal.querySelectorAll("[data-builder-sn-length]").forEach((button) => button.addEventListener("click", () => {
    const snValue = $("builderSnValue");
    if (!snValue) return;
    snValue.value = button.dataset.builderSnLength === "13" ? "0000000000000" : "000000";
    renderTemplateBuilderStep();
  }));
  modal.querySelectorAll("[data-builder-box-counter]").forEach((button) => button.addEventListener("click", () => {
    templateBuilderDraft.partyCode.withBoxCounter = button.dataset.builderBoxCounter === "true";
    renderTemplateBuilderStep();
  }));
  modal.querySelectorAll("[data-builder-party-gtin]").forEach((button) => button.addEventListener("click", () => {
    templateBuilderDraft.partyCode.gtinFieldName = button.dataset.builderPartyGtin;
    renderTemplateBuilderStep();
  }));
  modal.querySelectorAll("[data-builder-party-weight]").forEach((button) => button.addEventListener("click", () => {
    templateBuilderDraft.partyCode.withWeight = button.dataset.builderPartyWeight === "true";
    if (templateBuilderDraft.partyCode.withWeight) {
      templateBuilderDraft.dataMatrix.symbolSize = "24X24";
      const symbolSelect = $("builderSymbolSize");
      if (symbolSelect) symbolSelect.value = "24X24";
    }
    renderTemplateBuilderStep();
  }));
  modal.querySelectorAll("input, select").forEach((control) => control.addEventListener("change", () => {
    if (control === elNewTemplatePrinterModel) synchronizeTemplateBuilderPrinterModel(control.value);
    renderTemplateBuilderStep();
  }));
  $("btnBuilderNext")?.addEventListener("click", () => {
    if (!getTemplateBuilderStepValidity()) return;
    templateBuilderStep += 1;
    renderTemplateBuilderStep();
  });
  $("btnBuilderBack")?.addEventListener("click", () => {
    templateBuilderStep = Math.max(0, templateBuilderStep - 1);
    renderTemplateBuilderStep();
  });
  modal.addEventListener("keydown", (event) => {
    if (["Enter", " ", "ArrowDown"].includes(event.key) && event.target.matches(".customSelect__button") && activeCustomSelect?.selectEl?.closest("#newTemplateModal")) {
      const menu = $("customSelectMenu");
      (menu?.querySelector('[aria-selected="true"]') || menu?.querySelector(".customSelectOption"))?.focus();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (modal.classList.contains("hidden")) return;
    const targetModal = event.target.closest(".modal");
    if (targetModal && targetModal !== modal) return;
    const select = typeof activeCustomSelect !== "undefined" && activeCustomSelect?.selectEl?.closest("#newTemplateModal")
      ? activeCustomSelect.selectEl : null;
    const inMenu = select && event.target.closest("#customSelectMenu");
    if (select && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeCustomSelect();
      select._customSelectButton?.focus();
      return;
    }
    if (inMenu && ["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Enter" || event.key === " ") {
        document.activeElement?.click();
        select._customSelectButton?.focus();
      } else {
        const options = Array.from($("customSelectMenu").querySelectorAll(".customSelectOption"));
        const index = options.indexOf(document.activeElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1
          : (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
        options[next]?.focus();
      }
      return;
    }
    if (event.key === "Tab") {
      const origin = inMenu ? select._customSelectButton : document.activeElement;
      if (select) closeCustomSelect();
      const controls = getTemplateBuilderFocusableControls();
      const index = controls.indexOf(origin);
      const next = index < 0 ? (event.shiftKey ? controls.length - 1 : 0)
        : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
      event.preventDefault();
      controls[next]?.focus();
    } else if (event.target.matches('[role="radio"]') && ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const options = Array.from(event.target.closest('[role="radiogroup"]').querySelectorAll('[role="radio"]'));
      const index = options.indexOf(event.target);
      const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1
        : (index + (["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : -1) + options.length) % options.length;
      options[next]?.click();
      options[next]?.focus();
    } else if (event.key === "Enter" && event.target.matches("input[data-builder-field]")) {
      event.preventDefault();
      event.target.click();
    }
  }, true);
  if (typeof onUiLanguageChange === "function") onUiLanguageChange(renderTemplateBuilderStep);
}
function getPrinterTemplateTabs() {
  return tabsState.tabs.map(tab => {
    const active = tab.id === tabsState.activeTabId;
    const raw = active ? state : tab.templateState?.raw;
    return { id: tab.id, name: buildTemplateDownloadFilename(tab.title) || "template.ciff",
      active, dirty: !!tab.isDirty, hasDocument: !!(raw?.line1 && raw?.line2) };
  });
}
function updateTopbarDocumentInfo() {
  const titleElement = document.getElementById("topbarDocumentTitle");
  const dirtyElement = document.getElementById("topbarDocumentDirty");
  const metaElement = document.getElementById("topbarDocumentMeta");
  if (!titleElement || !dirtyElement || !metaElement) return;

  const activeTab = getActiveTemplateTab();
  const title = String(activeTab?.title ?? t("tabs.untitled")).trim() || t("tabs.untitled");
  const dirty = !!activeTab?.isDirty;
  const printerDetails = getTopbarPrinterDetails();
  const metaParts = [
    printerDetails.printerModel,
    printerDetails.headWidth,
    printerDetails.printMode
  ].filter(Boolean);

  titleElement.textContent = title;
  dirtyElement.hidden = !dirty;
  dirtyElement.setAttribute("aria-hidden", String(!dirty));
  dirtyElement.setAttribute("aria-label", dirty ? t("tabs.unsaved") : "");
  metaElement.textContent = metaParts.join(" · ") || "—";
}
function ensureActiveTemplateTabVisible() {
  if (!elTemplateTabsList) return;
  const activeElement = elTemplateTabsList.querySelector(".templateTab.is-active");
  if (!activeElement) return;

  const listRect = elTemplateTabsList.getBoundingClientRect();
  const activeRect = activeElement.getBoundingClientRect();

  if (activeRect.left < listRect.left) {
    elTemplateTabsList.scrollLeft = Math.max(
      0,
      elTemplateTabsList.scrollLeft - (listRect.left - activeRect.left)
    );
  } else if (activeRect.right > listRect.right) {
    // Align to a tab boundary; mandatory scroll snapping can otherwise round
    // a minimal right-edge adjustment backwards and leave the title clipped.
    elTemplateTabsList.scrollLeft += activeRect.left - listRect.left;
  }
}
function updateTemplateTabsScrollTail() {
  if (!elTemplateTabsList) return;
  const tail = elTemplateTabsList.querySelector(".templateTabs__scrollTail");
  const tabElements = [...elTemplateTabsList.querySelectorAll(".templateTab")];
  if (!tail || !tabElements.length) return;

  const styles = getComputedStyle(elTemplateTabsList);
  const gap = Number.parseFloat(styles.columnGap || styles.gap) || 0;
  const tabsWidth = tabElements.reduce((total, tab) => total + tab.getBoundingClientRect().width, 0)
    + gap * Math.max(0, tabElements.length - 1);

  if (tabsWidth <= elTemplateTabsList.clientWidth) {
    tail.hidden = true;
    tail.style.flexBasis = "0px";
    return;
  }

  const lastTabWidth = tabElements.at(-1)?.getBoundingClientRect().width ?? 0;
  tail.hidden = false;
  tail.style.flexBasis = `${Math.max(0, elTemplateTabsList.clientWidth - lastTabWidth - gap)}px`;
}
function snapTemplateTabsToNearestBoundary() {
  if (!elTemplateTabsList) return;
  const listRect = elTemplateTabsList.getBoundingClientRect();
  const currentScrollLeft = elTemplateTabsList.scrollLeft;
  const targets = [...elTemplateTabsList.querySelectorAll(".templateTab")].map((tab) => (
    currentScrollLeft + tab.getBoundingClientRect().left - listRect.left
  ));
  if (!targets.length) return;

  const nearestTarget = targets.reduce((nearest, target) => (
    Math.abs(target - currentScrollLeft) < Math.abs(nearest - currentScrollLeft) ? target : nearest
  ));
  elTemplateTabsList.scrollLeft = clamp(
    0,
    Math.max(0, elTemplateTabsList.scrollWidth - elTemplateTabsList.clientWidth),
    nearestTarget
  );
}
function updateTemplateTabMenuContent() {
  if (!elTemplateTabMenu) return;
  const source = templateTabMenuState?.source ?? "toolbar";
  const labels = {
    rename: t("tabs.rename"),
    close: source === "context" ? t("tabs.closePlain") : t("tabs.closeCurrent"),
    "close-others": t("tabs.closeOthers"),
    "close-right": t("tabs.closeRight"),
    "close-all": t("tabs.closeAll")
  };
  Object.entries(labels).forEach(([action, label]) => {
    const element = elTemplateTabMenu.querySelector(`[data-template-tab-menu-label="${action}"]`);
    if (element) element.textContent = label;
  });

  const referenceTabId = templateTabMenuState?.referenceTabId ?? tabsState.activeTabId;
  elTemplateTabMenu.querySelectorAll("[data-template-tab-action]").forEach((button) => {
    const action = button.dataset.templateTabAction;
    button.disabled = action === "rename"
      ? !tabsState.tabs.some((tab) => tab.id === referenceTabId)
      : getTemplateTabCloseIds(action, referenceTabId).length === 0;
  });
}
function positionTemplateTabMenu(anchor) {
  if (!elTemplateTabMenu) return;
  const margin = 8;
  const gap = 5;
  const menuRect = elTemplateTabMenu.getBoundingClientRect();
  let left;
  let top;

  if (anchor.type === "point") {
    left = anchor.x;
    top = anchor.y;
    if (top + menuRect.height > window.innerHeight - margin) top = anchor.y - menuRect.height;
  } else {
    const rect = anchor.element.getBoundingClientRect();
    left = rect.right - menuRect.width;
    top = rect.bottom + gap;
    if (top + menuRect.height > window.innerHeight - margin) top = rect.top - menuRect.height - gap;
  }

  left = clamp(margin, Math.max(margin, window.innerWidth - menuRect.width - margin), left);
  top = clamp(margin, Math.max(margin, window.innerHeight - menuRect.height - margin), top);
  elTemplateTabMenu.style.left = `${Math.round(left)}px`;
  elTemplateTabMenu.style.top = `${Math.round(top)}px`;
}
function updateCloseTemplateTabModalContent() {
  const operation = pendingCloseTemplateTabsOperation;
  if (!operation) return;
  const dirtyTabs = operation.tabIds
    .map((tabId) => tabsState.tabs.find((tab) => tab.id === tabId))
    .filter((tab) => tab?.isDirty);
  const isBatch = operation.tabIds.length > 1;

  if (isBatch) {
    if (elCloseTabModalTitle) elCloseTabModalTitle.textContent = t("dialog.closeTabs.title");
    if (elCloseTabModalMessage) {
      const count = dirtyTabs.length;
      const language = typeof getCurrentUiLanguage === "function" ? getCurrentUiLanguage() : "en";
      const useSingular = language === "ru"
        ? count % 10 === 1 && count % 100 !== 11
        : count === 1;
      const messageKey = useSingular ? "dialog.closeTabs.messageOne" : "dialog.closeTabs.message";
      elCloseTabModalMessage.textContent = t(messageKey, { count: dirtyTabs.length });
    }
    if (elBtnSaveAndCloseTab) elBtnSaveAndCloseTab.textContent = t("dialog.closeTabs.saveAll");
  } else {
    const tab = tabsState.tabs.find((item) => item.id === operation.tabIds[0]);
    if (elCloseTabModalTitle) {
      elCloseTabModalTitle.textContent = t("dialog.closeTab.title", { title: tab?.title ?? "" });
    }
    if (elCloseTabModalMessage) elCloseTabModalMessage.textContent = t("dialog.closeTab.message");
    if (elBtnSaveAndCloseTab) elBtnSaveAndCloseTab.textContent = t("dialog.save");
  }
}
function isReusableEmptyTemplateTab(tab) {
  return !!tab && !state.xmlDoc && !tab.isDirty && tabsState.tabs.length === 1;
}
function updateUndoRedoButtons() {
  $("btnUndo").disabled = history.undo.length <= 1;
  $("btnRedo").disabled = history.redo.length === 0;
}
