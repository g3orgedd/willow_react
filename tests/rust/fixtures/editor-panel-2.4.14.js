// Frozen pre-migration panel builders, preserving DOM and callback semantics.
function appendTextFontControls(wrap, fields) {
  const targets = fields.filter(supportsFontSizeEditing);
  if (!targets.length) return;
  const faces = targets.map(getEffectiveTextFontFamily);
  const mixedFace = faces.some((face) => face !== faces[0]);
  const options = getAvailableTextFontFamilies().map((face) => ({ value: face, label: face }));
  faces.forEach((face) => {
    if (!options.some((option) => option.value === face)) {
      options.push({ value: face, label: `${face} (${t('field.fontUnavailable')})` });
    }
  });
  if (mixedFace) options.unshift({ value: '', label: t('common.mixed') });
  const faceSelect = createMaterialSelect(options, mixedFace ? '' : faces[0], (face) => {
    if (face && isTextFontAvailable(face)) applyTextFontChange(targets, { face });
  });
  faceSelect.dataset.fontFaceSelect = '1';
  appendInspectorItem(wrap, 'text', fieldRow(t('field.fontFamily'), faceSelect), { fullWidth: true });
  if (faces.some((face) => !isTextFontAvailable(face))) {
    const note = document.createElement('div');
    note.className = 'note';
    note.textContent = t('field.fontUnavailablePreview');
    appendInspectorItem(wrap, 'text', note, { fullWidth: true });
  }
  const styles = targets.map(getTextFieldFontStyle);
  const mixedStyle = styles.some((style) => style !== styles[0]);
  const styleOptions = [
    { value: 'normal', label: t('field.fontRegular') },
    { value: 'bold', label: t('field.fontBold') },
    { value: 'italic', label: t('field.fontItalic') },
    { value: 'bold italic', label: t('field.fontBoldItalic') },
  ];
  if (mixedStyle) styleOptions.unshift({ value: '', label: t('common.mixed') });
  appendInspectorItem(wrap, 'text', fieldRow(t('field.fontStyle'), createMaterialSelect(
    styleOptions, mixedStyle ? '' : styles[0], (style) => {
      if (style) applyTextFontChange(targets, { bold: style.includes('bold'), italic: style.includes('italic') });
    }
  )), { fullWidth: true });
}

function buildDataMatrixPanel(f) {
  const dm = f.barcode.dataMatrix;
  const appliedProfileId = getDataMatrixAppliedProfileId(f);
  const wrap = document.createElement("div");
  wrap.className = "dmEditor";

  const profileSection = document.createElement("section");
  profileSection.className = "dmEditor__profileSection";
  const profileTitle = document.createElement("h3");
  profileTitle.className = "dmEditor__sectionTitle";
  profileTitle.textContent = t("datamatrix.profile");
  const profileRow = document.createElement("div");
  profileRow.className = "dmEditor__profileRow";

  const selectedProfileId = dataMatrixProfileSelections.has(f) ? dataMatrixProfileSelections.get(f) : appliedProfileId;
  const profileSelect = createMaterialSelect(getDataMatrixProfileOptions(), selectedProfileId, (value) => {
    dataMatrixProfileSelections.set(f, value);
  });
  profileSelect.setAttribute("aria-label", t("datamatrix.profile"));
  profileRow.appendChild(profileSelect);

  const applyBtn = createPanelActionButton("md-filled-tonal-button", t("datamatrix.applyShort"), () => {
    const p = profileSelect.value;
    if (!p) return;
    const historySnapshot = snapshotState();
    if (!applyDataMatrixProfileSettings(f, p)) return;
    dm.appliedProfileId = p;
    dataMatrixProfileSelections.delete(f);
    pushHistory(false, historySnapshot);
    constrainCurrentFieldPositionsInternal([f]);
    renderAll();
  });
  applyBtn.classList.add("dmEditor__applyButton");
  applyBtn.setAttribute("aria-label", t("datamatrix.applyProfile"));
  profileRow.appendChild(applyBtn);
  profileSection.appendChild(profileTitle);
  profileSection.appendChild(profileRow);
  wrap.appendChild(profileSection);

  const val = getDataMatrixProfileErrors(f, appliedProfileId);
  const status = document.createElement("div");
  status.className = `dmValidationStatus dmValidationStatus--${val.length ? "error" : "ok"}`;
  status.setAttribute("role", "status");
  const statusIcon = document.createElement("span");
  statusIcon.className = "dmValidationStatus__icon";
  statusIcon.setAttribute("aria-hidden", "true");
  statusIcon.textContent = val.length ? "!" : "";
  const vbody = document.createElement("div");
  vbody.className = "dmValidationStatus__message";
  const profileLabel = getDataMatrixProfileLabel(appliedProfileId);
  vbody.textContent = appliedProfileId
    ? [t(val.length ? "datamatrix.validationProfileMismatch" : "datamatrix.validationProfileOk", { profile: profileLabel }), ...val].join("\n")
    : val.length ? val.join("\n") : t("datamatrix.validationOk");
  status.appendChild(statusIcon);
  status.appendChild(vbody);
  profileSection.appendChild(status);

  const segSection = document.createElement("section");
  segSection.className = "dmSegments";

  const segHead = document.createElement("div");
  segHead.className = "dmSegments__header";
  const segTitle = document.createElement("h3");
  segTitle.className = "dmEditor__sectionTitle";
  segTitle.textContent = `${t("datamatrix.segments")} (${dm.segments.length})`;
  segTitle.setAttribute("aria-live", "polite");
  const segAddBtn = createPanelActionButton("md-filled-tonal-button", t("datamatrix.addShort"), () => {
    pushHistory();
    dm.segments.push({ index: dm.segments.length, srcField: null, defaultValue: "", dataType: 5 });
    normalizeDmSegments(dm);
    dm.structureDirty = true;
    synchronizeDataMatrixEditorState(f);
    renderAll();
    const segmentList = elDmPanel.querySelector(".dmSegments__list");
    if (segmentList) {
      segmentList.querySelector(".dmSegmentItem:last-child .dmSegmentItem__defaultInput")?.focus({ preventScroll: true });
      segmentList.scrollTo({
        top: segmentList.scrollHeight,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
      });
    }
  });
  segAddBtn.classList.add("dmSegments__addButton");
  segAddBtn.setAttribute("aria-label", t("datamatrix.addSegment"));
  const addIcon = document.createElement("img");
  addIcon.className = "iconButton__icon";
  addIcon.src = "./resourses/Icons/add_24dp.svg";
  addIcon.alt = "";
  addIcon.setAttribute("aria-hidden", "true");
  segAddBtn.prepend(addIcon);
  segHead.appendChild(segTitle);
  segHead.appendChild(segAddBtn);
  segSection.appendChild(segHead);

  const segWrap = document.createElement("div");
  segWrap.className = "dmSegments__list";

  dm.segments.forEach((s, idx) => {
    const row = document.createElement("div");
    row.className = "dmSegmentItem";
    row.innerHTML = `
      <div class="dmSegmentItem__head">
        <div class="dmSegmentItem__index">#${idx}</div>
        <div class="dmSegmentItem__actions">
          <div class="dmSegmentItem__reorder">
            <button class="btn btn--ghost dmSegmentItem__action" type="button" data-act="up">
              <img class="topbarAction__icon" src="./resourses/Icons/arrow_upward_24dp.svg" alt="" aria-hidden="true"/>
            </button>
            <button class="btn btn--ghost dmSegmentItem__action" type="button" data-act="down">
              <img class="topbarAction__icon" src="./resourses/Icons/arrow_downward_24dp.svg" alt="" aria-hidden="true"/>
            </button>
          </div>
          <button class="btn btn--ghost dmSegmentItem__action" type="button" data-act="del">
            <img class="topbarAction__icon" src="./resourses/Icons/delete_24dp.svg" alt="" aria-hidden="true"/>
          </button>
        </div>
      </div>
    `;

    const grid = document.createElement("div");
    grid.className = "dmSegmentItem__grid";

    const srcSel = createMaterialSelect(
      [{ value: "", label: t("common.none") }, ...state.fields.map((ff) => ({ value: ff.name, label: ff.name }))],
      s.srcField ?? "",
      (nextValue) => {
        pushHistory();
        s.srcField = nextValue || null;
        dm.structureDirty = true;
        synchronizeDataMatrixEditorState(f);
        renderAll();
      }
    );

    const defInp = inputText(s.defaultValue || "", (nextValue) => {
      pushHistory();
      s.defaultValue = nextValue;
      synchronizeDataMatrixEditorState(f);
      refreshCanvasPreviews();
    });

    srcSel.setAttribute("aria-label", `SrcFieldName #${idx}`);
    defInp.setAttribute("aria-label", `Default #${idx}`);
    defInp.classList.add("dmSegmentItem__defaultInput");
    grid.appendChild(labeledMini("SrcFieldName", srcSel));
    grid.appendChild(labeledMini("Default", defInp));
    row.appendChild(grid);

    row.querySelectorAll("button[data-act]").forEach((b) => {
      const actionLabels = {
        up: "datamatrix.moveSegmentUp",
        down: "datamatrix.moveSegmentDown",
        del: "datamatrix.deleteSegment"
      };
      b.setAttribute("aria-label", t(actionLabels[b.dataset.act]));
      b.disabled = (b.dataset.act === "up" && idx === 0) ||
        (b.dataset.act === "down" && idx === dm.segments.length - 1);
      b.addEventListener("click", () => {
        const act = b.dataset.act;
        pushHistory();
        if (act === "del") dm.segments.splice(idx, 1);
        if (act === "up" && idx > 0) [dm.segments[idx - 1], dm.segments[idx]] = [dm.segments[idx], dm.segments[idx - 1]];
        if (act === "down" && idx < dm.segments.length - 1) [dm.segments[idx + 1], dm.segments[idx]] = [dm.segments[idx], dm.segments[idx + 1]];
        normalizeDmSegments(dm);
        dm.structureDirty = true;
        synchronizeDataMatrixEditorState(f);
        renderAll();
        if (act === "up" || act === "down") {
          const segmentList = elDmPanel.querySelector(".dmSegments__list");
          const movedRow = segmentList?.children[dm.segments.indexOf(s)];
          if (movedRow) {
            movedRow.querySelector(`[data-act="${act}"]`)?.focus({ preventScroll: true });
            const listBounds = segmentList.getBoundingClientRect();
            const rowBounds = movedRow.getBoundingClientRect();
            let offset = 0;
            if (rowBounds.top < listBounds.top + 4 || rowBounds.height > segmentList.clientHeight - 8) {
              offset = rowBounds.top - listBounds.top - 4;
            } else if (rowBounds.bottom > listBounds.top + segmentList.clientHeight - 4) {
              offset = rowBounds.bottom - listBounds.top - segmentList.clientHeight + 4;
            }
            if (offset) segmentList.scrollTo({
              top: segmentList.scrollTop + offset,
              behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
            });
          }
        }
      });
    });

    segWrap.appendChild(row);
  });

  segSection.appendChild(segWrap);
  wrap.appendChild(segSection);

  return wrap;
}
