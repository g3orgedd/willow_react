// ---------- Snap helpers ----------
function snapPoint(xPx, yPx) {
  const stepPx = mmToPx(SNAP_MM);
  return { x: Math.round(xPx / stepPx) * stepPx, y: Math.round(yPx / stepPx) * stepPx };
}

function pxGeomToInternal(xPx, yPx, wPx, hPx) {
  let xMm = pxToMm(xPx);
  let yMm = pxToMm(yPx);
  let wMm = pxToMm(wPx);
  let hMm = pxToMm(hPx);

  if (elToggleSnap.checked) {
    xMm = Math.round(xMm / SNAP_MM) * SNAP_MM;
    yMm = Math.round(yMm / SNAP_MM) * SNAP_MM;
    wMm = Math.round(wMm / SNAP_MM) * SNAP_MM;
    hMm = Math.round(hMm / SNAP_MM) * SNAP_MM;
  }
  return { x: mmToInternal(xMm), y: mmToInternal(yMm), w: mmToInternal(wMm), h: mmToInternal(hMm) };
}

function getAlignmentBoxPoints(box, axis) {
  if (axis === "x") {
    return [
      { type: "left", value: box.x },
      { type: "centerX", value: box.x + box.width / 2 },
      { type: "right", value: box.x + box.width }
    ];
  }

  return [
    { type: "top", value: box.y },
    { type: "centerY", value: box.y + box.height / 2 },
    { type: "bottom", value: box.y + box.height }
  ];
}

function findClosestAlignmentSnap(movingBox, targetBoxes, axis) {
  const movingPoints = getAlignmentBoxPoints(movingBox, axis);
  let best = null;

  targetBoxes.forEach((targetBox) => {
    const targetPoints = getAlignmentBoxPoints(targetBox, axis);
    movingPoints.forEach((movingPoint) => {
      targetPoints.forEach((targetPoint) => {
        const delta = targetPoint.value - movingPoint.value;
        const distance = Math.abs(delta);
        if (distance > ALIGNMENT_SNAP_THRESHOLD_PX) return;
        if (best && distance >= best.distance) return;
        best = {
          delta,
          distance,
          guide: targetPoint.value,
          movingType: movingPoint.type,
          targetType: targetPoint.type
        };
      });
    });
  });

  return best;
}

function clearAlignmentGuides() {
  if (!alignmentGuideGroup) return;
  alignmentGuideGroup.destroyChildren();
  alignmentGuideGroup.visible(false);
  uiLayer?.batchDraw();
}

function drawAlignmentGuides(guides) {
  if (!alignmentGuideGroup) return;

  alignmentGuideGroup.destroyChildren();
  const hasVertical = Number.isFinite(guides?.x);
  const hasHorizontal = Number.isFinite(guides?.y);

  if (!hasVertical && !hasHorizontal) {
    alignmentGuideGroup.visible(false);
    uiLayer?.batchDraw();
    return;
  }

  const viewportLeft = -stage.x();
  const viewportTop = -stage.y();
  const viewportRight = viewportLeft + stage.width();
  const viewportBottom = viewportTop + stage.height();
  const guideAttrs = {
    stroke: "#4fc3ff",
    strokeWidth: 1,
    dash: [5, 5],
    listening: false,
    strokeScaleEnabled: false
  };

  if (hasVertical) {
    alignmentGuideGroup.add(new Konva.Line({
      ...guideAttrs,
      points: [guides.x, viewportTop, guides.x, viewportBottom]
    }));
  }

  if (hasHorizontal) {
    alignmentGuideGroup.add(new Konva.Line({
      ...guideAttrs,
      points: [viewportLeft, guides.y, viewportRight, guides.y]
    }));
  }

  alignmentGuideGroup.visible(true);
  uiLayer?.batchDraw();
}

function snapGroupToElementAlignment(group) {
  if (!elToggleAlign?.checked || !group) {
    clearAlignmentGuides();
    return false;
  }

  const movingBox = group.getClientRect({ relativeTo: objLayer });
  const targetBoxes = state.fields
    .map((field) => field._konva)
    .filter((node) => node && node !== group && node.getLayer())
    .map((node) => node.getClientRect({ relativeTo: objLayer }))
    .filter((box) => Number.isFinite(box.x) && Number.isFinite(box.y) && box.width > 0 && box.height > 0);

  if (!targetBoxes.length) {
    clearAlignmentGuides();
    return false;
  }

  const snapX = findClosestAlignmentSnap(movingBox, targetBoxes, "x");
  const snapY = findClosestAlignmentSnap(movingBox, targetBoxes, "y");
  const nextPosition = { x: group.x(), y: group.y() };

  if (snapX) nextPosition.x += snapX.delta;
  if (snapY) nextPosition.y += snapY.delta;
  if (snapX || snapY) group.position(nextPosition);

  drawAlignmentGuides({
    x: snapX?.guide,
    y: snapY?.guide
  });

  return !!(snapX || snapY);
}

// ---------- Inputs ----------
function setControlAriaLabel(control, label) {
  if (!control || typeof control.setAttribute !== "function") return;
  if (!control.hasAttribute("aria-label")) control.setAttribute("aria-label", label);
}

function fieldRow(label, inputEl) {
  const row = document.createElement("div");
  row.className = "fieldRow";
  const lab = document.createElement("label");
  lab.textContent = label;
  setControlAriaLabel(inputEl, label);
  row.appendChild(lab);
  row.appendChild(inputEl);
  return row;
}

function createInspectorSummary(entries) {
  const summary = document.createElement("dl");
  summary.className = "inspectorSummary";
  for (const [label, value] of entries) {
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value;
    summary.appendChild(term);
    summary.appendChild(description);
  }
  return summary;
}

function labeledMini(label, el) {
  const wrap = document.createElement("div");
  wrap.style.display = "flex";
  wrap.style.flexDirection = "column";
  wrap.style.gap = "6px";
  const lab = document.createElement("div");
  lab.className = "muted";
  lab.textContent = label;
  wrap.appendChild(lab);
  setControlAriaLabel(el, label);
  wrap.appendChild(el);
  return wrap;
}

let activeCustomSelect = null;
let customSelectListenersInstalled = false;

function getSelectDisplayLabel(selectEl) {
  return selectEl.selectedOptions?.[0]?.textContent || selectEl.options?.[selectEl.selectedIndex]?.textContent || "";
}

function getCustomSelectMenu() {
  let menu = document.getElementById("customSelectMenu");
  if (menu) return menu;

  menu = document.createElement("div");
  menu.id = "customSelectMenu";
  menu.className = "customSelectMenu";
  menu.setAttribute("role", "listbox");
  menu.hidden = true;
  document.body.appendChild(menu);
  return menu;
}

function closeCustomSelect() {
  if (!activeCustomSelect) return;
  const { root, button } = activeCustomSelect;
  root?.classList.remove("is-open");
  button?.setAttribute("aria-expanded", "false");
  const menu = getCustomSelectMenu();
  menu.hidden = true;
  menu.innerHTML = "";
  if (menu.parentElement !== document.body) document.body.appendChild(menu);
  activeCustomSelect = null;
}

function positionCustomSelectMenu(selectEl) {
  const root = selectEl._customSelectRoot;
  const button = selectEl._customSelectButton;
  if (!root || !button) return;

  const menu = getCustomSelectMenu();
  const rect = button.getBoundingClientRect();
  const gap = 4;
  const viewportGap = 8;
  const maxMenuHeight = 280;
  const viewport = window.visualViewport;
  const viewportLeft = viewport?.offsetLeft || 0;
  const viewportTop = viewport?.offsetTop || 0;
  const viewportWidth = viewport?.width || window.innerWidth;
  const viewportHeight = viewport?.height || window.innerHeight;
  const minLeft = viewportLeft + viewportGap;
  const minTop = viewportTop + viewportGap;
  const maxRight = viewportLeft + viewportWidth - viewportGap;
  const maxBottom = viewportTop + viewportHeight - viewportGap;
  const requestedWidth = Number(selectEl.dataset.menuWidth);
  const preferredWidth = Number.isFinite(requestedWidth) && requestedWidth > 0 ? requestedWidth : rect.width;
  const width = Math.min(Math.max(preferredWidth, 120), Math.max(0, viewportWidth - viewportGap * 2));
  const below = maxBottom - rect.bottom - gap;
  const above = rect.top - gap - minTop;

  // Measure the rendered menu before choosing a direction. Short menus must use
  // their real height; positioning them with maxMenuHeight leaves a large gap
  // between the menu and its button when they open upwards.
  menu.style.width = `${Math.floor(width)}px`;
  menu.style.maxHeight = `${maxMenuHeight}px`;
  const preferredHeight = menu.offsetHeight;
  const openAbove = below < preferredHeight && above > below;
  const availableHeight = Math.max(0, openAbove ? above : below);
  menu.style.maxHeight = `${Math.floor(Math.min(maxMenuHeight, availableHeight, Math.max(0, viewportHeight - viewportGap * 2)))}px`;
  const renderedHeight = menu.offsetHeight;
  const preferredLeft = selectEl.id === "precisionMoveStep"
    ? rect.left + (rect.width - width) / 2
    : rect.left;
  const left = Math.max(minLeft, Math.min(preferredLeft, maxRight - width));
  const preferredTop = openAbove ? rect.top - gap - renderedHeight : rect.bottom + gap;
  const top = Math.max(minTop, Math.min(preferredTop, maxBottom - renderedHeight));

  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

function syncCustomSelectControl(selectEl) {
  const root = selectEl?._customSelectRoot;
  const button = selectEl?._customSelectButton;
  const valueEl = selectEl?._customSelectValue;
  if (!root || !button || !valueEl) return;

  valueEl.textContent = getSelectDisplayLabel(selectEl);
  button.disabled = !!selectEl.disabled;
  if (selectEl.getAttribute("aria-label")) button.setAttribute("aria-label", selectEl.getAttribute("aria-label"));
  button.setAttribute("aria-disabled", String(!!selectEl.disabled));
  root.classList.toggle("is-disabled", !!selectEl.disabled);
}

function buildCustomSelectMenu(selectEl) {
  const menu = getCustomSelectMenu();
  menu.innerHTML = "";

  const appendOptionButton = (option, parent) => {
    const optionButton = document.createElement("button");
    optionButton.type = "button";
    optionButton.className = "customSelectOption";
    optionButton.setAttribute("role", "option");
    optionButton.setAttribute("aria-selected", String(option.selected));
    optionButton.textContent = option.dataset.menuLabel || option.textContent;
    if (option.dataset.menuLabel) optionButton.setAttribute("aria-label", option.textContent);
    if (option.selected) optionButton.classList.add("is-active");

    optionButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (selectEl.disabled) return;

      const previousValue = selectEl.value;
      const optionHadFocus = document.activeElement === optionButton;
      selectEl.value = option.value;
      syncCustomSelectControl(selectEl);
      closeCustomSelect();
      if (selectEl.value !== previousValue) {
        selectEl.dispatchEvent(new Event("change", { bubbles: true }));
      }
      // The clicked option is removed with the portal. Keep keyboard navigation
      // at its trigger instead of leaving focus on the document body.
      const trigger = selectEl._customSelectButton;
      if (optionHadFocus && document.activeElement === document.body &&
          trigger?.isConnected && !trigger.disabled && trigger.getClientRects().length) {
        trigger.focus({ preventScroll: true });
      }
    });

    parent.appendChild(optionButton);
  };

  Array.from(selectEl.children).forEach((child) => {
    if (child.tagName !== "OPTGROUP") {
      if (child.tagName === "OPTION") appendOptionButton(child, menu);
      return;
    }

    const group = document.createElement("div");
    group.className = "customSelectGroup";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", child.label);

    const groupLabel = document.createElement("div");
    groupLabel.className = "customSelectGroup__label";
    groupLabel.setAttribute("aria-hidden", "true");
    groupLabel.textContent = child.label;
    group.appendChild(groupLabel);
    Array.from(child.children).forEach((option) => appendOptionButton(option, group));
    menu.appendChild(group);
  });
}

function openCustomSelect(selectEl) {
  if (!selectEl || selectEl.disabled) return;
  if (activeCustomSelect?.selectEl === selectEl) {
    closeCustomSelect();
    return;
  }

  closeCustomSelect();
  const menu = getCustomSelectMenu();
  // A modal dialog makes controls outside its top layer inert.
  const dialog = selectEl.closest("dialog:modal");
  if (dialog) dialog.appendChild(menu);
  buildCustomSelectMenu(selectEl);
  activeCustomSelect = {
    selectEl,
    root: selectEl._customSelectRoot,
    button: selectEl._customSelectButton
  };

  activeCustomSelect.root.classList.add("is-open");
  activeCustomSelect.button.setAttribute("aria-expanded", "true");
  menu.hidden = false;
  positionCustomSelectMenu(selectEl);
  if (selectEl.dataset.navigateOptions === "1") {
    (menu.querySelector('[aria-selected="true"]') || menu.querySelector('[role="option"]'))?.focus({ preventScroll: true });
    menu.querySelector(":focus")?.scrollIntoView({ block: "nearest" });
  }
}

function ensureCustomSelectListeners() {
  if (customSelectListenersInstalled) return;
  customSelectListenersInstalled = true;

  document.addEventListener("pointerdown", (event) => {
    if (!activeCustomSelect) return;
    const menu = getCustomSelectMenu();
    if (activeCustomSelect.root.contains(event.target) || menu.contains(event.target)) return;
    closeCustomSelect();
  }, true);

  document.addEventListener("keydown", (event) => {
    if (!event.defaultPrevented && activeCustomSelect?.selectEl.dataset.navigateOptions === "1") {
      const { button } = activeCustomSelect;
      if ((event.key === "Enter" || event.key === " ") && event.target.matches('[role="option"]')) {
        event.preventDefault();
        event.target.click();
        return;
      }
      if (event.key === "Escape" || event.key === "Tab") {
        closeCustomSelect();
        button.focus({ preventScroll: true });
        if (event.key === "Escape") event.preventDefault();
        return;
      }
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        const options = Array.from(getCustomSelectMenu().querySelectorAll('[role="option"]'));
        const index = options.indexOf(document.activeElement);
        const last = options.length - 1;
        const target = event.key === "Home" ? 0 : event.key === "End" ? last
          : Math.min(last, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)));
        options[target]?.focus();
        event.preventDefault();
      }
    }
    if (event.key === "Escape") closeCustomSelect();
  });

  window.addEventListener("resize", closeCustomSelect);
  window.visualViewport?.addEventListener("resize", () => {
    if (activeCustomSelect?.selectEl) positionCustomSelectMenu(activeCustomSelect.selectEl);
  });
  window.visualViewport?.addEventListener("scroll", () => {
    if (activeCustomSelect?.selectEl) positionCustomSelectMenu(activeCustomSelect.selectEl);
  });
  document.addEventListener("scroll", () => {
    if (activeCustomSelect?.selectEl) positionCustomSelectMenu(activeCustomSelect.selectEl);
  }, true);
}

function enhanceSelectControl(selectEl) {
  if (!selectEl || selectEl.dataset.customSelectEnhanced === "1") {
    syncCustomSelectControl(selectEl);
    return selectEl;
  }
  if (!selectEl.parentNode) return selectEl;

  ensureCustomSelectListeners();

  const root = document.createElement("div");
  root.className = "customSelect";
  selectEl.parentNode.insertBefore(root, selectEl);
  root.appendChild(selectEl);

  const button = document.createElement("button");
  button.type = "button";
  button.className = "select customSelect__button";
  button.setAttribute("aria-haspopup", "listbox");
  button.setAttribute("aria-expanded", "false");

  const valueEl = document.createElement("span");
  valueEl.className = "customSelect__value";
  button.appendChild(valueEl);
  root.appendChild(button);

  selectEl.dataset.customSelectEnhanced = "1";
  selectEl.classList.add("customSelect__native");
  selectEl.tabIndex = -1;
  selectEl.setAttribute("aria-hidden", "true");
  selectEl._customSelectRoot = root;
  selectEl._customSelectButton = button;
  selectEl._customSelectValue = valueEl;

  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const wasOpen = activeCustomSelect?.selectEl === selectEl;
    openCustomSelect(selectEl);
    if (wasOpen) button.blur();
  });

  button.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " " && event.key !== "ArrowDown") return;
    event.preventDefault();
    openCustomSelect(selectEl);
  });

  selectEl.addEventListener("change", () => syncCustomSelectControl(selectEl));
  syncCustomSelectControl(selectEl);
  return selectEl;
}

function enhanceSelectControls(root = document) {
  const scope = root && typeof root.querySelectorAll === "function" ? root : document;
  if (scope.matches?.("select.select")) enhanceSelectControl(scope);
  scope.querySelectorAll("select.select").forEach((selectEl) => enhanceSelectControl(selectEl));
}

function scheduleEnhanceSelectControl(selectEl) {
  const enhance = () => enhanceSelectControl(selectEl);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(enhance);
  else setTimeout(enhance, 0);
}

function stepCustomNumberControl(inputEl, direction, commit = true) {
  if (!inputEl || inputEl.disabled || inputEl.readOnly) return;
  const previousValue = inputEl.value;

  try {
    if (direction > 0) inputEl.stepUp();
    else inputEl.stepDown();
  } catch {
    return;
  }

  inputEl.focus({ preventScroll: true });
  if (inputEl.value === previousValue) return;
  inputEl.dispatchEvent(new Event("input", { bubbles: true }));
  if (commit) inputEl.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function syncCustomNumberControl(inputEl) {
  const buttons = inputEl?._customNumberButtons;
  if (!buttons) return;
  const disabled = !!inputEl.disabled || !!inputEl.readOnly;
  buttons.forEach((button) => { button.disabled = disabled; });
}

function bindCustomNumberButton(button, inputEl, direction) {
  let stopRepeat;

  button.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !event.isPrimary || button.disabled) return;
    event.preventDefault();
    stopRepeat?.();
    if (!button.isConnected) return;
    button.setPointerCapture(event.pointerId);
    button.classList.add("is-pressing");

    const press = new AbortController();
    const { signal } = press;
    let changed = false;
    const step = () => {
      if (stepCustomNumberControl(inputEl, direction, false)) changed = true;
    };
    let repeat;
    const delay = window.setTimeout(() => {
      repeat = window.setInterval(() => {
        if (!button.isConnected || inputEl.disabled || inputEl.readOnly) stop();
        else step();
      }, 85);
    }, 350);
    const stop = () => {
      window.clearTimeout(delay);
      window.clearInterval(repeat);
      button.classList.remove("is-pressing");
      press.abort();
      stopRepeat = undefined;
      // Commit after the hold because change handlers may rebuild the field.
      if (changed && inputEl.isConnected) inputEl.dispatchEvent(new Event("change", { bubbles: true }));
    };
    stopRepeat = stop;
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      button.addEventListener(type, (release) => {
        if (release.pointerId === event.pointerId) stop();
      }, { signal });
    }
    window.addEventListener("blur", stop, { signal });
    step();
    if (!button.isConnected) stop();
  });

  button.addEventListener("click", (event) => {
    if (event.detail === 0) stepCustomNumberControl(inputEl, direction);
  });
}

function enhanceNumberControl(inputEl) {
  if (!inputEl || inputEl.type !== "number") return inputEl;
  if (inputEl.dataset.customNumberEnhanced === "1") {
    syncCustomNumberControl(inputEl);
    return inputEl;
  }
  if (!inputEl.parentNode) return inputEl;

  const root = document.createElement("div");
  root.className = "customNumber";
  inputEl.parentNode.insertBefore(root, inputEl);
  root.appendChild(inputEl);

  const controls = document.createElement("div");
  controls.className = "customNumber__controls";
  const svgNamespace = "http://www.w3.org/2000/svg";
  const buttons = [
    { direction: 1, className: "customNumber__button--up", label: t("number.increase"), path: "M6 12h12M12 6v12" },
    { direction: -1, className: "customNumber__button--down", label: t("number.decrease"), path: "M6 12h12" }
  ].map((item) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `customNumber__button ${item.className}`;
    button.setAttribute("aria-label", item.label);

    const icon = document.createElementNS(svgNamespace, "svg");
    icon.setAttribute("class", "customNumber__icon");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svgNamespace, "path");
    path.setAttribute("d", item.path);
    icon.appendChild(path);
    button.appendChild(icon);
    bindCustomNumberButton(button, inputEl, item.direction);
    controls.appendChild(button);
    return button;
  });

  root.appendChild(controls);
  inputEl.dataset.customNumberEnhanced = "1";
  inputEl._customNumberRoot = root;
  inputEl._customNumberButtons = buttons;
  syncCustomNumberControl(inputEl);
  return inputEl;
}

function enhanceNumberControls(root = document) {
  const scope = root && typeof root.querySelectorAll === "function" ? root : document;
  if (scope.matches?.("input[type='number']")) enhanceNumberControl(scope);
  scope.querySelectorAll("input[type='number']").forEach((inputEl) => enhanceNumberControl(inputEl));
}

function scheduleEnhanceNumberControl(inputEl) {
  const enhance = () => enhanceNumberControl(inputEl);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(enhance);
  else setTimeout(enhance, 0);
}

function createMaterialSelect(items, currentValue, onChange, opts = {}) {
  const sel = document.createElement("select");
  sel.className = "select";
  if (opts.disabled) sel.disabled = true;
  if (opts.navigateOptions) sel.dataset.navigateOptions = "1";

  const current = String(currentValue ?? "");
  populateSelectOptions(sel, items, current);
  sel.addEventListener("change", () => onChange(sel.value));
  scheduleEnhanceSelectControl(sel);
  return sel;
}

function inputText(value, onChange, opts = {}) {
  const inp = document.createElement("input");
  inp.className = "input";
  inp.value = String(value ?? "");
  inp.type = opts.type || "text";
  if (opts.disabled) inp.disabled = true;
  if (opts.readOnly) {
    inp.readOnly = true;
    inp.setAttribute("readonly", "");
  }
  inp.addEventListener("change", () => onChange(inp.value));
  return inp;
}

function inputNumber(value, onChange, opts = {}) {
  const inp = document.createElement("input");
  inp.className = "input";
  inp.type = "number";
  inp.step = String(opts.step ?? 0.01);
  if (opts.min != null) inp.min = String(opts.min);
  if (opts.max != null) inp.max = String(opts.max);
  inp.value = String(value ?? 0);

  let lastEmitted = null;

  const isInRange = (next) => {
    if (opts.min != null && next < Number(opts.min)) return false;
    if (opts.max != null && next > Number(opts.max)) return false;
    return true;
  };

  const normalizeValue = (commit) => {
    let next = Number(inp.value);
    if (!Number.isFinite(next)) {
      if (!commit) return null;
      next = Number(value ?? 0);
    }
    if (opts.integer) next = Math.round(next);
    if (commit && opts.min != null) next = Math.max(Number(opts.min), next);
    if (commit && opts.max != null) next = Math.min(Number(opts.max), next);
    return next;
  };

  const emit = (commit = true) => {
    const next = normalizeValue(commit);
    if (next == null) return;
    if (!commit && !isInRange(next)) return;
    if (lastEmitted === next) {
      if (commit && String(inp.value) !== String(next)) inp.value = String(next);
      return;
    }
    lastEmitted = next;
    if (commit) inp.value = String(next);
    onChange(next);
  };

  if (opts.live) inp.addEventListener("input", () => emit(false));
  inp.addEventListener("change", () => emit(true));
  scheduleEnhanceNumberControl(inp);
  return inp;
}

function mkNum(value, onChange) {
  return inputNumber(value, onChange, { step: 1, integer: true });
}

function inputCheckbox(value, onChange, opts = {}) {
  const wrap = document.createElement("label");
  wrap.className = "checkboxField";

  if (opts.label) {
    const label = document.createElement("span");
    label.className = "checkboxField__label";
    label.textContent = opts.label;
    wrap.appendChild(label);
  }

  const input = document.createElement("input");
  input.className = "checkboxField__native";
  input.type = "checkbox";
  input.checked = !!value;
  input.disabled = !!opts.disabled;
  input.setAttribute("aria-label", opts.ariaLabel || opts.label || "Toggle");
  input.addEventListener("change", () => onChange(!!input.checked));

  const switchEl = document.createElement("span");
  switchEl.className = "checkboxField__switch";
  switchEl.setAttribute("aria-hidden", "true");

  const handle = document.createElement("span");
  handle.className = "checkboxField__handle";
  switchEl.appendChild(handle);

  wrap.appendChild(input);
  wrap.appendChild(switchEl);
  return wrap;
}

function selectDataMatrixModuleSize(value, onChange) {
  const current = formatDataMatrixModuleSize(value);
  const options = DATA_MATRIX_MODULE_SIZES.map((option) => formatDataMatrixModuleSize(option));
  if (!options.includes(current)) options.unshift(current);
  return createMaterialSelect(
    options.map((option) => ({ value: option, label: option })),
    current,
    (nextValue) => onChange(normalizeDataMatrixModuleSizeValue(nextValue))
  );
}

function selectSymbolSize(value, onChange) {
  const current = normalizeDataMatrixSymbolSizeValue(value, "22X22");
  const sizes = DATA_MATRIX_SYMBOL_SIZE_OPTIONS.slice();
  if (!sizes.includes(current)) sizes.unshift(current);
  return createMaterialSelect(
    sizes.map((size) => ({ value: size, label: size })),
    current,
    (nextValue) => onChange(normalizeDataMatrixSymbolSizeValue(nextValue, "22X22"))
  );
}

function animateInspectorSegmentSelection(control, previousTransform) {
  if (!control) return;
  const indicator = getComputedStyle(control, "::before");
  const duration = parseFloat(indicator.transitionDuration) * 1000;
  if (duration && previousTransform !== indicator.transform) {
    control.animate([{ transform: previousTransform }, { transform: indicator.transform }], {
      duration, easing: indicator.transitionTimingFunction, pseudoElement: "::before"
    });
  }
}

function selectOrientation(value, onChange, { mixed = false } = {}) {
  const selectedAngle = mixed ? null : normalizeOrientation(value);
  const control = document.createElement("div");
  control.className = "snLengthSelector inspectorSegmentedSelector orientationSelector";
  control.setAttribute("role", "radiogroup");
  if (mixed) control.setAttribute("aria-description", t("common.mixed"));
  else control.style.setProperty("--inspector-segment-index", ALLOWED_ORIENTATIONS.indexOf(selectedAngle));

  for (const angle of ALLOWED_ORIENTATIONS) {
    const segment = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "fieldOrientation";
    radio.value = String(angle);
    radio.checked = angle === selectedAngle;
    radio.tabIndex = radio.checked || (mixed && angle === ALLOWED_ORIENTATIONS[0]) ? 0 : -1;
    radio.addEventListener("change", () => {
      if (!radio.checked || angle === selectedAngle) return;
      const wasFocused = document.activeElement === radio;
      const previousTransform = mixed ? null : getComputedStyle(control, "::before").transform;
      onChange(angle);
      const next = elPropsPanel.querySelector(".orientationSelector");
      if (previousTransform !== null) animateInspectorSegmentSelection(next, previousTransform);
      if (wasFocused) next?.querySelector("input:checked")?.focus({ preventScroll: true });
    });
    const label = document.createElement("span");
    label.textContent = `${angle}\u00B0`;
    segment.append(radio, label);
    control.appendChild(segment);
  }
  return control;
}

function selectOffsetName(value, onChange) {
  const opts = state.dateOffsets.map(o => o.name);
  return createMaterialSelect(
    [{ value: "", label: "(none)" }, ...opts.map((name) => ({ value: name, label: name }))],
    value ?? "",
    onChange
  );
}

function selectStringOptions(value, options, onChange) {
  const current = value ?? "";
  const list = [];

  if (current && !options.includes(current)) list.push(current);
  options.forEach(opt => { if (!list.includes(opt)) list.push(opt); });
  return createMaterialSelect(
    list.map((option) => ({ value: option, label: option })),
    current,
    onChange
  );
}

function getSupportedSeparatorValue(value, options, fallback) {
  const current = value ?? fallback;
  return options.some(opt => opt.value === current) ? current : fallback;
}

function getSeparatorLabelKey(value) {
  if (value === "") return "separator.none";
  if (value === " ") return "separator.space";
  if (value === ":") return "separator.colon";
  if (value === ".") return "separator.dot";
  if (value === ",") return "separator.comma";
  if (value === "-") return "separator.dash";
  if (value === "\\") return "separator.backslash";
  return null;
}

function localizeSeparatorOptions(options) {
  return options.map((option) => {
    const labelKey = getSeparatorLabelKey(option.value);
    return {
      value: option.value,
      label: labelKey ? t(labelKey) : option.label
    };
  });
}

function selectTimeSeparator(value, onChange) {
  const current = getSupportedSeparatorValue(value, TIME_SEPARATOR_OPTIONS, ":");
  return createMaterialSelect(localizeSeparatorOptions(TIME_SEPARATOR_OPTIONS), current, onChange);
}

function selectDateFormat(value, locale, onChange) {
  const currentFormat = value || "dd/MM/yy";
  const currentLocale = locale || "en";
  const currentValue = `${currentFormat}::${currentLocale}`;
  const options = [];

  if (!DATE_TEXT_FORMAT_OPTIONS.some(opt => opt.value === currentValue)) {
    options.push({ value: currentValue, format: currentFormat, locale: currentLocale, label: currentFormat });
  }
  DATE_TEXT_FORMAT_OPTIONS.forEach(opt => {
    if (!options.some(item => item.value === opt.value)) options.push(opt);
  });
  return createMaterialSelect(options, currentValue, (nextValue) => {
    const selected = options.find(opt => opt.value === nextValue);
    onChange(selected?.format ?? currentFormat, selected?.locale ?? currentLocale);
  });
}

function selectDateSeparator(value, onChange) {
  const current = getSupportedSeparatorValue(value, DATE_SEPARATOR_OPTIONS, ".");
  return createMaterialSelect(localizeSeparatorOptions(DATE_SEPARATOR_OPTIONS), current, onChange);
}

function normalizeTimeFormat(value) {
  return String(value ?? "").replace(/'/g, "");
}
