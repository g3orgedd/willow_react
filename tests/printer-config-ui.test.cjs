const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');

const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/utils/printerConfig.ts'), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const context = vm.createContext({
  exports: {}, Node: { TEXT_NODE: 3, CDATA_SECTION_NODE: 4 }, TextDecoder, XMLSerializer,
  DOMParser: class {
    parseFromString(xml, mime) {
      return new DOMParser({ errorHandler: { warning() {}, error(message) { throw new Error(message); }, fatalError(message) { throw new Error(message); } } }).parseFromString(xml, mime);
    }
  },
});
vm.runInContext(compiled, context);
const api = context.exports;
const plain = value => JSON.parse(JSON.stringify(value));

test('hierarchy retains interleaved XML order and independent full parameter keys', () => {
  const parsed = api.parsePrinterConfiguration('<Params><Col id=""><Str id="Before">0</Str><Col id="System"><Str id="IPAddress">192.168.1.31</Str><Col id="IOReset"><Str id="IPAddress">0.0.0.0</Str></Col><Str id="After">false</Str></Col><Str id="Last"> 001 </Str></Col></Params>');
  const rows = api.getPrinterConfigRows(parsed.tree, { query: '', onlyChanges: false, drafts: {}, collapsed: new Set() });
  assert.deepEqual(plain(rows.map(row => row.node.path.join('/'))), ['Before', 'System', 'System/IPAddress', 'System/IOReset', 'System/IOReset/IPAddress', 'System/After', 'Last']);
  assert.equal(new Set(rows.map(row => row.node.kind + row.node.key)).size, rows.length);
  assert.equal(rows.at(-1).node.param.value, ' 001 ');
});

test('search keeps parent context, expands it temporarily and restores user collapse', () => {
  const parsed = api.parsePrinterConfiguration('<Params><Col id="System"><Col id="TCPIP"><Str id="IPAddress">192.168.1.31</Str></Col></Col><Col id="Other"><Str id="Name">Device</Str></Col></Params>');
  const collapsed = new Set([api.printerPathKey(['System'])]);
  const options = { query: '', onlyChanges: false, drafts: {}, collapsed };
  const original = api.getPrinterConfigRows(parsed.tree, options).map(row => row.node.key);
  const found = api.getPrinterConfigRows(parsed.tree, { ...options, query: '192.168' });
  assert.deepEqual(plain(found.map(row => row.node.path.join('/'))), ['System', 'System/TCPIP', 'System/TCPIP/IPAddress']);
  assert.equal(collapsed.size, 1);
  assert.deepEqual(api.getPrinterConfigRows(parsed.tree, options).map(row => row.node.key), original);
  const folded = api.getPrinterConfigRows(parsed.tree, { ...options, query: '192.168', filteredCollapsed: collapsed });
  assert.equal(folded.length, 1);
});

test('changes view uses raw values, retains ancestors and never mutates snapshots or drafts', () => {
  const parsed = api.parsePrinterConfiguration('<Params><Col id="A"><Str id="X">0</Str><Str id="Empty"></Str></Col><Col id="B"><Str id="X">false</Str></Col></Params>');
  const first = parsed.params[0], empty = parsed.params[1], second = parsed.params[2];
  const drafts = { [first.key]: '001', [empty.key]: '', [second.key]: 'false' };
  const before = JSON.stringify(parsed), draftBefore = JSON.stringify(drafts);
  const rows = api.getPrinterConfigRows(parsed.tree, { query: '', onlyChanges: true, drafts, collapsed: new Set() });
  assert.deepEqual(plain(rows.map(row => row.node.path.join('/'))), ['A', 'A/X']);
  assert.equal(JSON.stringify(parsed), before); assert.equal(JSON.stringify(drafts), draftBefore);
  drafts[first.key] = first.value;
  assert.equal(api.getPrinterConfigRows(parsed.tree, { query: '', onlyChanges: true, drafts, collapsed: new Set() }).length, 0);
  drafts[empty.key] = ' ';
  assert.equal(api.getPrinterConfigRows(parsed.tree, { query: '', onlyChanges: true, drafts, collapsed: new Set() }).at(-1).node.key, empty.key);
});

test('hierarchy search supports loaded labels and deep paths without guessing parameter types', () => {
  const parsed = api.parsePrinterConfiguration('<Params><Col id="Devices"><Col id="PHds"><Col id="1"><Col id="Inputs"><Col id="Encoder"><Sta id="EncoderMode" stateType="Mode" flags="7">0</Sta><Flg id="Unknown">false</Flg></Col></Col></Col></Col></Col></Params>');
  const language = api.parsePrinterLanguage('<Language><T id="EncoderMode" t="Режим энкодера"/><StateType id="Mode"><S id="0" t="Quadrature"/><S id="1" t="Single Phase"/></StateType></Language>');
  const rows = api.getPrinterConfigRows(parsed.tree, { query: 'энкодера', onlyChanges: false, drafts: {}, collapsed: new Set(), language });
  assert.equal(rows.length, 6); assert.equal(rows.at(-1).depth, 5);
  assert.equal(api.isPrinterParamEditable(parsed.params[1]), false);
  assert.equal(api.validatePrinterValue(parsed.params[0], '2', language), 'state');
  assert.equal(api.getPrinterParamDisplayValue(parsed.params[0], '0', language), '0: Quadrature');
  assert.equal(api.getPrinterParamDisplayValue(parsed.params[1], 'false', language), 'false');
  assert.equal(api.getPrinterConfigRows(parsed.tree, { query: 'Quadrature', onlyChanges: false, drafts: {}, collapsed: new Set(), language }).at(-1).node.key, parsed.params[0].key);
});
const config = `<Params xml:space="preserve"><Col id="" flags="7"><Col id="Print"><Num id="Speed" flags="7" min="0" max="500" numType="Speed">125</Num><Str id="Name" min="2" max="16"><![CDATA[  A&B  ]]></Str><Sta id="Mode" stateType="PrinterType" min="0" max="1">1</Sta><Evt id="Start" flags="7"/><Flg id="Outputs">3</Flg><DT id="Date">2026-10-24</DT></Col></Col></Params>`;

test('printer Params parser preserves native paths, scalar values and metadata without interpreting access flags', () => {
  const parsed = api.parsePrinterConfiguration(config);
  assert.equal(parsed.xml, config);
  assert.equal(parsed.params.length, 6);
  assert.deepEqual(plain(parsed.groups), [['Print']]);
  assert.deepEqual(plain(parsed.params[0].path), ['Print', 'Speed']);
  assert.equal(parsed.params[0].attributes.flags, '7');
  assert.equal(parsed.params[1].value, '  A&B  ');
  assert.equal(api.printerPathKey(['a/b', 'c']), '["a/b","c"]');
  assert.notEqual(api.printerPathKey(['a/b', 'c']), api.printerPathKey(['a', 'b/c']));
});

test('printer parser rejects unrelated, malformed, entity-bearing and ambiguous configuration XML', () => {
  for (const xml of ['', '<ImageDesign/>', '<Params><Col>', '<!DOCTYPE Params [<!ENTITY secret "x">]><Params/>', '<Params><Num id="x">1</Num><Str id="x">x</Str></Params>']) {
    assert.throws(() => api.parsePrinterConfiguration(xml), undefined, xml);
  }
});

test('scalar validation uses actual metadata bounds and keeps events, flag masks and unknown types read-only', () => {
  const params = api.parsePrinterConfiguration(config).params;
  assert.equal(api.validatePrinterValue(params[0], '499'), null);
  assert.equal(api.validatePrinterValue(params[0], '499.5'), 'integer');
  assert.equal(api.isPrinterParamEditable(params[0]), true);
  for (const flags of ['0', '1', '4', '263', '39', '295', undefined, 'not-a-flag', '4294967296']) {
    assert.equal(api.isPrinterParamEditable({ ...params[0], attributes: { flags } }), false, String(flags));
  }
  assert.equal(api.validatePrinterValue(params[0], '-1'), 'minimum');
  assert.equal(api.validatePrinterValue(params[0], '501'), 'maximum');
  for (const value of ['', ' ', 'NaN', 'Infinity', '1,5']) assert.equal(api.validatePrinterValue(params[0], value), 'number', value);
  assert.equal(api.validatePrinterValue(params[0], '0x10'), 'integer');
  const stepped = { ...params[0], attributes: { min: '10', max: '100', interval: '5' } };
  assert.equal(api.validatePrinterValue(stepped, '15'), null);
  assert.equal(api.validatePrinterValue(stepped, '17'), 'interval');
  assert.equal(api.validatePrinterValue(params[1], 'A'), 'minimum');
  assert.equal(api.validatePrinterValue(params[1], 'x'.repeat(17)), 'maximum');
  assert.equal(api.validatePrinterValue(params[1], 'x\0'), 'xml');
  assert.equal(api.validatePrinterValue(params[2], '0.5'), 'integer');
  for (const param of params.slice(3)) {
    assert.equal(api.isPrinterParamEditable(param), false);
    assert.equal(api.validatePrinterValue(param, '1'), 'unsupported');
  }
});

test('native namespaced Language/StateType/S metadata supplies exact enum labels and values', () => {
  const language = api.parsePrinterLanguage('<Language xmlns="http://schemas.zipher.co.uk/languagefile.xsd"><Translations><T id="Speed" t="Print Speed"/><StateType id="PrinterType"><S id="0" t="Intermittent"/><S id="1" t="Continuous"/></StateType></Translations></Language>');
  assert.equal(language.labels.Speed, 'Print Speed');
  assert.deepEqual(plain(language.states.PrinterType), [{ value: '0', label: 'Intermittent' }, { value: '1', label: 'Continuous' }]);
  const param = api.parsePrinterConfiguration(config).params[2];
  assert.equal(api.validatePrinterValue(param, '1', language), null);
  assert.equal(api.validatePrinterValue(param, '01', language), 'state');
  assert.throws(() => api.parsePrinterLanguage(config));
});

test('XML backup reader decodes UTF-8, UTF-16LE and UTF-16BE and rejects oversized files', async () => {
  const text = '<Params><Str id="Имя">Тест</Str></Params>';
  const le = Buffer.concat([Buffer.from([255, 254]), Buffer.from(text, 'utf16le')]);
  const be = Buffer.from(le); be.swap16();
  for (const bytes of [Buffer.from(text), le, be]) {
    const file = { size: bytes.length, async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); } };
    assert.equal(await api.readPrinterXmlFile(file), text);
  }
  await assert.rejects(api.readPrinterXmlFile({ size: 17 * 1024 * 1024 }), /too large/);
});

const restoreConfig = inner => api.parsePrinterConfiguration(`<Params><Col id="UserInterfaces"><Col id="CLARiTY">${inner}</Col></Col></Params>`);

test('XML restore stages only an explicit changed value and retains the live parameter definitions', () => {
  const backup = restoreConfig('<Sta id="ShowJobDescriptionOnJobList" flags="7" min="-99" max="99" stateType="OldType">1</Sta><Str id="Name" flags="7">  Имя &amp; текст  </Str>');
  const live = restoreConfig('<Sta id="ShowJobDescriptionOnJobList" flags="519" max="1" def="1" stateType="NoYes">0</Sta><Str id="Name" flags="7" max="30">другое</Str><Num id="NotInBackup" flags="7">5</Num>');
  const before = JSON.stringify({ backup, live });
  const preview = api.previewPrinterRestore(backup, live);
  assert.equal(preview.entries.length, 2);
  assert.equal(preview.unchangedCount, 0);
  assert.equal(preview.entries[0].issue, null);
  assert.strictEqual(preview.entries[0].current, live.params[0]);
  assert.deepEqual(plain(preview.entries[0].current.attributes), { id: 'ShowJobDescriptionOnJobList', flags: '519', max: '1', def: '1', stateType: 'NoYes' });
  assert.deepEqual(plain(api.stagePrinterRestore(preview, [])), {});
  assert.deepEqual(plain(api.stagePrinterRestore(preview, [backup.params[0].key])), { [backup.params[0].key]: '1' });
  assert.deepEqual(plain(api.stagePrinterRestore(preview, [backup.params[1].key])), { [backup.params[1].key]: '  Имя & текст  ' });
  assert.equal(JSON.stringify({ backup, live }), before);
});

test('XML restore ignores metadata-only differences and identifies missing or changed parameter types', () => {
  const backup = restoreConfig('<Num id="Same" flags="7" max="999">1</Num><Num id="Missing" flags="7">2</Num><Sta id="DifferentType" flags="7">1</Sta>');
  const live = restoreConfig('<Num id="Same" flags="263" max="1">1</Num><Num id="DifferentType" flags="7">0</Num>');
  const preview = api.previewPrinterRestore(backup, live);
  assert.equal(preview.unchangedCount, 1);
  assert.deepEqual(plain(preview.entries.map(entry => [entry.path.at(-1), entry.issue])), [['Missing', 'missing'], ['DifferentType', 'type']]);
  assert.equal(preview.entries[0].current, null);
  for (const entry of preview.entries) assert.throws(() => api.stagePrinterRestore(preview, [entry.key]), /cannot be restored/);
});

test('XML restore cannot grant write access through backup flags or stage events and complex nodes', () => {
  for (const flags of ['263', '39', '0', undefined]) {
    const backup = restoreConfig('<Num id="Protected" flags="7">1</Num>');
    const live = restoreConfig(`<Num id="Protected"${flags === undefined ? '' : ` flags="${flags}"`}>0</Num>`);
    const preview = api.previewPrinterRestore(backup, live);
    assert.equal(preview.entries[0].issue, 'readonly', String(flags));
    assert.throws(() => api.stagePrinterRestore(preview, [preview.entries[0].key]), /cannot be restored/);
  }
  const backup = restoreConfig('<Evt id="Start" flags="7">1</Evt><Str id="Complex" flags="7">new</Str><Str id="ComplexBackup" flags="7"><Part>partial</Part></Str>');
  const live = restoreConfig('<Evt id="Start" flags="7">0</Evt><Str id="Complex" flags="7"><Part>old</Part></Str><Str id="ComplexBackup" flags="7">old</Str>');
  const preview = api.previewPrinterRestore(backup, live);
  assert.deepEqual(plain(preview.entries.map(entry => entry.issue)), ['readonly', 'readonly', 'readonly']);
});

test('XML restore validates backup values against fresh ranges, increments, string limits and language states', () => {
  const backup = restoreConfig('<Num id="Bound" flags="7" max="999">9</Num><Num id="Step" flags="7" interval="1">17</Num><Str id="Name" flags="7" max="99">long</Str><Sta id="Mode" flags="7" stateType="Old">2</Sta>');
  const live = restoreConfig('<Num id="Bound" flags="7" max="5">0</Num><Num id="Step" flags="7" min="10" interval="5">15</Num><Str id="Name" flags="7" max="3">ok</Str><Sta id="Mode" flags="7" stateType="NoYes">0</Sta>');
  const language = { labels: {}, states: { NoYes: [{ value: '0', label: 'No' }, { value: '1', label: 'Yes' }] } };
  const preview = api.previewPrinterRestore(backup, live, language);
  assert.deepEqual(plain(preview.entries.map(entry => [entry.issue, entry.validationError])), [['invalid', 'maximum'], ['invalid', 'interval'], ['invalid', 'maximum'], ['invalid', 'state']]);
  assert.throws(() => api.stagePrinterRestore(preview, preview.entries.map(entry => entry.key)), /cannot be restored/);
});

test('XML restore rejects ambiguous snapshots, duplicate selections and unknown restore paths before staging', () => {
  const backup = restoreConfig('<Sta id="ShowJobDescriptionOnJobList" flags="7" max="1">1</Sta>');
  const live = restoreConfig('<Sta id="ShowJobDescriptionOnJobList" flags="7" max="1">0</Sta>');
  const preview = api.previewPrinterRestore(backup, live);
  const key = preview.entries[0].key;
  assert.throws(() => api.stagePrinterRestore(preview, [key, key]), /Duplicate restore selection/);
  assert.throws(() => api.stagePrinterRestore(preview, [key, '["unknown"]']), /cannot be restored/);
  assert.throws(() => api.stagePrinterRestore({ ...preview, entries: [...preview.entries, preview.entries[0]] }, [key]), /Duplicate restore preview/);
  for (const [saved, current] of [[{ ...backup, params: [...backup.params, backup.params[0]] }, live], [backup, { ...live, params: [...live.params, live.params[0]] }]]) {
    assert.throws(() => api.previewPrinterRestore(saved, current), /Duplicate configuration path/);
  }
});

test('XML backup without edits preserves its bytes apart from the actual UTF-8 declaration', () => {
  const xml = '<?xml version="1.0" encoding="UTF-16"?><Params vendor="keep"><!--note--><Col id="" flags="7"><Str id="Name" flags="7">  A&amp;B  </Str><Unknown custom="keep"><Nested/></Unknown></Col></Params>';
  const parsed = api.parsePrinterConfiguration(xml);
  assert.equal(api.serializePrinterBackup(parsed, {}), xml.replace('UTF-16', 'UTF-8'));
  assert.equal(parsed.xml, xml);
});

test('edited XML backup preserves raw values, all attributes, comments and unknown nodes', () => {
  const xml = '<Params xmlns:v="urn:vendor" xml:space="preserve"><!--keep--><Col id="Print" flags="519" v:meta="x"><Num id="Speed" flags="7" min="0" max="500" def="125">125</Num><Str id="Name" flags="7" max="100">old</Str><Mystery custom="unknown"><Nested a="b">raw</Nested></Mystery></Col></Params>';
  const parsed = api.parsePrinterConfiguration(xml);
  const changed = api.serializePrinterBackup(parsed, { [parsed.params[0].key]: '001', [parsed.params[1].key]: '  Имя & <text>  ' });
  const reopened = api.parsePrinterConfiguration(changed);
  assert.equal(reopened.params[0].value, '001');
  assert.equal(reopened.params[1].value, '  Имя & <text>  ');
  assert.deepEqual(plain(reopened.params.map(param => param.attributes)), plain(parsed.params.map(param => param.attributes)));
  const document = new DOMParser().parseFromString(changed, 'application/xml');
  assert.equal(document.documentElement.getAttribute('xml:space'), 'preserve');
  assert.equal(document.getElementsByTagName('Col')[0].getAttributeNS('urn:vendor', 'meta'), 'x');
  assert.equal(document.getElementsByTagName('Nested')[0].toString(), '<Nested a="b">raw</Nested>');
  assert.ok(changed.includes('<!--keep-->'));
  assert.equal(parsed.xml, xml);
});

test('XML backup edits reject readonly, events, invalid values and unknown paths without mutating input', () => {
  const parsed = api.parsePrinterConfiguration('<Params><Num id="Writable" flags="7" max="10">1</Num><Num id="Readonly" flags="263">1</Num><Evt id="Start" flags="7"/></Params>');
  const before = JSON.stringify(parsed);
  for (const drafts of [
    { [parsed.params[0].key]: '11' },
    { [parsed.params[1].key]: '2' },
    { [parsed.params[2].key]: '1' },
    { '["missing"]': '1' },
  ]) assert.throws(() => api.serializePrinterBackup(parsed, drafts));
  assert.equal(JSON.stringify(parsed), before);
});
