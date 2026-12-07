import { ModalCloseButton } from './ModalCloseButton';
import './TextBlockModal.css';

const alignmentOptions = [
  { value: 'Left', label: 'Left', path: 'M3 3h18v2H3zm0 4h12v2H3zm0 4h18v2H3zm0 4h12v2H3zm0 4h18v2H3z' },
  { value: 'Centre', label: 'Centre', path: 'M3 3h18v2H3zm4 4h10v2H7zm-4 4h18v2H3zm4 4h10v2H7zm-4 4h18v2H3z' },
  { value: 'Right', label: 'Right', path: 'M3 3h18v2H3zm6 4h12v2H9zm-6 4h18v2H3zm6 4h12v2H9zm-6 4h18v2H3z' },
  { value: 'Full', label: 'Justified', path: 'M3 3h18v2H3zm0 4h18v2H3zm0 4h18v2H3zm0 4h18v2H3zm0 4h18v2H3z' },
];

export function TextBlockModal() {
  return (
    <div id="textBlockModal" className="modal hidden" aria-hidden="true">
      <div className="modal__backdrop" data-text-block-close="1" />
      <div className="modal__card modal__card--builder templateWizard surface-card" role="dialog" aria-modal="true" aria-labelledby="textBlockTitle" tabIndex={-1}>
        <header className="modal__header">
          <div id="textBlockTitle" className="modal__title">Add text block</div>
          <ModalCloseButton dismissAction="btnCancelTextBlock" />
        </header>
        <div className="dialogContent templateWizard__content">
          <div className="textBlockModal__layout">
            <textarea id="textBlockValue" className="textarea textBlockModal__text" aria-label="Text" spellCheck={false} />
            <div className="textBlockModal__settings inspector">
              <section className="inspectorSection" aria-labelledby="textBlockTypographyTitle">
                <h3 id="textBlockTypographyTitle" className="inspectorSection__title">Text settings</h3>
                <div className="inspectorSection__content">
                  <div className="fieldRow">
                    <label id="textBlockFontLabel" htmlFor="textBlockFont">Font</label>
                    <select id="textBlockFont" className="select" data-navigate-options="1"><option value="Arial">Arial</option></select>
                  </div>
                  <div className="textBlockModal__pair textBlockModal__pair--typography">
                    <div className="fieldRow">
                      <label id="textBlockStyleLabel" htmlFor="textBlockStyle">Style</label>
                      <select id="textBlockStyle" className="select" data-navigate-options="1">
                        <option value="normal">Regular</option>
                        <option value="bold">Bold</option>
                        <option value="italic">Italic</option>
                        <option value="bold italic">Bold italic</option>
                      </select>
                    </div>
                    <div className="fieldRow">
                      <label id="textBlockPitchLabel" htmlFor="textBlockPitch">Size (pt)</label>
                      <input id="textBlockPitch" className="input" type="number" min="1" max="1000" step="1" />
                    </div>
                  </div>
                  <div className="fieldRow">
                    <span id="textBlockAlignmentLabel">Alignment</span>
                    <div id="textBlockAlignment" className="snLengthSelector inspectorSegmentedSelector orientationSelector" role="radiogroup" aria-labelledby="textBlockAlignmentLabel">
                      {alignmentOptions.map(({ value, label, path }) => (
                        <label key={value}>
                          <input type="radio" name="text-block-alignment" value={value} aria-label={label} data-tooltip={label} />
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              </section>
              <section className="inspectorSection" aria-labelledby="textBlockFrameTitle">
                <h3 id="textBlockFrameTitle" className="inspectorSection__title">Frame size</h3>
                <div className="inspectorSection__content textBlockModal__pair">
                  <div className="fieldRow">
                    <label id="textBlockWidthLabel" htmlFor="textBlockWidth">Width (mm)</label>
                    <input id="textBlockWidth" className="input" type="number" min="0.01" step="0.01" />
                  </div>
                  <div className="fieldRow">
                    <label id="textBlockHeightLabel" htmlFor="textBlockHeight">Height (mm)</label>
                    <input id="textBlockHeight" className="input" type="number" min="0.01" step="0.01" />
                  </div>
                </div>
              </section>
              <section id="textBlockAdvanced" className="inspectorSection is-collapsed">
                <button id="textBlockAdvancedToggle" className="inspectorSection__header textBlockModal__advancedToggle" type="button" aria-controls="textBlockAdvancedBody" aria-expanded="false" aria-labelledby="textBlockAdvancedTitle" aria-describedby="textBlockAdvancedSummary">
                  <span className="textBlockModal__advancedCopy">
                    <span id="textBlockAdvancedTitle" className="inspectorSection__title">Advanced</span>
                    <span id="textBlockAdvancedSummary" className="note" />
                  </span>
                  <span className="inspectorSection__toggle" aria-hidden="true" />
                </button>
                <div id="textBlockAdvancedBody" className="inspectorSection__reveal">
                  <div className="inspectorSection__body">
                    <div className="inspectorSection__content">
                      <div className="fieldRow">
                        <label id="textBlockMinimumLabel" htmlFor="textBlockMinimum">Minimum size (pt)</label>
                        <input id="textBlockMinimum" className="input" type="number" min="1" max="200" step="1" aria-describedby="textBlockMinimumHint" />
                      </div>
                      <div id="textBlockMinimumHint" className="note">Text can shrink to this size to fit the frame.</div>
                      <div className="inspectorSwitchCard">
                        <label className="checkboxField inspectorSwitch">
                          <span id="textBlockHyphenationLabel" className="checkboxField__label">Hyphenate long words</span>
                          <input id="textBlockHyphenation" className="checkboxField__native" type="checkbox" role="switch" />
                          <span className="checkboxField__switch" aria-hidden="true"><span className="checkboxField__handle" /></span>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </div>
        <div id="textBlockError" className="note textBlockModal__error" role="alert" />
        <footer className="modal__actions templateWizard__footer">
          <div id="textBlockStats" className="textBlockModal__stats statusbar__selection" role="group" aria-label="Text statistics">
            <span className="statusbar__group"><span id="textBlockCharacters" className="statusbar__number" /><span id="textBlockCharactersLabel" className="statusbar__label" /></span>
            <span className="statusbar__group"><span id="textBlockParagraphs" className="statusbar__number" /><span id="textBlockParagraphsLabel" className="statusbar__label" /></span>
            <span className="statusbar__group"><span id="textBlockLines" className="statusbar__number" /><span id="textBlockLinesLabel" className="statusbar__label" /></span>
          </div>
          <div className="textBlockModal__actions">
            <button id="btnCancelTextBlock" className="btn btn--text" type="button">Cancel</button>
            <button id="btnConfirmTextBlock" className="btn btn--primary" type="button" aria-keyshortcuts="Control+Enter Meta+Enter">Place on template</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
