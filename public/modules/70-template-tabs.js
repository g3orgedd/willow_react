const TEMPLATE_TABS_STORAGE_KEY = "glyphXml.templateTabs.v1";
const TEMPLATE_TABS_STORAGE_VERSION = 4;
const TEMPLATE_TABS_LEGACY_STORAGE_VERSION = 1;
const TEMPLATE_TABS_CIFF_MODEL_LEGACY_STORAGE_VERSION = 2;
const TEMPLATE_TAB_PERSIST_DELAY_MS = 40;

let tabsState = { tabs: [], activeTabId: null };
let emptyTemplateState = null;
let templateTabRestoreInProgress = false;
let templateTabPersistTimer = null;
let templateTabPersistAfter = 0;
let templateTabsResizeObserver = null;
let templateTabsDragState = null;
let templateTabsSuppressClick = false;
let templateTabMenuState = null;
let pendingCloseTemplateTabsOperation = null;
let pendingSaveAndCloseTemplateTabs = null;
let templateTabRenameState = null;
let templateTabTooltipState = null;
let templateTabTooltipTimer = null;
let templateTabTooltipElement = null;
let templateTabTooltipObserver = null;

// Read the same physical workspace dimensions as the Size panel, including
// literal zero. ImageWidth/Height describe used bounds, not this workspace.
function getTemplateTabMetadata(tab) {
  const hasDocument = tab.id === tabsState.activeTabId
    ? !!state.xmlDoc
    : !!tab.templateState?.raw?.line2;
  let editor = hasDocument ? state : {};
  if (hasDocument && tab.id !== tabsState.activeTabId) {
    try {
      editor = JSON.parse(tab.templateState?.editorSnapshot || "{}");
    } catch {
      editor = {};
    }
  }
  const dimension = (axis) => {
    const subImage = editor?.subImage;
    for (const value of [subImage?.[`workspace${axis}`], subImage?.[`max${axis}`], subImage?.[axis.toLowerCase()]]) {
      if (value == null || value === "") continue;
      const number = Number(value);
      if (Number.isFinite(number) && number >= 0) return internalToMm(number);
    }
    return null;
  };
  return {
    title: tab.title,
    printerModel: getTopbarPrinterDetails(editor?.docMeta ?? {}).printerModel || "—",
    widthMm: dimension("Width"),
    heightMm: dimension("Height"),
    objectCount: Array.isArray(editor?.fields) ? editor.fields.length : 0,
    isDirty: !!tab.isDirty
  };
}

function getTemplateTabElement(tabId) {
  return [...elTemplateTabsList.querySelectorAll(".templateTab")]
    .find((item) => item.dataset.templateTabId === tabId);
}

function hideTemplateTabTooltip() {
  clearTimeout(templateTabTooltipTimer);
  templateTabTooltipTimer = null;
  templateTabTooltipState?.anchor.removeAttribute("aria-describedby");
  templateTabTooltipState = null;
  templateTabTooltipElement?.classList.add("hidden");
  templateTabTooltipObserver?.disconnect();
}

function templateTabOverlaysBlocked() {
  return !!templateTabsDragState || !!templateTabRenameState || !!templateTabMenuState
    || !!document.querySelector(".modal:not(.hidden)");
}

function updateTemplateTabTooltip() {
  if (!templateTabTooltipState || !templateTabTooltipElement) return;
  const { tabId, anchor } = templateTabTooltipState;
  const tab = tabsState.tabs.find((item) => item.id === tabId);
  if (!tab || !anchor.isConnected || templateTabOverlaysBlocked()) {
    hideTemplateTabTooltip();
    return;
  }
  const metadata = getTemplateTabMetadata(tab);
  const language = getCurrentUiLanguage();
  const format = new Intl.NumberFormat(language === "ru" ? "ru-RU" : "en-US", { maximumFractionDigits: 2 });
  const size = metadata.widthMm == null || metadata.heightMm == null
    ? "—"
    : `${format.format(metadata.widthMm)} × ${format.format(metadata.heightMm)} ${t("tabs.info.mm")}`;
  const signature = JSON.stringify([metadata, language]);
  if (templateTabTooltipState.signature !== signature) {
    templateTabTooltipState.signature = signature;
    const title = document.createElement("div");
    title.className = "templateTabTooltip__title";
    title.textContent = metadata.title;
    const details = document.createElement("dl");
    details.className = "templateTabTooltip__details";
    for (const [label, value] of [
      [t("tabs.info.printer"), metadata.printerModel],
      [t("tabs.info.size"), size],
      [t("tabs.info.objects"), format.format(metadata.objectCount)],
      [t("tabs.info.changes"), t(metadata.isDirty ? "tabs.info.unsaved" : "tabs.info.saved")]
    ]) {
      const term = document.createElement("dt");
      term.textContent = label;
      const description = document.createElement("dd");
      description.textContent = value;
      details.append(term, description);
    }
    templateTabTooltipElement.replaceChildren(title, details);
  }
  const rect = anchor.getBoundingClientRect();
  const card = templateTabTooltipElement.getBoundingClientRect();
  const left = clamp(8, Math.max(8, window.innerWidth - card.width - 8), rect.left);
  // Prefer below the strip, outside all of its buttons and overflow clipping.
  const top = rect.bottom + card.height + 6 <= window.innerHeight - 8
    ? rect.bottom + 6
    : Math.max(8, rect.top - card.height - 6);
  templateTabTooltipElement.style.left = `${Math.round(left)}px`;
  templateTabTooltipElement.style.top = `${Math.round(top)}px`;
}

function scheduleTemplateTabTooltip(tabId, anchor) {
  hideTemplateTabTooltip();
  if (templateTabOverlaysBlocked()) return;
  templateTabTooltipState = { tabId, anchor };
  templateTabTooltipTimer = window.setTimeout(() => {
    templateTabTooltipTimer = null;
    if (!anchor.isConnected || templateTabOverlaysBlocked()) {
      hideTemplateTabTooltip();
      return;
    }
    if (!templateTabTooltipElement) {
      templateTabTooltipElement = document.createElement("div");
      templateTabTooltipElement.id = "templateTabTooltip";
      templateTabTooltipElement.className = "templateTabTooltip hidden";
      templateTabTooltipElement.setAttribute("role", "tooltip");
      document.body.appendChild(templateTabTooltipElement);
    }
    templateTabTooltipElement.classList.remove("hidden");
    anchor.setAttribute("aria-describedby", "templateTabTooltip");
    updateTemplateTabTooltip();
    templateTabTooltipObserver ??= new MutationObserver(() => {
      if (document.querySelector(".modal:not(.hidden)")) hideTemplateTabTooltip();
    });
    // Observe only modal visibility while open; no polling or mousemove work.
    templateTabTooltipObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    document.querySelectorAll(".modal").forEach((modal) => {
      templateTabTooltipObserver.observe(modal, { attributes: true, attributeFilter: ["class"] });
    });
  }, 400);
}

function finishTemplateTabRename({ apply = true, restoreFocus = false } = {}) {
  const rename = templateTabRenameState;
  if (!rename) return;
  templateTabRenameState = null;
  const tab = tabsState.tabs.find((item) => item.id === rename.tabId);
  const title = normalizeTemplateTabTitle(rename.input.value, "");
  if (apply && title && tab && title !== tab.title) {
    tab.title = title;
    // A tab label is session metadata, outside XML, history and dirty state.
    writeTemplateTabsToStorage();
  }
  rename.input.remove();
  rename.item.classList.remove("is-renaming");
  rename.item.style.width = "";
  renderTemplateTabs();
  if (restoreFocus) rename.item.querySelector(".templateTab__activate")?.focus({ preventScroll: true });
}

function startTemplateTabRename(tabId) {
  finishTemplateTabsDrag({ snap: false });
  hideTemplateTabTooltip();
  closeTemplateTabMenu();
  if (templateTabRenameState?.tabId === tabId) return;
  finishTemplateTabRename();
  const tab = tabsState.tabs.find((item) => item.id === tabId);
  const item = getTemplateTabElement(tabId);
  if (!tab || !item) return;
  const title = item.querySelector(".templateTab__title");
  const bounds = item.getBoundingClientRect();
  const titleBounds = title.getBoundingClientRect();
  item.style.width = `${bounds.width}px`;
  const input = document.createElement("input");
  input.type = "text";
  input.className = "templateTab__rename";
  input.value = tab.title;
  input.setAttribute("aria-label", t("tabs.rename"));
  input.style.font = getComputedStyle(title).font;
  input.style.left = `${titleBounds.left - bounds.left}px`;
  input.style.width = `${titleBounds.width}px`;
  templateTabRenameState = { tabId, input, item };
  item.classList.add("is-renaming");
  item.appendChild(input);
  input.addEventListener("pointerdown", (event) => event.stopPropagation());
  input.addEventListener("dblclick", (event) => event.stopPropagation());
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) {
      event.stopPropagation();
      return;
    }
    if (event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      finishTemplateTabRename({ apply: false, restoreFocus: true });
    } else if (event.key === "Enter") {
      event.stopPropagation();
      event.preventDefault();
      if (normalizeTemplateTabTitle(input.value, "")) {
        finishTemplateTabRename({ restoreFocus: true });
      } else {
        input.setAttribute("aria-invalid", "true");
      }
    } else if (matchesPrimaryShortcut(event, "KeyS", "s")) {
      finishTemplateTabRename();
    }
  });
  input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
  input.addEventListener("blur", () => finishTemplateTabRename());
  input.focus({ preventScroll: true });
  input.select();
}

function getTemplateTabCloseIds(action, referenceTabId, tabs = tabsState.tabs) {
  const index = tabs.findIndex((tab) => tab.id === referenceTabId);
  if (action === "close-all") return tabs.map((tab) => tab.id);
  if (index < 0) return [];
  if (action === "close") return [referenceTabId];
  if (action === "close-others") return tabs.filter((tab) => tab.id !== referenceTabId).map((tab) => tab.id);
  if (action === "close-right") return tabs.slice(index + 1).map((tab) => tab.id);
  return [];
}

function getNextActiveTemplateTabIdAfterClose(tabs, activeTabId, tabIds) {
  const closeIds = new Set(tabIds);
  if (!closeIds.has(activeTabId)) {
    return tabs.some((tab) => tab.id === activeTabId) ? activeTabId : null;
  }

  const activeIndex = tabs.findIndex((tab) => tab.id === activeTabId);
  for (let index = activeIndex + 1; index < tabs.length; index += 1) {
    if (!closeIds.has(tabs[index].id)) return tabs[index].id;
  }
  for (let index = activeIndex - 1; index >= 0; index -= 1) {
    if (!closeIds.has(tabs[index].id)) return tabs[index].id;
  }
  return null;
}

function cloneTemplateTabValue(value) {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function upgradeTemplateSnapshotXmlGeometry(snapshot, raw) {
  if (!snapshot?.subImage || !raw?.line2) return;
  const sourceLine2 = String(snapshot.sourceXml?.line2 ?? raw.line2);
  const subHeader = sourceLine2.match(/<SubHeader\b[^>]*>[\s\S]*?<\/SubHeader>/i)?.[0];
  if (!subHeader) return;
  const legacyResolution = !Object.prototype.hasOwnProperty.call(snapshot.subImage, "yRes");
  if (legacyResolution) {
    const yRes = getPersistedTemplateNumber(subHeader, "YRes");
    snapshot.subImage.yRes = yRes != null && yRes > 0 ? yRes : null;
    // Older imports treated a literal Max=0 as missing and substituted Image.
    // Repair only that recognizable legacy fallback, retaining user resizes.
    for (const [axis, imageKey] of [["Width", "width"], ["Height", "height"]]) {
      const rawMax = getPersistedTemplateNumber(subHeader, `MaxImage${axis}`);
      const rawImage = getPersistedTemplateNumber(subHeader, `Image${axis}`);
      const workspaceKey = `workspace${axis}`;
      const maxKey = `max${axis}`;
      const workspace = snapshot.subImage[workspaceKey] ?? snapshot.subImage[maxKey];
      if (rawMax === 0 && (Number(workspace) === rawImage || Number(workspace) === 0)) {
        snapshot.subImage[workspaceKey] = 0;
        snapshot.subImage[maxKey] = 0;
      }
    }
  }
  if (snapshot.docMeta && snapshot.docMeta.units == null) snapshot.docMeta.units = 0;
}

function attachTemplateSnapshotSourceXml(snapshotText, raw) {
  if (typeof snapshotText !== "string" || typeof raw?.line1 !== "string" || typeof raw?.line2 !== "string") {
    return snapshotText;
  }
  try {
    const snapshot = JSON.parse(snapshotText);
    if (!snapshot || typeof snapshot !== "object") return snapshotText;
    upgradeTemplateSnapshotXmlGeometry(snapshot, raw);
    if (snapshot.sourceXml != null) return JSON.stringify(snapshot);
    if (typeof DOMParser === "function" && Array.isArray(snapshot.fields) && raw.line2) {
      const doc = new DOMParser().parseFromString(`${raw.line1}\n${raw.line2}`, "text/xml");
      if (!doc.querySelector("parsererror")) {
        const subImage = doc.querySelector("ImageDesign > SubImage");
        const sourceFields = new Map(Array.from(subImage?.children || [])
          .filter(node => node.tagName === "Field")
          .map(node => [node.getAttribute("Name"), node]));
        snapshot.fields.forEach(field => {
          if (field.sourceName === null) return;
          const source = sourceFields.get(field.sourceName ?? field.name);
          // The legacy importer invented Ln=1; there was no Ln editor. Restore
          // source absence without touching explicit source values or new data.
          if (source && !Array.from(source.children || []).some(node => node.tagName === "Ln")) {
            field.ln = null;
          }
        });
      }
    }
    // Legacy histories shared the tab's raw document. Record that baseline
    // before a later save replaces it; newer entries retain their own source.
    snapshot.sourceXml = { line1: raw.line1, line2: raw.line2 };
    return JSON.stringify(snapshot);
  } catch {
    return snapshotText;
  }
}

function attachTemplateStateSnapshotSources(templateState) {
  if (!templateState) return templateState;
  const history = { ...(templateState.history || {}) };
  for (const branch of ["undo", "redo"]) {
    if (Array.isArray(history[branch])) {
      history[branch] = history[branch].map(snapshot => attachTemplateSnapshotSourceXml(snapshot, templateState.raw));
    }
  }
  return {
    ...templateState,
    editorSnapshot: attachTemplateSnapshotSourceXml(templateState.editorSnapshot, templateState.raw),
    history
  };
}

function getPersistedTemplateNumber(line2, tagName) {
  const match = String(line2 ?? "").match(new RegExp(`<${tagName}(?:\\s[^>]*)?>([^<]*)<\\/${tagName}>`, "i"));
  if (!match || !match[1].trim()) return null;
  const value = Number(match?.[1]?.trim());
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function getPersistedDesignedFor(line2) {
  const header = String(line2 ?? "").match(/<Header\b[^>]*>/i)?.[0] ?? "";
  return String(header.match(/\sDesignedFor\s*=\s*(["'])([\s\S]*?)\1/i)?.[2] ?? "").trim();
}

function getPrinterModelFromDesignedFor(value) {
  return String(value ?? "")
    .replace(/\s*-\s*(Intermittent|Continuous)\s*$/i, "")
    .trim();
}

function migrateLegacyTemplateSnapshotDimensions(snapshotText, rawLine2, { version = 3 } = {}) {
  if (typeof snapshotText !== "string" || !snapshotText) {
    return { snapshot: snapshotText, changed: false };
  }
  if (!/<SubImage\b/i.test(String(rawLine2 ?? ""))) {
    return { snapshot: snapshotText, changed: false };
  }

  let snapshot;
  try {
    snapshot = JSON.parse(snapshotText);
  } catch {
    return { snapshot: snapshotText, changed: false };
  }
  if (!snapshot?.subImage || typeof snapshot.subImage !== "object") {
    return { snapshot: snapshotText, changed: false };
  }

  // Undo entries may predate a save and retain a different source document.
  // Resolve dimensions against that entry's own baseline, not the active tab.
  const sourceLine2 = String(snapshot.sourceXml?.line2 ?? rawLine2);
  if (!/<SubHeader\b/i.test(sourceLine2)) return { snapshot: snapshotText, changed: false };
  const rawDesignedFor = getPersistedDesignedFor(sourceLine2);
  const snapshotDesignedFor = String(snapshot.docMeta?.designedFor ?? "").trim();
  const effectiveDesignedFor = snapshotDesignedFor || rawDesignedFor;
  const printerModel = getPrinterModelFromDesignedFor(effectiveDesignedFor);
  const capabilities = typeof getKnownPrinterCapabilities === "function"
    ? getKnownPrinterCapabilities(printerModel)
    : null;
  const subImage = snapshot.subImage;
  const previous = JSON.stringify(subImage);
  const targetChanged = !!snapshotDesignedFor && !!rawDesignedFor && snapshotDesignedFor !== rawDesignedFor;
  const positiveDimension = value => value != null && value !== "" &&
    Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
  let contentChanged = false;
  for (const [axis, imageTag, maxTag, capabilityKey] of [
    ["Width", "ImageWidth", "MaxImageWidth", "maxImageWidth"],
    ["Height", "ImageHeight", "MaxImageHeight", "maxImageHeight"]
  ]) {
    const rawImage = getPersistedTemplateNumber(sourceLine2, imageTag);
    const rawMax = getPersistedTemplateNumber(sourceLine2, maxTag);
    const workspaceKey = `workspace${axis}`;
    const maxKey = `max${axis}`;
    const imageKey = axis.toLowerCase();
    const workspace = positiveDimension(subImage[workspaceKey]);
    const snapshotMax = positiveDimension(subImage[maxKey]);
    // v2/v3 initialized workspace from Image*. A matching value is derived
    // content size, not evidence of a user resize. Preserve independent edits.
    const explicitWorkspace = workspace != null && workspace !== rawImage;
    const legacyMaxEdit = version === TEMPLATE_TABS_LEGACY_STORAGE_VERSION &&
      !targetChanged && rawMax != null && snapshotMax != null && snapshotMax !== rawMax;
    const editedSize = explicitWorkspace ? workspace : (legacyMaxEdit ? snapshotMax : null);
    const physicalSize = editedSize ?? rawMax ?? rawImage ?? snapshotMax ??
      positiveDimension(subImage[imageKey]) ?? positiveDimension(capabilities?.[capabilityKey]);
    if (physicalSize == null) continue;
    subImage[workspaceKey] = physicalSize;
    // Persist an Image* fallback as well; retaining an old profile repair here
    // would enlarge this workspace again after saving and reopening the file.
    subImage[maxKey] = physicalSize;
    contentChanged ||= editedSize != null && editedSize !== rawMax;
    contentChanged ||= rawMax == null && snapshotMax !== physicalSize;
  }
  const changed = JSON.stringify(subImage) !== previous;
  return { snapshot: changed ? JSON.stringify(snapshot) : snapshotText, changed, contentChanged };
}

function decodePersistedXmlAttribute(value) {
  return String(value ?? "")
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(parseInt(code, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function getPersistedXmlAttribute(openTag, name) {
  const escapedName = String(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(openTag ?? "").match(new RegExp(`\\s${escapedName}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "i"));
  return match ? decodePersistedXmlAttribute(match[2]) : null;
}

function collectPersistedNamedBlocks(rawLine2, tagName) {
  const escapedTag = String(tagName).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const expression = new RegExp(`<${escapedTag}\\b[^>]*>[\\s\\S]*?<\\/${escapedTag}>`, "g");
  const result = new Map();
  for (const block of String(rawLine2 ?? "").match(expression) || []) {
    const openTag = block.match(new RegExp(`^<${escapedTag}\\b[^>]*>`))?.[0] || "";
    const name = getPersistedXmlAttribute(openTag, "Name");
    if (name != null && !result.has(name)) result.set(name, block);
  }
  return result;
}

function inferLegacySnapshotDataMatrixStructureDirty(field, sourceBlock) {
  const segments = field?.barcode?.dataMatrix?.segments;
  if (!Array.isArray(segments) || !sourceBlock) return !!field?.barcode?.dataMatrix;
  const dataBlock = sourceBlock.match(/<Data(?:\s[^>]*)?>[\s\S]*?<\/Data>/)?.[0] || "";
  if (!dataBlock) return true;
  const sourceSegments = (dataBlock.match(/<Object\b[^>]*>[\s\S]*?<\/Object>/g) || [])
    .map((objectBlock, position) => {
      const openTag = objectBlock.match(/^<Object\b[^>]*>/)?.[0] || "";
      const rawIndex = getPersistedXmlAttribute(openTag, "Index");
      const parsedIndex = rawIndex == null ? position : Number.parseInt(rawIndex, 10);
      const sourceTag = objectBlock.match(/<SrcField\b[^>]*>/)?.[0] || "";
      return {
        order: Number.isFinite(parsedIndex) ? parsedIndex : position,
        position,
        srcField: sourceTag ? String(getPersistedXmlAttribute(sourceTag, "SrcFieldName") ?? "") : null
      };
    })
    .sort((left, right) => (left.order - right.order) || (left.position - right.position));
  if (sourceSegments.length !== segments.length) return true;
  return sourceSegments.some((sourceSegment, index) => (
    sourceSegment.srcField !== (segments[index]?.srcField ?? null)
  ));
}

function migrateLegacyTemplateSnapshotCiffModel(snapshotText, rawLine2) {
  if (typeof snapshotText !== "string" || !snapshotText) {
    return { snapshot: snapshotText, changed: false };
  }
  let snapshot;
  try {
    snapshot = JSON.parse(snapshotText);
  } catch {
    return { snapshot: snapshotText, changed: false };
  }

  let changed = false;
  const rawFields = collectPersistedNamedBlocks(rawLine2, "Field");
  (snapshot.fields || []).forEach((field) => {
    if (field.sourceName === undefined) {
      field.sourceName = rawFields.has(field.name) ? field.name : null;
      changed = true;
    }
    const key = field.fldType === 'ComplexText' ? 'block' : field.fldType === 'Barcode' && field.sourceName != null ? 'barcode' : null;
    if (key && !field[key] && typeof DOMParser === 'function' && typeof parseFieldNode === 'function') {
      const sourceBlock = rawFields.get(field.sourceName ?? field.name);
      const source = sourceBlock ? new DOMParser().parseFromString(sourceBlock, 'text/xml').documentElement : null;
      const model = source && parseFieldNode(source)[key];
      if (model && (key === 'block' || model.code128 || model.qr)) {
        field[key] = model;
        if (key === 'barcode') field.text = null;
        changed = true;
      }
    }
    const code = field.barcode?.code128;
    const missingCodeOptions = code && field.sourceName != null
      ? ["bearerBars", "bearerBox", "hGauge", "bearerSize", "qmSize"].filter(key => code[key] === undefined) : [];
    if (missingCodeOptions.length && typeof DOMParser === "function" && typeof parseFieldNode === "function") {
      const sourceBlock = rawFields.get(field.sourceName);
      const source = sourceBlock ? new DOMParser().parseFromString(sourceBlock, "text/xml").documentElement : null;
      const imported = source && parseFieldNode(source).barcode?.code128;
      if (imported) {
        for (const key of missingCodeOptions) code[key] = imported[key];
        changed = true;
      }
    }
    const dataMatrix = field.barcode?.dataMatrix;
    if (dataMatrix && typeof dataMatrix.structureDirty !== "boolean") {
      const sourceBlock = rawFields.get(field.sourceName ?? field.name) || null;
      dataMatrix.structureDirty = inferLegacySnapshotDataMatrixStructureDirty(field, sourceBlock);
      changed = true;
    }
  });

  const rawOffsets = collectPersistedNamedBlocks(rawLine2, "DateOffset");
  (snapshot.dateOffsets || []).forEach((offset) => {
    if (offset.sourceName !== undefined) return;
    offset.sourceName = rawOffsets.has(offset.name) ? offset.name : null;
    changed = true;
  });
  return { snapshot: changed ? JSON.stringify(snapshot) : snapshotText, changed };
}

function createPersistedTemplateFingerprint(templateState) {
  const raw = templateState?.raw || {};
  if (!raw.line1 || !raw.line2 || !templateState?.editorSnapshot) return null;
  try {
    const restored = JSON.parse(templateState.editorSnapshot);
    // Match snapshotState() property order and restore defaults exactly. The
    // fingerprint is a JSON string, so semantically equal objects with legacy
    // key order would otherwise be reported as dirty.
    const editorState = {
      docMeta: restored.docMeta,
      subImage: restored.subImage,
      dateOffsets: Array.isArray(restored.dateOffsets) ? restored.dateOffsets : [],
      dateOffsetsLoaded: !!restored.dateOffsetsLoaded,
      dateOffsetsDirty: !!restored.dateOffsetsDirty,
      fields: (restored.fields || []).map((field) => ({
        sourceName: field.sourceName ?? null,
        name: field.name,
        fldType: field.fldType,
        printed: field.printed,
        geom: field.geom,
        orientation: [0, 90, 180, 270].includes(Number(field.orientation)) ? Number(field.orientation) : 0,
        ln: field.ln,
        calcData: field.calcData,
        data: field.data,
        text: field.text,
        barcode: field.barcode,
        ...(field.graphic ? { graphic: field.graphic } : {}),
        ...(field.block ? { block: field.block } : {})
      })),
      selectedName: restored.selectedName,
      selectedNames: Array.isArray(restored.selectedNames)
        ? restored.selectedNames.slice()
        : (restored.selectedName ? [restored.selectedName] : []),
      showHiddenOnCanvas: restored.showHiddenOnCanvas,
      gridMm: [1, 3, 5, 10].includes(Number(restored.gridMm)) ? Number(restored.gridMm) : 1,
      validation: restored.validation
    };
    delete editorState.selectedName;
    delete editorState.selectedNames;
    delete editorState.showHiddenOnCanvas;
    delete editorState.validation;
    return JSON.stringify({
      line1: String(raw.line1),
      line2: String(raw.line2),
      editorState
    });
  } catch {
    return null;
  }
}

function migrateLegacyTemplateStateDimensions(templateState, { version = 3 } = {}) {
  const migrated = cloneTemplateTabValue(templateState);
  const rawLine2 = String(migrated?.raw?.line2 ?? "");
  const editorDimensions = migrateLegacyTemplateSnapshotDimensions(migrated?.editorSnapshot, rawLine2, { version });
  const editorModel = migrateLegacyTemplateSnapshotCiffModel(editorDimensions.snapshot, rawLine2);
  if (editorModel.snapshot !== undefined) migrated.editorSnapshot = editorModel.snapshot;

  let historyChanged = false;
  for (const branch of ["undo", "redo"]) {
    if (!Array.isArray(migrated?.history?.[branch])) continue;
    migrated.history[branch] = migrated.history[branch].map((snapshot) => {
      const dimensions = migrateLegacyTemplateSnapshotDimensions(snapshot, rawLine2, { version });
      const model = migrateLegacyTemplateSnapshotCiffModel(dimensions.snapshot, rawLine2);
      historyChanged ||= dimensions.changed || model.changed;
      return model.snapshot;
    });
  }
  const withSources = attachTemplateStateSnapshotSources(migrated);
  const sourceModelChanged = createPersistedTemplateFingerprint(migrated) !== createPersistedTemplateFingerprint(withSources);
  return {
    templateState: withSources,
    currentChanged: !!editorDimensions.contentChanged,
    schemaChanged: editorDimensions.changed || editorModel.changed || sourceModelChanged,
    changed: editorDimensions.changed || editorModel.changed || historyChanged || sourceModelChanged
  };
}

function migrateStoredTemplateTabsPayload(stored) {
  if (!stored || typeof stored !== "object") return null;
  if (stored.version === TEMPLATE_TABS_STORAGE_VERSION) {
    if (!Array.isArray(stored.tabs)) return stored;
    return {
      ...stored,
      tabs: stored.tabs.map(tab => {
        if (!tab?.templateState) return tab;
        const templateState = attachTemplateStateSnapshotSources(tab.templateState);
        const before = createPersistedTemplateFingerprint(tab.templateState);
        const after = createPersistedTemplateFingerprint(templateState);
        return {
          ...tab,
          templateState,
          savedFingerprint: !tab.isDirty && before !== after ? (after ?? tab.savedFingerprint) : tab.savedFingerprint
        };
      })
    };
  }
  if (
    ![TEMPLATE_TABS_LEGACY_STORAGE_VERSION, TEMPLATE_TABS_CIFF_MODEL_LEGACY_STORAGE_VERSION, 3].includes(stored.version) ||
    !Array.isArray(stored.tabs)
  ) return null;

  return {
    ...stored,
    version: TEMPLATE_TABS_STORAGE_VERSION,
    tabs: stored.tabs.map((tab) => {
      if (!tab?.templateState) return tab;
      const migration = migrateLegacyTemplateStateDimensions(tab.templateState, {
        version: stored.version
      });
      const migratedFingerprint = (
        !migration.currentChanged && migration.schemaChanged && !tab.isDirty
      ) ? createPersistedTemplateFingerprint(migration.templateState) : null;
      return {
        ...tab,
        templateState: migration.templateState,
        isDirty: migration.currentChanged ? true : !!tab.isDirty,
        savedFingerprint: migration.currentChanged
          ? null
          : (migratedFingerprint ?? tab.savedFingerprint)
      };
    })
  };
}

function createTemplateTabId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `template-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`;
}

function normalizeTemplateTabTitle(value, fallback = t("tabs.untitled")) {
  const raw = String(value ?? "").trim().replace(/^.*[\\/]/, "");
  const withoutExtension = raw.replace(/\.(ciff|xml)$/i, "").trim();
  return withoutExtension || fallback;
}

function getNextUntitledTemplateTitle() {
  const base = t("tabs.untitled");
  const used = new Set(tabsState.tabs.map((tab) => tab.title));
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

function getActiveTemplateTab() {
  return tabsState.tabs.find((tab) => tab.id === tabsState.activeTabId) ?? null;
}

function getPrinterTemplateTabs() {
  return tabsState.tabs.map(tab => {
    const active = tab.id === tabsState.activeTabId;
    const raw = active ? state : tab.templateState?.raw;
    return { id: tab.id, name: buildTemplateDownloadFilename(tab.title) || "template.ciff",
      active, dirty: !!tab.isDirty, hasDocument: !!(raw?.line1 && raw?.line2) };
  });
}

function prepareTemplateTabForPrinter(tabId) {
  const tab = tabsState.tabs.find(item => item.id === tabId);
  if (!tab) throw new Error(getCurrentUiLanguage() === "ru" ? "Вкладка шаблона уже закрыта." : "The template tab has been closed.");
  const active = tab.id === tabsState.activeTabId;
  const raw = active ? state : tab.templateState?.raw;
  const snapshot = active ? snapshotState() : tab.templateState?.editorSnapshot;
  if (!raw?.line1 || !raw?.line2 || !snapshot) throw new Error(getCurrentUiLanguage() === "ru" ? "Сначала откройте или создайте шаблон." : "Open or create a template first.");
  const liveState = state;
  const wasRestoring = templateTabRestoreInProgress;
  try {
    templateTabRestoreInProgress = true;
    // Serialize a detached state synchronously. Never switch tabs, replace
    // their snapshots/history, render a background document, or mark it saved.
    state = { ...liveState, line1: raw.line1, line2: raw.line2,
      xmlText: raw.xmlText, lineEnding: raw.lineEnding, xmlDoc: parseTemplateTabXmlDocument(raw) };
    restoreFromSnapshot(snapshot, { render: false });
    return prepareTemplateForPrinter(buildTemplateDownloadFilename(tab.title));
  } finally { state = liveState; templateTabRestoreInProgress = wasRestoring; }
}

function captureTemplateTabForHistory(tabId) {
  const tab = tabsState.tabs.find(item => item.id === tabId);
  if (!tab) throw new Error('Template tab not found.');
  const raw = tab.id === tabsState.activeTabId ? state : tab.templateState?.raw;
  const snapshot = tab.id === tabsState.activeTabId ? snapshotState() : tab.templateState?.editorSnapshot;
  if (!raw?.line1 || !raw?.line2 || !snapshot) throw new Error('No template.');
  const liveState = state, wasRestoring = templateTabRestoreInProgress;
  try {
    templateTabRestoreInProgress = true;
    state = { ...liveState, line1: raw.line1, line2: raw.line2,
      xmlText: raw.xmlText, lineEnding: raw.lineEnding, xmlDoc: parseTemplateTabXmlDocument(raw) };
    restoreFromSnapshot(snapshot, { render: false });
    return { name: buildTemplateDownloadFilename(tab.title), xml: patchXmlLosslessV2() };
  } finally { state = liveState; templateTabRestoreInProgress = wasRestoring; }
}
globalThis.captureTemplateTabForHistory = captureTemplateTabForHistory;

function getTopbarPrinterDetails(docMeta = state.docMeta) {
  const designedFor = String(docMeta?.designedFor ?? "").trim();
  const designedForMatch = designedFor.match(/^(.*?)(?:\s*-\s*(Intermittent|Continuous))$/i);
  const rawPrinterModel = String(docMeta?.printerModel || designedForMatch?.[1] || designedFor).trim();
  const headWidthMatch = (rawPrinterModel || designedFor).match(/\(\s*([\d.,]+)\s*mm\s*\)/i);
  const printerModel = rawPrinterModel
    .replace(/\(\s*[\d.,]+\s*mm\s*\)/i, "")
    .trim();
  const headWidth = headWidthMatch
    ? `${headWidthMatch[1].replace(",", ".")} mm`
    : "";
  const rawPrintMode = String(docMeta?.printMode || designedForMatch?.[2] || "").trim();
  const printMode = EMPTY_TEMPLATE_PRINT_MODES.find(
    (mode) => mode.toLowerCase() === rawPrintMode.toLowerCase()
  ) || "";
  return { printerModel, headWidth, printMode };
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

function createCurrentTemplateContentFingerprint(snapshot = null) {
  if (!state.xmlDoc || !state.line1 || !state.line2) return "__empty_template__";
  const editorState = JSON.parse(snapshot ?? snapshotState());
  // Raw XML is already included below. Snapshot bookkeeping must not change
  // the content fingerprint of a saved tab restored from an older session.
  delete editorState.sourceXml;
  delete editorState.selectedName;
  delete editorState.selectedNames;
  delete editorState.showHiddenOnCanvas;
  delete editorState.validation;
  return JSON.stringify({
    line1: state.line1,
    line2: state.line2,
    editorState
  });
}

function captureCurrentTemplateView() {
  return {
    zoomPct: Number.isFinite(Number(zoomPct)) ? Number(zoomPct) : 100,
    stageX: stage ? Number(stage.x()) : 20,
    stageY: stage ? Number(stage.y()) : 20,
    gridMm: GRID_SIZE_OPTIONS.includes(Number(state.gridMm)) ? Number(state.gridMm) : GRID_MM,
    moveStep: normalizeMoveStep(state.moveStep),
    gridEnabled: !!elToggleGrid?.checked,
    snapEnabled: !!elToggleSnap?.checked,
    alignEnabled: !!elToggleAlign?.checked,
    mobilePanMode: !!isMobilePanMode
  };
}

function captureCurrentTemplateState(snapshot = snapshotState()) {
  const raw = {
    xmlText: state.xmlText ?? "",
    line1: state.line1 ?? "",
    line2: state.line2 ?? "",
    lineEnding: state.lineEnding ?? "\r\n"
  };
  // Live snapshots already carry their own XML and current geometry. Older
  // entries can still occur in a mixed history and need the source upgrade.
  const withSource = text => {
    let entry;
    try { entry = JSON.parse(text); } catch { return text; }
    if (entry?.sourceXml != null && (!entry.subImage ||
        (Object.hasOwn(entry.subImage, "yRes") && (!entry.docMeta || entry.docMeta.units != null)))) {
      return text;
    }
    return attachTemplateSnapshotSourceXml(text, raw);
  };
  return {
    raw,
    editorSnapshot: withSource(snapshot),
    history: {
      undo: Array.isArray(history.undo) ? history.undo.map(withSource) : [],
      redo: Array.isArray(history.redo) ? history.redo.map(withSource) : []
    },
    view: captureCurrentTemplateView()
  };
}

function captureActiveTemplateTab() {
  if (templateTabRestoreInProgress) return null;
  const tab = getActiveTemplateTab();
  if (!tab) return null;

  const snapshot = snapshotState();
  tab.templateState = captureCurrentTemplateState(snapshot);
  const fingerprint = createCurrentTemplateContentFingerprint(snapshot);
  tab.isDirty = tab.savedFingerprint == null
    ? fingerprint !== "__empty_template__"
    : fingerprint !== tab.savedFingerprint;
  return tab;
}

function parseTemplateTabXmlDocument(raw) {
  const line1 = String(raw?.line1 ?? "");
  const line2 = String(raw?.line2 ?? "");
  if (!line1 || !line2) return null;
  const doc = new DOMParser().parseFromString(`${line1}\n${line2}`, "text/xml");
  return doc.querySelector("parsererror") ? null : doc;
}

function restoreTemplateTabState(tab) {
  if (!tab?.templateState) return false;
  const restoredDocument = parseTemplateTabXmlDocument(tab.templateState.raw ?? {});
  if (restoredDocument && typeof validateCiffGeometryForLoad === "function" &&
      !validateCiffGeometryForLoad(restoredDocument, { source: "tab" })) return false;
  if (typeof cancelCanvasZoom === "function") cancelCanvasZoom();
  if (typeof clearPendingCanvasPlacement === "function") {
    clearPendingCanvasPlacement({ restoreStatus: false });
  }
  templateTabRestoreInProgress = true;

  try {
    const templateState = cloneTemplateTabValue(tab.templateState);
    const raw = templateState.raw ?? {};
    state.xmlText = String(raw.xmlText ?? "");
    state.line1 = String(raw.line1 ?? "");
    state.line2 = String(raw.line2 ?? "");
    state.lineEnding = String(raw.lineEnding ?? "\r\n");
    state.xmlDoc = restoredDocument;

    restoreFromSnapshot(templateState.editorSnapshot, { render: false });
    history = {
      undo: Array.isArray(templateState.history?.undo) ? templateState.history.undo.slice() : [snapshotState()],
      redo: Array.isArray(templateState.history?.redo) ? templateState.history.redo.slice() : []
    };
    if (!history.undo.length) history.undo = [snapshotState()];

    const view = templateState.view ?? {};
    state.gridMm = GRID_SIZE_OPTIONS.includes(Number(view.gridMm)) ? Number(view.gridMm) : GRID_MM;
    state.moveStep = normalizeMoveStep(view.moveStep);
    if (typeof syncPrecisionMoveControls === "function") syncPrecisionMoveControls();
    if (elGridSizeSelect) {
      elGridSizeSelect.value = String(state.gridMm);
      if (typeof syncCustomSelectControl === "function") syncCustomSelectControl(elGridSizeSelect);
    }
    if (elToggleGrid) elToggleGrid.checked = view.gridEnabled !== false;
    if (elToggleSnap) elToggleSnap.checked = view.snapEnabled !== false;
    if (elToggleAlign) elToggleAlign.checked = !!view.alignEnabled;

    zoomPct = clamp(25, 400, Number(view.zoomPct) || 100);
    if (elZoomRange) elZoomRange.value = String(zoomPct);
    if (elZoomLabel) elZoomLabel.textContent = `${zoomPct}%`;
    if (typeof syncZoomSliderUI === "function") syncZoomSliderUI();
    if (stage) {
      stage.position(constrainStagePosition({
        x: Number.isFinite(Number(view.stageX)) ? Number(view.stageX) : 20,
        y: Number.isFinite(Number(view.stageY)) ? Number(view.stageY) : 20
      }));
    }
    setMobilePanMode(!!view.mobilePanMode);

    if (typeof updateStatusCursor === "function") updateStatusCursor(null);
    renderAll();
    updateUndoRedoButtons();
    return true;
  } catch (error) {
    console.error("Failed to restore template tab:", error);
    appLogger.error("TEMPLATE_TAB_RESTORE_FAILED", "Не удалось восстановить состояние вкладки шаблона.", error, {
      tabId: tab?.id || null,
      title: tab?.title || null
    });
    return false;
  } finally {
    templateTabRestoreInProgress = false;
  }
}

function createEmptyTemplateTabState() {
  return cloneTemplateTabValue(emptyTemplateState ?? captureCurrentTemplateState());
}

function createTemplateTabRecord(title = getNextUntitledTemplateTitle()) {
  const id = createTemplateTabId();
  return {
    id,
    templateId: id,
    title: normalizeTemplateTabTitle(title),
    templateState: createEmptyTemplateTabState(),
    isDirty: false,
    savedFingerprint: "__empty_template__"
  };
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

function finishTemplateTabsDrag({ snap = true } = {}) {
  if (!templateTabsDragState) return;
  const wasDragging = templateTabsDragState.isDragging;
  templateTabsDragState = null;
  elTemplateTabsList?.classList.remove("is-dragging");

  if (wasDragging) {
    if (snap) snapTemplateTabsToNearestBoundary();
    templateTabsSuppressClick = true;
    window.setTimeout(() => {
      templateTabsSuppressClick = false;
    }, 0);
  }
}

function initTemplateTabsMouseDrag() {
  if (!elTemplateTabsList) return;

  elTemplateTabsList.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    if (!event.target.closest(".templateTab")) return;
    if (event.target.closest(".templateTab__close, .templateTab__rename") || templateTabRenameState) return;
    hideTemplateTabTooltip();
    templateTabsDragState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: elTemplateTabsList.scrollLeft,
      isDragging: false
    };
  });

  window.addEventListener("pointermove", (event) => {
    const drag = templateTabsDragState;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    if (!drag.isDragging && Math.abs(deltaX) < 5) return;

    if (!drag.isDragging) {
      hideTemplateTabTooltip();
      closeTemplateTabMenu();
      drag.isDragging = true;
      elTemplateTabsList.classList.add("is-dragging");
    }
    event.preventDefault();
    elTemplateTabsList.scrollLeft = drag.startScrollLeft - deltaX;
  }, { passive: false });

  window.addEventListener("pointerup", (event) => {
    if (templateTabsDragState?.pointerId !== event.pointerId) return;
    finishTemplateTabsDrag();
  });
  window.addEventListener("pointercancel", (event) => {
    if (templateTabsDragState?.pointerId !== event.pointerId) return;
    finishTemplateTabsDrag();
  });
  window.addEventListener("blur", () => finishTemplateTabsDrag());

  elTemplateTabsList.addEventListener("click", (event) => {
    if (!templateTabsSuppressClick) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    templateTabsSuppressClick = false;
  }, true);
  elTemplateTabsList.addEventListener("dragstart", (event) => {
    if (event.target.closest(".templateTab")) event.preventDefault();
  });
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

function closeTemplateTabMenu({ restoreFocus = false } = {}) {
  if (!elTemplateTabMenu || elTemplateTabMenu.classList.contains("hidden")) return;
  const menu = templateTabMenuState;
  templateTabMenuState = null;
  elTemplateTabMenu.classList.add("hidden");
  elTemplateTabMenu.setAttribute("aria-hidden", "true");
  elBtnTemplateTabsMenu?.setAttribute("aria-expanded", "false");
  if (restoreFocus) {
    const target = menu?.source === "toolbar" ? elBtnTemplateTabsMenu
      : getTemplateTabElement(menu?.referenceTabId)?.querySelector(".templateTab__activate");
    target?.focus({ preventScroll: true });
  }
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

function openTemplateTabMenu(referenceTabId, anchor, source = "toolbar") {
  if (!elTemplateTabMenu || !tabsState.tabs.some((tab) => tab.id === referenceTabId)) return false;
  hideTemplateTabTooltip();
  finishTemplateTabRename();
  templateTabMenuState = { referenceTabId, source };
  updateTemplateTabMenuContent();
  elTemplateTabMenu.style.visibility = "hidden";
  elTemplateTabMenu.classList.remove("hidden");
  elTemplateTabMenu.setAttribute("aria-hidden", "false");
  positionTemplateTabMenu(anchor);
  elTemplateTabMenu.style.visibility = "";
  elBtnTemplateTabsMenu?.setAttribute("aria-expanded", String(source === "toolbar"));
  window.setTimeout(() => {
    if (templateTabMenuState?.referenceTabId !== referenceTabId) return;
    elTemplateTabMenu.querySelector("[data-template-tab-action]:not(:disabled)")?.focus();
  }, 0);
  return true;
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

function closeTemplateTabWarningModal({ clearPending = true } = {}) {
  if (!elCloseTabModal) return;
  if (clearPending) pendingCloseTemplateTabsOperation = null;
  elCloseTabModal.classList.add("hidden");
  elCloseTabModal.setAttribute("aria-hidden", "true");
  document.body.classList.toggle("modal-open", Boolean(document.querySelector(".modal:not(.hidden)")));
}

function openTemplateTabWarningModal(operation) {
  if (!operation?.tabIds?.length || !elCloseTabModal) return false;
  hideTemplateTabTooltip();
  closeTemplateTabMenu();
  pendingCloseTemplateTabsOperation = {
    ...operation,
    tabIds: operation.tabIds.slice()
  };
  updateCloseTemplateTabModalContent();
  elCloseTabModal.classList.remove("hidden");
  elCloseTabModal.setAttribute("aria-hidden", "false");
  document.body.classList.add("modal-open");
  window.setTimeout(() => elBtnSaveAndCloseTab?.focus(), 0);
  return true;
}

function requestCloseTemplateTabs(tabIds, options = {}) {
  captureActiveTemplateTab();
  const existingIds = new Set(tabsState.tabs.map((tab) => tab.id));
  const normalizedIds = [...new Set(tabIds)].filter((tabId) => existingIds.has(tabId));
  if (!normalizedIds.length) return false;
  const operation = {
    tabIds: normalizedIds,
    action: options.action ?? "close",
    referenceTabId: options.referenceTabId ?? normalizedIds[0],
    activeTabIdBeforeClose: tabsState.activeTabId
  };
  const hasDirtyTabs = tabsState.tabs.some((tab) => normalizedIds.includes(tab.id) && tab.isDirty);
  if (!hasDirtyTabs) return closeTemplateTabs(normalizedIds);
  return openTemplateTabWarningModal(operation);
}

function requestCloseTemplateTab(tabId) {
  return requestCloseTemplateTabs([tabId], { action: "close", referenceTabId: tabId });
}

function closePendingTemplateTabsWithoutSaving() {
  const operation = pendingCloseTemplateTabsOperation;
  const tabIds = operation?.tabIds.slice() ?? [];
  closeTemplateTabWarningModal();
  if (tabIds.length) {
    closeTemplateTabs(tabIds, { activeTabIdBeforeClose: operation.activeTabIdBeforeClose });
  }
}

function continueSaveAndCloseTemplateTabs() {
  const operation = pendingSaveAndCloseTemplateTabs;
  if (!operation || operation.currentTabId) return;
  const nextTabId = operation.dirtyTabIds.find((tabId) => (
    tabsState.tabs.some((tab) => tab.id === tabId && tab.isDirty)
  ));

  if (!nextTabId) {
    const tabIds = operation.tabIds.slice();
    pendingSaveAndCloseTemplateTabs = null;
    closeTemplateTabs(tabIds, { activeTabIdBeforeClose: operation.activeTabIdBeforeClose });
    return;
  }

  if (tabsState.activeTabId !== nextTabId && !switchTemplateTab(nextTabId)) {
    pendingSaveAndCloseTemplateTabs = null;
    return;
  }
  operation.currentTabId = nextTabId;
  if (!openSaveTemplateModal()) pendingSaveAndCloseTemplateTabs = null;
}

function saveAndClosePendingTemplateTabs() {
  const operation = pendingCloseTemplateTabsOperation;
  if (!operation) return;
  const dirtyTabIds = operation.tabIds.filter((tabId) => (
    tabsState.tabs.some((tab) => tab.id === tabId && tab.isDirty)
  ));
  closeTemplateTabWarningModal({ clearPending: false });
  pendingCloseTemplateTabsOperation = null;
  pendingSaveAndCloseTemplateTabs = {
    tabIds: operation.tabIds.slice(),
    dirtyTabIds,
    activeTabIdBeforeClose: operation.activeTabIdBeforeClose,
    currentTabId: null
  };
  continueSaveAndCloseTemplateTabs();
}

function cancelPendingTemplateTabCloseAfterSave() {
  pendingSaveAndCloseTemplateTabs = null;
}

function renderTemplateTabs() {
  globalThis.dispatchEvent?.(new Event("glyph:template-tabs-changed"));
  updateTopbarDocumentInfo();
  if (!elTemplateTabsList) return;
  // Keep keyed nodes: background persistence must not cancel a double-click,
  // discard an inline draft, or move keyboard focus out of the strip.
  const existing = new Map([...elTemplateTabsList.querySelectorAll(".templateTab")]
    .map((item) => [item.dataset.templateTabId, item]));
  const tabIds = new Set(tabsState.tabs.map((tab) => tab.id));
  for (const [id, item] of existing) {
    if (!tabIds.has(id)) {
      if (templateTabRenameState?.tabId === id) {
        const rename = templateTabRenameState;
        templateTabRenameState = null;
        rename.input.remove();
      }
      item.remove();
    }
  }

  tabsState.tabs.forEach((tab, index) => {
    let item = existing.get(tab.id);
    if (!item) item = createTemplateTabElement(tab);
    item.className = `templateTab${tab.id === tabsState.activeTabId ? " is-active" : ""}`;
    item.classList.toggle("is-renaming", templateTabRenameState?.tabId === tab.id);
    const activate = item.querySelector(".templateTab__activate");
    activate.setAttribute("aria-selected", String(tab.id === tabsState.activeTabId));
    activate.setAttribute("aria-label", tab.isDirty ? `${tab.title}, ${t("tabs.unsaved")}` : tab.title);
    const title = item.querySelector(".templateTab__title");
    if (title.textContent !== tab.title) title.textContent = tab.title;
    let dirty = item.querySelector(".templateTab__dirty");
    if (tab.isDirty && !dirty) {
      dirty = document.createElement("span");
      dirty.className = "templateTab__dirty";
      activate.appendChild(dirty);
    }
    if (dirty) {
      dirty.setAttribute("aria-label", t("tabs.unsaved"));
      if (!tab.isDirty) dirty.remove();
    }
    item.querySelector(".templateTab__close").setAttribute("aria-label", t("tabs.close", { title: tab.title }));
    const current = elTemplateTabsList.children[index];
    if (current !== item) elTemplateTabsList.insertBefore(item, current ?? null);
  });

  if (!elTemplateTabsList.querySelector(".templateTabs__scrollTail")) {
    const scrollTail = document.createElement("span");
    scrollTail.className = "templateTabs__scrollTail";
    scrollTail.setAttribute("aria-hidden", "true");
    elTemplateTabsList.appendChild(scrollTail);
  }

  updateTemplateTabsScrollTail();
  if (!templateTabRenameState && !templateTabMenuState && !templateTabsDragState) ensureActiveTemplateTabVisible();
  if (!templateTabTooltipTimer) updateTemplateTabTooltip();
  if (elBtnTemplateTabsMenu) elBtnTemplateTabsMenu.disabled = tabsState.tabs.length === 0;
  if (templateTabMenuState && !tabsState.tabs.some((tab) => tab.id === templateTabMenuState.referenceTabId)) {
    closeTemplateTabMenu();
  } else if (templateTabMenuState) {
    updateTemplateTabMenuContent();
  }
}

function createTemplateTabElement(tab) {
  const item = document.createElement("div");
  item.dataset.templateTabId = tab.id;
  const activate = document.createElement("button");
  activate.type = "button";
  activate.className = "templateTab__activate";
  activate.setAttribute("role", "tab");
  activate.setAttribute("aria-selected", String(tab.id === tabsState.activeTabId));

  const title = document.createElement("span");
  title.className = "templateTab__title";
  title.textContent = tab.title;
  activate.appendChild(title);

  activate.addEventListener("click", () => switchTemplateTab(tab.id));
  title.addEventListener("dblclick", (event) => {
    if (event.button !== 0 || templateTabsSuppressClick) return;
    event.preventDefault();
    event.stopPropagation();
    startTemplateTabRename(tab.id);
  });
  title.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse" && event.buttons === 0) scheduleTemplateTabTooltip(tab.id, activate);
  });
  title.addEventListener("pointerleave", hideTemplateTabTooltip);
  activate.addEventListener("focus", () => {
    if (activate.matches(":focus-visible:not([data-pointer-focus])")) scheduleTemplateTabTooltip(tab.id, activate);
  });
  activate.addEventListener("blur", hideTemplateTabTooltip);
  activate.addEventListener("keydown", (event) => {
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      event.stopPropagation();
      openTemplateTabMenu(tab.id, { type: "element", element: item }, "context");
    }
  });

  const close = document.createElement("button");
  close.type = "button";
  close.className = "templateTab__close";
  close.setAttribute("aria-label", t("tabs.close", { title: tab.title }));
  close.innerHTML = `
    <svg class="templateTab__closeIcon" viewBox="0 -960 960 960" aria-hidden="true" focusable="false">
      <path d="m256-200-56-56 224-224-224-224 56-56 224 224 224-224 56 56-224 224 224 224-56 56-224-224-224 224Z"></path>
    </svg>
  `;
  close.addEventListener("click", (event) => {
    event.stopPropagation();
    hideTemplateTabTooltip();
    requestCloseTemplateTab(tab.id);
  });
  close.addEventListener("pointerenter", hideTemplateTabTooltip);
  close.addEventListener("focus", hideTemplateTabTooltip);

  item.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    finishTemplateTabsDrag({ snap: false });
    openTemplateTabMenu(tab.id, {
      type: "point",
      x: event.clientX,
      y: event.clientY
    }, "context");
  });

  item.appendChild(activate);
  item.appendChild(close);
  return item;
}

function writeTemplateTabsToStorage() {
  if (templateTabRestoreInProgress) return;
  try {
    const payload = {
      version: TEMPLATE_TABS_STORAGE_VERSION,
      activeTabId: tabsState.activeTabId,
      tabs: tabsState.tabs
    };
    globalThis.localStorage?.setItem(TEMPLATE_TABS_STORAGE_KEY, JSON.stringify(payload));
  } catch (error) {
    console.warn("Unable to persist template tabs:", error);
    appLogger.error("TEMPLATE_TABS_PERSIST_FAILED", "Не удалось сохранить состояние вкладок в локальное хранилище.", error, {
      activeTabId: tabsState.activeTabId,
      tabCount: tabsState.tabs.length
    }, "WARN");
  }
}

function persistTemplateTabsNow(options = {}) {
  if (templateTabPersistTimer) {
    clearTimeout(templateTabPersistTimer);
    templateTabPersistTimer = null;
  }
  templateTabPersistAfter = 0;
  if (options.capture !== false) captureActiveTemplateTab();
  renderTemplateTabs();
  writeTemplateTabsToStorage();
}

function schedulePersistActiveTemplateTab(deferForMs = 0) {
  if (templateTabRestoreInProgress || !tabsState.activeTabId) return;
  if (templateTabPersistTimer) clearTimeout(templateTabPersistTimer);
  const now = Date.now();
  if (deferForMs > 0) templateTabPersistAfter = now + deferForMs;
  const delay = Math.max(0, templateTabPersistAfter - now) + TEMPLATE_TAB_PERSIST_DELAY_MS;
  templateTabPersistTimer = window.setTimeout(() => {
    if (globalThis.Konva?.isDragging() || globalThis.Konva?.isTransforming()) {
      schedulePersistActiveTemplateTab();
    } else {
      persistTemplateTabsNow();
    }
  }, delay);
}

function markActiveTemplateTabDirty() {
  if (templateTabRestoreInProgress) return;
  const tab = getActiveTemplateTab();
  if (!tab) return;
  if (!tab.isDirty) {
    tab.isDirty = true;
    renderTemplateTabs();
  }
  schedulePersistActiveTemplateTab();
}

function switchTemplateTab(tabId) {
  hideTemplateTabTooltip();
  closeTemplateTabMenu();
  if (tabId !== tabsState.activeTabId) finishTemplateTabRename();
  if (!tabId || tabId === tabsState.activeTabId) return true;
  const nextTab = tabsState.tabs.find((tab) => tab.id === tabId);
  if (!nextTab) return false;

  const previousTab = getActiveTemplateTab();
  captureActiveTemplateTab();
  tabsState.activeTabId = nextTab.id;
  if (!restoreTemplateTabState(nextTab)) {
    tabsState.activeTabId = previousTab?.id ?? null;
    renderTemplateTabs();
    return false;
  }
  persistTemplateTabsNow({ capture: false });
  appLogger.action("TEMPLATE_TAB_SWITCHED", "Пользователь переключил активную вкладку шаблона.", {
    previous: previousTab ? { id: previousTab.id, title: previousTab.title, dirty: !!previousTab.isDirty } : null,
    next: { id: nextTab.id, title: nextTab.title, dirty: !!nextTab.isDirty },
    tabCount: tabsState.tabs.length
  });
  appLogger.state("APPLICATION_STATE_AFTER_TAB_SWITCH", "Состояние после переключения вкладки.");
  return true;
}

function restoreEmptyTemplateWorkspace() {
  const restored = restoreTemplateTabState({ templateState: createEmptyTemplateTabState() });
  return restored;
}

function closeTemplateTabs(tabIds, options = {}) {
  hideTemplateTabTooltip();
  closeTemplateTabMenu();
  captureActiveTemplateTab();
  const currentTabs = tabsState.tabs.slice();
  const existingIds = new Set(currentTabs.map((tab) => tab.id));
  const closeIds = new Set([...new Set(tabIds)].filter((tabId) => existingIds.has(tabId)));
  if (!closeIds.size) return false;

  const renderedActiveTabId = tabsState.activeTabId;
  const requestedActiveTabId = options.activeTabIdBeforeClose;
  const previousActiveTabId = currentTabs.some((tab) => tab.id === requestedActiveTabId)
    ? requestedActiveTabId
    : renderedActiveTabId;
  const nextActiveTabId = getNextActiveTemplateTabIdAfterClose(currentTabs, previousActiveTabId, closeIds);
  const closedTabs = currentTabs.filter((tab) => closeIds.has(tab.id));
  tabsState.tabs = currentTabs.filter((tab) => !closeIds.has(tab.id));
  tabsState.activeTabId = nextActiveTabId;

  if (!nextActiveTabId) {
    restoreEmptyTemplateWorkspace();
  } else if (nextActiveTabId !== renderedActiveTabId) {
    restoreTemplateTabState(getActiveTemplateTab());
  }

  persistTemplateTabsNow({ capture: false });
  appLogger.action("TEMPLATE_TABS_CLOSED", "Вкладки шаблонов закрыты.", {
    closed: closedTabs.map((tab) => ({
      id: tab.id,
      title: tab.title,
      dirty: !!tab.isDirty,
      wasActive: tab.id === previousActiveTabId
    })),
    nextActiveTabId: tabsState.activeTabId,
    remainingTabCount: tabsState.tabs.length
  });
  appLogger.state("APPLICATION_STATE_AFTER_TAB_CLOSE", "Состояние после закрытия вкладок.");
  return true;
}

function closeTemplateTab(tabId) {
  return closeTemplateTabs([tabId]);
}

function isReusableEmptyTemplateTab(tab) {
  return !!tab && !state.xmlDoc && !tab.isDirty && tabsState.tabs.length === 1;
}

function createTemplateInNewTab(xmlText, title, options = {}) {
  captureActiveTemplateTab();
  const previousActiveId = tabsState.activeTabId;
  let tab = getActiveTemplateTab();
  const previousTitle = tab?.title;
  const reuseActive = options.reuseEmpty !== false && isReusableEmptyTemplateTab(tab);

  if (!reuseActive) {
    tab = createTemplateTabRecord(title || getNextUntitledTemplateTitle());
    tabsState.tabs.push(tab);
    tabsState.activeTabId = tab.id;
    restoreTemplateTabState(tab);
  } else if (title) {
    tab.title = normalizeTemplateTabTitle(title);
  }

  let loaded = false;
  try {
    loaded = loadXml(xmlText, {
      title: title || tab.title,
      sourceFileName: options.sourceFileName,
      markDirty: options.markDirty !== false,
      source: options.source || "new-tab",
      notifyOnError: options.notifyOnError
    });
  } finally {
    if (!loaded) {
      if (reuseActive) {
        tab.title = previousTitle;
      } else {
        tabsState.tabs = tabsState.tabs.filter((item) => item.id !== tab.id);
        tabsState.activeTabId = previousActiveId;
      }
      const previousTab = getActiveTemplateTab();
      if (previousTab) restoreTemplateTabState(previousTab);
      renderTemplateTabs();
    }
  }
  if (loaded) {
    appLogger.action("TEMPLATE_TAB_CREATED", reuseActive
      ? "Пустая вкладка использована для нового шаблона."
      : "Для шаблона создана новая вкладка.", {
      tabId: tab.id,
      title: tab.title,
      source: options.source || "new-tab",
      reusedEmptyTab: reuseActive,
      tabCount: tabsState.tabs.length
    });
    return tab;
  }

  return null;
}

function openXmlInNewTemplateTab(xmlText, filename, { notifyOnError } = {}) {
  return createTemplateInNewTab(xmlText, normalizeTemplateTabTitle(filename), {
    sourceFileName: filename,
    markDirty: false,
    source: "file",
    notifyOnError
  });
}

function onTemplateLoadedIntoActiveTab(options = {}) {
  const tab = getActiveTemplateTab();
  if (!tab || templateTabRestoreInProgress) return;
  if (options.title) tab.title = normalizeTemplateTabTitle(options.title, tab.title);
  tab.templateState = captureCurrentTemplateState();
  const fingerprint = createCurrentTemplateContentFingerprint();
  if (options.markDirty) {
    tab.savedFingerprint = null;
    tab.isDirty = true;
  } else {
    tab.savedFingerprint = fingerprint;
    tab.isDirty = false;
  }
  persistTemplateTabsNow({ capture: false });
}

function markActiveTemplateTabSaved(filename) {
  const tab = getActiveTemplateTab();
  if (!tab) return;
  if (filename) tab.title = normalizeTemplateTabTitle(filename, tab.title);
  tab.savedFingerprint = createCurrentTemplateContentFingerprint();
  tab.isDirty = false;
  appLogger.file("TEMPLATE_TAB_MARKED_SAVED", "Активная вкладка отмечена как сохранённая.", {
    tabId: tab.id,
    title: tab.title,
    filename: filename || null
  });
  persistTemplateTabsNow();
  if (pendingSaveAndCloseTemplateTabs?.currentTabId === tab.id) {
    pendingSaveAndCloseTemplateTabs.currentTabId = null;
    window.setTimeout(() => continueSaveAndCloseTemplateTabs(), 0);
  }
}

function getActiveTemplateTabSaveName() {
  return getActiveTemplateTab()?.title ?? "";
}

function restoreTemplateTabsFromStorage() {
  try {
    const raw = globalThis.localStorage?.getItem(TEMPLATE_TABS_STORAGE_KEY);
    if (!raw) return false;
    const stored = migrateStoredTemplateTabsPayload(JSON.parse(raw));
    if (!stored || !Array.isArray(stored.tabs)) return false;

    const tabs = stored.tabs.filter((tab) => (
      tab && typeof tab.id === "string" && typeof tab.title === "string" &&
      tab.templateState && typeof tab.templateState.editorSnapshot === "string"
    )).map((tab) => ({
      id: tab.id,
      templateId: typeof tab.templateId === "string" ? tab.templateId : tab.id,
      title: normalizeTemplateTabTitle(tab.title),
      templateState: cloneTemplateTabValue(tab.templateState),
      isDirty: !!tab.isDirty,
      savedFingerprint: typeof tab.savedFingerprint === "string" ? tab.savedFingerprint : null
    }));
    if (!tabs.length) {
      tabsState.tabs = [];
      tabsState.activeTabId = null;
      restoreEmptyTemplateWorkspace();
      return true;
    }

    tabsState.tabs = tabs;
    tabsState.activeTabId = tabs.some((tab) => tab.id === stored.activeTabId)
      ? stored.activeTabId
      : tabs[0].id;
    const activeTab = getActiveTemplateTab();
    const restored = restoreTemplateTabState(activeTab);
    if (restored) {
      appLogger.log("application", "TEMPLATE_TABS_RESTORED", "Вкладки восстановлены из локального хранилища.", {
        activeTabId: tabsState.activeTabId,
        tabCount: tabsState.tabs.length,
        tabs: tabsState.tabs.map((tab) => ({
          id: tab.id,
          title: tab.title,
          dirty: !!tab.isDirty
        }))
      });
    }
    return restored;
  } catch (error) {
    console.warn("Unable to restore template tabs:", error);
    appLogger.error("TEMPLATE_TABS_RESTORE_FAILED", "Не удалось восстановить вкладки из локального хранилища.", error);
    return false;
  }
}

function initTemplateTabs() {
  emptyTemplateState = captureCurrentTemplateState();
  if (!emptyTemplateState.history.undo.length) {
    emptyTemplateState.history.undo = [emptyTemplateState.editorSnapshot];
  }

  elBtnAddTemplateTab?.addEventListener("click", () => openNewTemplateModal());
  elBtnTemplateTabsMenu?.addEventListener("click", (event) => {
    event.stopPropagation();
    if (templateTabMenuState?.source === "toolbar") {
      closeTemplateTabMenu({ restoreFocus: true });
      return;
    }
    const activeTabId = tabsState.activeTabId;
    if (activeTabId) {
      openTemplateTabMenu(activeTabId, { type: "element", element: elBtnTemplateTabsMenu }, "toolbar");
    }
  });
  elTemplateTabMenu?.addEventListener("click", (event) => {
    const item = event.target.closest("[data-template-tab-action]");
    if (!item || item.disabled || !templateTabMenuState) return;
    const { referenceTabId } = templateTabMenuState;
    const action = item.dataset.templateTabAction;
    closeTemplateTabMenu({ restoreFocus: true });
    if (action === "rename") startTemplateTabRename(referenceTabId);
    else requestCloseTemplateTabs(getTemplateTabCloseIds(action, referenceTabId), { action, referenceTabId });
  });
  elTemplateTabMenu?.addEventListener("keydown", (event) => {
    const items = [...elTemplateTabMenu.querySelectorAll("[data-template-tab-action]:not(:disabled)")];
    const index = items.indexOf(document.activeElement);
    let next;
    if (event.key === "ArrowDown") next = (index + 1) % items.length;
    if (event.key === "ArrowUp") next = (index - 1 + items.length) % items.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = items.length - 1;
    if (next != null && items.length) {
      event.preventDefault();
      event.stopPropagation();
      items[next].focus();
    }
    if (event.key === "Escape" || event.key === "Tab") {
      event.stopPropagation();
      if (event.key === "Escape") event.preventDefault();
      closeTemplateTabMenu({ restoreFocus: true });
    }
  });
  document.addEventListener("pointerdown", (event) => {
    hideTemplateTabTooltip();
    if (!templateTabMenuState) return;
    if (elTemplateTabMenu?.contains(event.target) || elBtnTemplateTabsMenu?.contains(event.target)) return;
    closeTemplateTabMenu();
  });
  const dismissOverlays = () => {
    hideTemplateTabTooltip();
    closeTemplateTabMenu();
  };
  window.addEventListener("resize", dismissOverlays);
  window.addEventListener("scroll", dismissOverlays, true);
  window.addEventListener("blur", dismissOverlays);
  window.addEventListener("keydown", hideTemplateTabTooltip, true);
  initTemplateTabsMouseDrag();
  elBtnCancelCloseTab?.addEventListener("click", () => closeTemplateTabWarningModal());
  elBtnCloseTabWithoutSaving?.addEventListener("click", () => closePendingTemplateTabsWithoutSaving());
  elBtnSaveAndCloseTab?.addEventListener("click", () => saveAndClosePendingTemplateTabs());
  elCloseTabModal?.addEventListener("click", (event) => {
    if (event.target?.dataset?.closeTabCancel === "1") closeTemplateTabWarningModal();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && templateTabMenuState) {
      closeTemplateTabMenu({ restoreFocus: true });
      return;
    }
    if (event.key === "Escape" && elCloseTabModal && !elCloseTabModal.classList.contains("hidden")) {
      closeTemplateTabWarningModal();
    }
  });
  if (typeof onUiLanguageChange === "function") {
    onUiLanguageChange(() => {
      renderTemplateTabs();
      updateTemplateTabMenuContent();
      updateCloseTemplateTabModalContent();
    });
  }

  if (!restoreTemplateTabsFromStorage()) {
    const initialTab = createTemplateTabRecord();
    tabsState.tabs = [initialTab];
    tabsState.activeTabId = initialTab.id;
    restoreTemplateTabState(initialTab);
    appLogger.log("application", "INITIAL_EMPTY_TAB_CREATED", "Создана начальная пустая вкладка шаблона.", {
      tabId: initialTab.id,
      title: initialTab.title
    });
  }

  renderTemplateTabs();
  if (typeof ResizeObserver === "function") {
    templateTabsResizeObserver?.disconnect();
    templateTabsResizeObserver = new ResizeObserver(() => {
      updateTemplateTabsScrollTail();
      ensureActiveTemplateTabVisible();
    });
    templateTabsResizeObserver.observe(elTemplateTabsList);
  }
  writeTemplateTabsToStorage();
  window.addEventListener("beforeunload", () => {
    hideTemplateTabTooltip();
    finishTemplateTabRename();
    persistTemplateTabsNow();
  });
}

function getTemplateTabsState() {
  captureActiveTemplateTab();
  return cloneTemplateTabValue(tabsState);
}

globalThis.initTemplateTabs = initTemplateTabs;
globalThis.getTemplateTabsState = getTemplateTabsState;
globalThis.getPrinterTemplateTabs = getPrinterTemplateTabs;
globalThis.prepareTemplateTabForPrinter = prepareTemplateTabForPrinter;
globalThis.switchTemplateTab = switchTemplateTab;
globalThis.closeTemplateTab = closeTemplateTab;
globalThis.closeTemplateTabs = closeTemplateTabs;
globalThis.requestCloseTemplateTab = requestCloseTemplateTab;
globalThis.requestCloseTemplateTabs = requestCloseTemplateTabs;
globalThis.getTemplateTabCloseIds = getTemplateTabCloseIds;
globalThis.getNextActiveTemplateTabIdAfterClose = getNextActiveTemplateTabIdAfterClose;
globalThis.createTemplateInNewTab = createTemplateInNewTab;
globalThis.openXmlInNewTemplateTab = openXmlInNewTemplateTab;
globalThis.schedulePersistActiveTemplateTab = schedulePersistActiveTemplateTab;
globalThis.markActiveTemplateTabDirty = markActiveTemplateTabDirty;
globalThis.onTemplateLoadedIntoActiveTab = onTemplateLoadedIntoActiveTab;
globalThis.markActiveTemplateTabSaved = markActiveTemplateTabSaved;
globalThis.getActiveTemplateTabSaveName = getActiveTemplateTabSaveName;
globalThis.cancelPendingTemplateTabCloseAfterSave = cancelPendingTemplateTabCloseAfterSave;
