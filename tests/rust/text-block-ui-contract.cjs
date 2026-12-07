// Project only the reviewed Text Block additions before the previous image
// projection. Existing baseline hashes and all previous controls stay frozen.
const assert = require('node:assert/strict');
const additions = {
  'public/styles.css': [
    '#textBlockModal .modal__card.modal__card--builder,\n',
    '#textBlockModal > .modal__backdrop,\n',
    '#textBlockModal .templateWizard:focus,\n',
    '#textBlockModal .templateWizard__topline,\n',
    '#textBlockModal .templateWizard__stepMeta,\n',
    '#textBlockModal .templateWizard__stepMeta,\n',
    '#textBlockModal .templateWizard__close,\n',
    '#textBlockModal .templateWizard__content,\n',
    '#textBlockModal .templateWizard__form,\n',
    '#textBlockModal .fieldRow,\n',
    '#textBlockModal .fieldRow > label,\n',
    '#textBlockModal .fieldRow > span:first-child,\n',
    '#textBlockModal :is(.input, .customNumber),\n',
    '#textBlockModal .builderFieldChoice:has(input:focus-visible:where(:not([data-no-focus-ring]))),\n',
    '#textBlockModal .templateWizard__footer,\n',
    '#textBlockModal .templateWizard__footer:has(button:not([hidden], .hidden)),\n',
    '#textBlockModal .templateWizard__footer:has(button:not([hidden], .hidden))::before,\n',
    '#textBlockModal .templateWizard__footer .btn,\n',
    '#textBlockModal #btnConfirmTextBlock,\n',
    '#textBlockModal #btnConfirmTextBlock:hover,\n',
    '#textBlockModal #btnConfirmTextBlock:disabled,\n',
    '  #textBlockModal .modal__card.modal__card--builder,\n',
    '  #textBlockModal .templateWizard__form,\n',
    '  #textBlockModal .templateWizard__footer,\n',
  ],
  'src/components/AppLayout.tsx': [
    "import { TextBlockModal } from './TextBlockModal';\n",
    '      <TextBlockModal />\n',
  ],
  'src/components/LeftPanel.tsx': [
    `            <button className="btn btn--ghost toolButton" id="addTextBlock" type="button">
              <img className="buttonIcon" src="/resourses/Icons/text_ad_24dp.svg" alt="" aria-hidden="true" />
              <span>Text block</span>
            </button>

`,
    `          <button className="btn btn--ghost toolButton" data-add-object-target="addTextBlock" type="button">
            <img className="buttonIcon" src="/resourses/Icons/text_ad_24dp.svg" alt="" aria-hidden="true" />
            <span>Text block</span>
          </button>

`,
  ],
};
function projectBeforeTextBlockFeature(name, source) {
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const prefix = name === 'public/styles.css' ? newline : '';
  const expected = additions[name] || [];
  // Check exact multiplicities before removing repeated shared selector lines.
  for (const addition of new Set(expected)) {
    const exact = prefix + addition.replaceAll('\n', newline);
    const count = expected.filter(item => item === addition).length;
    assert.equal(source.split(exact).length - 1, count, `${name}: exact Text Block feature addition`);
  }
  for (const addition of expected) source = source.replace(prefix + addition.replaceAll('\n', newline), prefix);
  return source;
}
module.exports = { projectBeforeTextBlockFeature };
