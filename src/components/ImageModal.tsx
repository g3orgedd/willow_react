import './ImageModal.css';

export function ImageModal() {
  return (
    <div id="imageModal" className="modal hidden" aria-hidden="true">
      <div className="modal__backdrop" data-image-modal-close="1" />
      <div className="modal__card modal__card--builder templateWizard imageModal surface-card" role="dialog" aria-modal="true" aria-labelledby="imageModalTitle" tabIndex={-1}>
        <header className="modal__header">
          <h2 className="modal__title" id="imageModalTitle">Add image</h2>
          <button id="btnCloseImage" className="btn btn--text modal__close templateWizard__close" type="button" aria-label="Close">
            <img className="iconButton__icon" src="/resourses/Icons/close_24dp.svg" alt="" aria-hidden="true" />
          </button>
        </header>
        <div className="dialogContent templateWizard__content imageModal__content">
          <div className="imageModal__layout">
            <div className="imageModal__editor">
              <input id="imageFile" type="file" accept=".png,.jpg,.jpeg,.bmp,image/png,image/jpeg,image/bmp" hidden />
              <button id="imageDropZone" className="btn imageModal__preview" type="button" aria-label="Choose an image" aria-describedby="imagePreviewFormats">
                <img id="imagePreview" alt="Monochrome print preview" draggable={false} hidden />
                <span id="imagePreviewEmpty" className="imageModal__empty">
                  <span className="imageModal__icon" aria-hidden="true" />
                  <span id="imagePreviewEmptyTitle">Choose an image or drag it here</span>
                  <span id="imagePreviewFormats" className="imageModal__formats">PNG, JPEG, BMP</span>
                </span>
              </button>
              <div id="imageModalError" className="note" role="alert" />
            </div>
            <div className="imageModal__settings inspector">
              <section className="inspectorSection" aria-labelledby="imageSizeTitle">
                <h3 id="imageSizeTitle" className="inspectorSection__title">Image size</h3>
                <div className="inspectorSection__content">
                  <div className="imageModal__size">
                    <div className="fieldRow">
                      <label id="imageWidthLabel" htmlFor="imageWidth">Width (mm)</label>
                      <input id="imageWidth" className="input" type="number" min="0.01" step="0.01" disabled />
                    </div>
                    <div className="fieldRow">
                      <label id="imageHeightLabel" htmlFor="imageHeight">Height (mm)</label>
                      <input id="imageHeight" className="input" type="number" min="0.01" step="0.01" disabled />
                    </div>
                  </div>
                  <label className="checkboxField inspectorSwitch">
                    <span id="imageKeepRatioLabel" className="checkboxField__label">Keep proportions</span>
                    <input id="imageKeepRatio" className="checkboxField__native" type="checkbox" role="switch" defaultChecked disabled />
                    <span className="checkboxField__switch" aria-hidden="true"><span className="checkboxField__handle" /></span>
                  </label>
                </div>
              </section>
              <section className="inspectorSection" aria-labelledby="imagePrintTitle">
                <h3 id="imagePrintTitle" className="inspectorSection__title">Black-and-white printing</h3>
                <div className="inspectorSection__content">
                  <div className="fieldRow">
                    <div className="imageModal__thresholdHeading">
                      <label id="imageThresholdLabel" htmlFor="imageThreshold">Black threshold</label>
                      <output id="imageThresholdValue" htmlFor="imageThreshold" aria-live="off">128</output>
                    </div>
                    <div className="zoom__sliderWrap">
                      <input id="imageThreshold" className="zoomRange" type="range" min="0" max="255" defaultValue="128" disabled />
                      <span className="zoom__track zoom__track--active" aria-hidden="true" />
                      <span className="zoom__track zoom__track--inactive" aria-hidden="true" />
                      <span className="zoom__handle" aria-hidden="true" />
                    </div>
                  </div>
                  <label className="checkboxField inspectorSwitch">
                    <span id="imageInvertLabel" className="checkboxField__label">Invert black and white</span>
                    <input id="imageInvert" className="checkboxField__native" type="checkbox" role="switch" disabled />
                    <span className="checkboxField__switch" aria-hidden="true"><span className="checkboxField__handle" /></span>
                  </label>
                </div>
              </section>
            </div>
          </div>
        </div>
        <footer className="modal__actions templateWizard__footer">
          <div className="imageModal__selection statusbar__selection" aria-live="polite" aria-atomic="true">
            <span className="statusbar__group statusbar__object">
              <span className="imageModal__icon" aria-hidden="true" />
              <span id="imageFileName" className="statusbar__name" />
            </span>
            <span id="imagePixelSize" className="statusbar__group statusbar__number" />
          </div>
          <div className="imageModal__actions">
            <button id="btnCancelImage" className="btn btn--text" type="button">Cancel</button>
            <button id="btnConfirmImage" className="btn btn--primary" type="button" aria-keyshortcuts="Control+Enter Meta+Enter" disabled>Place on template</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
