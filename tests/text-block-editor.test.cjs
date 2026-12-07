const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function harness() {
  const elements = new Map();
  const alignmentInputs = ['Left', 'Centre', 'Right', 'Full'].map(value => ({ value, checked: false }));
  const element = id => {
    if (!elements.has(id)) {
      const classes = new Set(id === 'textBlockModal' ? ['hidden'] : []);
      elements.set(id, { id, value: '', checked: false, disabled: false, hidden: false,
        classList: { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value),
          toggle: (value, enabled) => enabled ? classes.add(value) : classes.delete(value) },
        dataset: {}, style: { setProperty() {} }, setAttribute() {}, focus() {}, replaceChildren() {}, setSelectionRange() {},
        querySelector: selector => id === 'textBlockAlignment' && selector === 'input:checked' ? alignmentInputs.find(input => input.checked) : null,
        querySelectorAll: selector => id === 'textBlockAlignment' && selector === 'input' ? alignmentInputs : [] });
    }
    return elements.get(id);
  };
  const calls = { history: 0, render: 0, placements: [] };
  const context = { console, state: { xmlDoc: {}, fields: [], fieldByName: new Map(), subImage: {} },
    document: { getElementById: element, createElement: tag => ({ tag }), activeElement: { focus() {} }, body: element('body') },
    t: key => key, CSS: { escape: value => value }, getCurrentUiLanguage: () => 'ru',
    clearPendingCanvasPlacement() {}, openNotificationModal() {},
    mmToInternal: value => Math.round(value * 100), getAvailableTextFontFamilies: () => ['Arial', 'Calibri'],
    pushHistory: () => calls.history++, renderAll: () => calls.render++, constrainCurrentFieldPositionsInternal() {},
    beginCanvasPlacement: request => calls.placements.push(request),
  };
  context.globalThis = context; vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/modules/43-text-block-editor.js'), 'utf8'), context);
  const selectAlignment = value => alignmentInputs.forEach(input => { input.checked = value === input.value; });
  return { context, element, calls, selectAlignment };
}
function imported(h) {
  const field = { name: 'Field00', fldType: 'ComplexText', data: { defaultValue: 'Block Field\r\n1\r\n2' },
    calcData: 'Block Field\r\n1\r\n2', geom: { x: 225, y: 142, w: 2000, h: 2000 }, text: { pitch: 10, face: null },
    block: { width: 2000, height: 2000, minFontSize: 4, justification: null, hyphenation: null, compatibility: 0 } };
  h.context.state.fields.push(field); h.context.openTextBlockModal(field); return field;
}
test('new block remains a draft until placement and uses multiline CIFF text', () => {
  const h = harness(); h.context.openTextBlockModal();
  h.element('textBlockValue').value = 'Block Field\n1\n2\n3\n4\n5';
  h.context.confirmTextBlockModal();
  assert.equal(h.calls.history, 0); assert.equal(h.context.state.fields.length, 0);
  assert.equal(h.calls.placements.length, 1);
  const request = h.calls.placements[0];
  assert.equal(request.fldType, 'ComplexText'); assert.equal(request.toolButtonId, 'addTextBlock');
  assert.equal(request.options.value, 'Block Field\r\n1\r\n2\r\n3\r\n4\r\n5');
  assert.equal(request.options.width, 2000); assert.equal(request.options.height, 2000);
  assert.equal(request.options.block.minFontSize, 4);
});
test('unchanged Apply and Cancel preserve absent imported properties and CRLF', () => {
  const h = harness(), field = imported(h), before = JSON.stringify(field);
  h.context.confirmTextBlockModal();
  assert.equal(JSON.stringify(field), before); assert.equal(h.calls.history, 0);
  h.context.openTextBlockModal(field); h.element('textBlockValue').value = 'discard'; h.context.closeTextBlockModal();
  assert.equal(JSON.stringify(field), before); assert.equal(h.calls.history, 0);
});
test('editing updates only changed block properties in one history transaction', () => {
  const h = harness(), field = imported(h);
  h.element('textBlockValue').value = 'Changed\nsecond'; h.element('textBlockWidth').value = '18';
  h.selectAlignment('Centre'); h.context.confirmTextBlockModal();
  assert.equal(field.data.defaultValue, 'Changed\r\nsecond'); assert.equal(field.calcData, field.data.defaultValue);
  assert.equal(field.geom.w, 1800); assert.equal(field.block.width, 1800); assert.equal(field.geom.x, 225);
  assert.equal(field.block.justification, 'Centre'); assert.equal(field.block.hyphenation, null);
  assert.equal(field.text.face, null); assert.equal(h.calls.history, 1); assert.equal(h.calls.render, 1);
});
test('imported justified alignment is selected and can be changed through the segmented control', () => {
  const h = harness(), field = imported(h);
  field.block.justification = 'Full';
  h.context.openTextBlockModal(field);
  assert.equal(h.element('textBlockAlignment').querySelector('input:checked').value, 'Full');
  assert.equal(h.element('textBlockValue').style.textAlign, 'justify');
  h.selectAlignment('Right');
  h.context.confirmTextBlockModal();
  assert.equal(field.block.justification, 'Right');
  assert.equal(h.calls.history, 1);
});
test('draft statistics count Unicode characters, blank-line separated paragraphs and explicit lines', () => {
  const h = harness();
  h.context.openTextBlockModal();
  h.element('textBlockValue').value = '🙂\nб\n\nв';
  h.context.syncTextBlockControls();
  assert.equal(h.element('textBlockCharacters').textContent, '6');
  assert.equal(h.element('textBlockCharactersLabel').textContent, 'textBlock.characters.many');
  assert.equal(h.element('textBlockParagraphs').textContent, '2');
  assert.equal(h.element('textBlockParagraphsLabel').textContent, 'textBlock.paragraphs.few');
  assert.equal(h.element('textBlockLines').textContent, '4');
  assert.equal(h.element('textBlockLinesLabel').textContent, 'textBlock.lines.few');
});
test('invalid dimensions and font ranges cannot be committed', () => {
  const h = harness(); h.context.openTextBlockModal();
  for (const [id, value] of [['textBlockWidth', '0'], ['textBlockHeight', '-1'], ['textBlockPitch', '3'], ['textBlockMinimum', '11']]) {
    h.context.openTextBlockModal(); h.element(id).value = value; h.context.confirmTextBlockModal();
    assert.equal(h.calls.placements.length, 0); assert.equal(h.element('btnConfirmTextBlock').disabled, true);
  }
});
test('editing rejects a switched document or removed target', () => {
  const h = harness(), field = imported(h); h.element('textBlockValue').value = 'changed';
  h.context.state.xmlDoc = {}; h.context.confirmTextBlockModal();
  assert.equal(h.calls.history, 0); assert.equal(h.element('textBlockError').textContent, 'textBlock.documentChanged');
  h.context.openTextBlockModal(field); h.context.state.fields.length = 0; h.element('textBlockValue').value = 'changed'; h.context.confirmTextBlockModal();
  assert.equal(h.calls.history, 0);
});
test('font points honor imported PitchResolution without rewriting an unchanged source', () => {
  const h = harness(), field = imported(h); field.text.pitchResolution = 2;
  h.context.openTextBlockModal(field); assert.equal(h.element('textBlockPitch').value, '5');
  h.context.confirmTextBlockModal(); assert.equal(field.text.pitch, 10); assert.equal(h.calls.history, 0);
  h.context.openTextBlockModal(field); h.element('textBlockPitch').value = '7.5'; h.context.confirmTextBlockModal();
  assert.equal(field.text.pitch, 15); assert.equal(field.text.pitchResolution, 2); assert.equal(h.calls.history, 1);
});
test('text limit counts serialized UTF-16 CRLF units and rejects embedded NUL', () => {
  const h = harness();
  for (const value of ['a'.repeat(4097), 'a'.repeat(4095) + '\n', 'text\0value']) {
    h.context.openTextBlockModal(); h.element('textBlockValue').value = value; h.context.confirmTextBlockModal();
    assert.equal(h.calls.placements.length, 0); assert.equal(h.element('textBlockError').textContent, 'textBlock.invalidText');
  }
});
