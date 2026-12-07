// The image feature adds these controls, a preview branch and selectors that
// apply the existing template wizard styles to the image dialog.
// Remove only their exact reviewed text before checking the original migration
// hashes. The baseline files and every pre-existing markup byte stay protected.
const assert = require('node:assert/strict');

const additions = {
  'public/styles.css': [
    '#imageModal .modal__card.modal__card--builder,\n',
    '#imageModal > .modal__backdrop,\n',
    '#imageModal .templateWizard:focus,\n',
    '#imageModal .templateWizard__topline,\n#imageModal .templateWizard__stepMeta,\n',
    '#imageModal .templateWizard__stepMeta,\n',
    '#imageModal .templateWizard__close,\n',
    '#imageModal .templateWizard__content,\n',
    '#imageModal .templateWizard__form,\n',
    '#imageModal .fieldRow,\n',
    '#imageModal .fieldRow > label,\n#imageModal .fieldRow > span:first-child,\n',
    '#imageModal :is(.input, .customNumber),\n',
    '#imageModal .builderFieldChoice:has(input:focus-visible:where(:not([data-no-focus-ring]))),\n',
    '#imageModal .templateWizard__footer,\n',
    '#imageModal .templateWizard__footer:has(button:not([hidden], .hidden)),\n',
    '#imageModal .templateWizard__footer:has(button:not([hidden], .hidden))::before,\n',
    '#imageModal .templateWizard__footer .btn,\n',
    '#imageModal #btnConfirmImage,\n',
    '#imageModal #btnConfirmImage:hover,\n',
    '#imageModal #btnConfirmImage:disabled,\n',
    '  #imageModal .modal__card.modal__card--builder,\n',
    '  #imageModal .templateWizard__form,\n',
    '  #imageModal .templateWizard__footer,\n',
  ],
  'src/components/AppLayout.tsx': [
    "import { ImageModal } from './ImageModal';\n",
    '      <ImageModal />\n',
  ],
  'src/components/LeftPanel.tsx': [
    `            <button className="btn btn--ghost toolButton" id="addImage" type="button">
              <img className="buttonIcon" src="/resourses/Icons/toolbox/image_24dp.svg" alt="" aria-hidden="true" />
              <span>Image</span>
            </button>

`,
    `          <button className="btn btn--ghost toolButton" data-add-object-target="addImage" type="button">
            <img className="buttonIcon" src="/resourses/Icons/toolbox/image_24dp.svg" alt="" aria-hidden="true" />
            <span>Image</span>
          </button>

`,
  ],
  'src/components/TemplateInspection.tsx': [
    `  if (isInspectionGraphic(field)) return <g transform={fieldTransform(field)}>{nativeImage
    ? <image href={nativeImage.url} x="0" y="0" width={nativeImage.width} height={nativeImage.height} preserveAspectRatio="none" imageRendering="pixelated" filter={rasterFilter} />
    : <><rect width={field.width} height={field.height} fill="none" stroke="#777" strokeWidth=".08" /><text y="1.2" fontSize="1" fill="currentColor">{field.name}</text></>}</g>;
`,
  ],
};

function projectBeforeImageFeature(name, source) {
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const prefix = name === 'public/styles.css' ? newline : '';
  for (const addition of additions[name] || []) {
    const exact = prefix + addition.replaceAll('\n', newline);
    assert.equal(source.split(exact).length - 1, 1, `${name}: exact image feature addition`);
    source = source.replace(exact, prefix);
  }
  return source;
}
module.exports = { projectBeforeImageFeature };
