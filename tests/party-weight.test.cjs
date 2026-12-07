const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProductionGenerator, serializeGeneratedPreset } = require('../scripts/generate-glyph-reference-case.cjs');
const { createProductionCiffRuntime, decodeCiffBytes, sha256 } = require('./helpers/ciff-production-harness.cjs');

const now = new Date(2026, 9, 23, 12, 0, 0);
const expectedOrder = (gtin, box) => ['C1', gtin, 'C2', 'PRODUCT_DATE', 'C5', 'WEIGHT', 'C3', 'SN', ...(box ? ['C4', 'BOX_COUNTER'] : [])];
const sources = runtime => Array.from(runtime.state.fields.find(field => field.fldType === 'Barcode').barcode.dataMatrix.segments, segment => segment.srcField);

for (const gtin of ['GTIN', 'GTIN2']) for (const box of [false, true]) {
  test(`weighted party ${gtin} box=${box} saves ordered fixed and user-entered fields`, () => {
    const api = loadProductionGenerator();
    const draft = api.createDefaultTemplatePresetDraft();
    draft.creationKind = 'preset-builder';
    draft.dataSourceMode = 'party-code';
    draft.partyCode = { gtinFieldName: gtin, withBoxCounter: box, withWeight: true };
    const generated = api.generateTemplatePreset(draft);
    assert.equal(generated.ok, true, JSON.stringify(generated.issues));
    const bytes = serializeGeneratedPreset(api, generated);
    const runtime = createProductionCiffRuntime(bytes);
    assert.deepEqual(sources(runtime), expectedOrder(gtin, box));
    const prefix = runtime.state.fieldByName.get('C5');
    const weight = runtime.state.fieldByName.get('WEIGHT');
    assert.equal(prefix.data.defaultValue, '3101');
    assert.equal(prefix.data.maxChars, 4);
    assert.equal(prefix.data.textEntryMode, 'fixed');
    assert.equal(prefix.data.fixedLen, false);
    assert.equal(weight.data.defaultValue, '000000');
    assert.equal(weight.data.userEnterData, '000000');
    assert.equal(weight.data.maxChars, 6);
    assert.equal(weight.data.textEntryMode, 'user');
    assert.equal(weight.data.fixedLen, true);
    assert.equal(weight.text.pitch, 10);
    assert.equal(runtime.state.fieldByName.get('SN').data.maxChars, null);
    assert.equal(runtime.state.fieldByName.has('BOX_COUNTER'), box);
    const doc = new runtime.context.DOMParser().parseFromString(decodeCiffBytes(bytes), 'text/xml');
    const field = name => Array.from(doc.querySelectorAll('SubImage > Field')).find(item => item.getAttribute('Name') === name);
    assert.equal(field('C5').querySelector('Data > Object > VarText'), null);
    assert.equal(field('C5').querySelector('Data > Object > MaxNoOfChars').textContent, '4');
    assert.equal(field('WEIGHT').querySelector('Data > Object').getAttribute('Static'), '0');
    assert.equal(field('WEIGHT').querySelector('Data > Object > MaxNoOfChars').textContent, '6');
    assert.equal(field('WEIGHT').querySelector('Data > Object > VarText > UserEnterData').textContent, '000000');
    const saved = runtime.save(now, { clstOptions: { mask: 1 } });
    assert.equal(saved.prepared.validation.ok, true, JSON.stringify(saved.prepared.validation));
    const reopened = createProductionCiffRuntime(saved.bytes);
    assert.deepEqual(sources(reopened), expectedOrder(gtin, box));
    assert.equal(reopened.state.fieldByName.get('WEIGHT').data.maxChars, 6);
    assert.equal(reopened.state.fieldByName.get('C5').data.defaultValue, '3101');
  });
}

test('existing drafts default to weight disabled and toggling it off removes both new helpers', () => {
  const api = loadProductionGenerator();
  const draft = api.createDefaultTemplatePresetDraft();
  draft.creationKind = 'preset-builder';
  draft.dataSourceMode = 'party-code';
  assert.equal(api.normalizeTemplatePresetDraft({ ...draft, partyCode: {} }).partyCode.withWeight, false);
  for (const withWeight of [true, false, true, false]) {
    draft.partyCode.withWeight = withWeight;
    const result = api.generateTemplatePreset(draft);
    assert.equal(result.ok, true);
    assert.equal(result.fields.some(field => field.name === 'WEIGHT'), withWeight);
    assert.equal(result.fields.some(field => field.name === 'C5'), withWeight);
  }
});

for (const [name, hash, box] of [
  ['Party_6.ciff', '4118C60D07854367CC7B3E5796234CA93DFBED67900339738D8F23F91D5C4BC4', true],
  ['Party_7.ciff', '56D1FBD5EA8F877BBA32D5B72B0C8EFA07E93C7D2BBF4F5346E5F2D6E9CA882D', false],
]) test(`${name} retains its original 3103 prefix and source order through save/reopen`, () => {
  const bytes = fs.readFileSync(path.join(__dirname, 'fixtures/party', name));
  assert.equal(sha256(bytes), hash);
  const runtime = createProductionCiffRuntime(bytes);
  assert.deepEqual(sources(runtime), expectedOrder('GTIN', box));
  const saved = runtime.save(now, { clstOptions: { mask: 1 } });
  assert.equal(saved.prepared.validation.ok, true, JSON.stringify(saved.prepared.validation));
  const reopened = createProductionCiffRuntime(saved.bytes);
  assert.deepEqual(sources(reopened), expectedOrder('GTIN', box));
  assert.equal(reopened.state.fieldByName.get('C5').data.defaultValue, '3103');
  assert.equal(reopened.state.fieldByName.get('WEIGHT').data.maxChars, 6);
});
