const test = require('node:test');
const assert = require('node:assert/strict');
const { parseParameters, validateChanges, buildUpdateXml } = require('../electron/printer-xml.cjs');

const source = '<?xml version="1.0"?><Params><Col id="" flags="7"><Col id="Print" flags="7"><Num id="Speed" flags="7" min="10" max="100">50</Num><Str id="Name" flags="7" max="30">A&amp;B</Str><Sta id="Mode" flags="7" min="0" max="1">0</Sta><Evt id="Reset"/><Num id="ReadOnly" flags="263">10</Num><Num id="Deleted" flags="39">10</Num></Col></Col></Params>';
const change = (name, type, value, previousValue) => ({ path: ['Print', name], type, value, previousValue });

test('parameter reader preserves exact decoded values and unambiguous paths', () => {
  const { parameters } = parseParameters(source);
  assert.equal(parameters.get('["Print","Name"]').text, 'A&B');
  assert.deepEqual(parameters.get('["Print","Speed"]').path, ['Print', 'Speed']);
  assert.equal(parameters.get('["Print","Speed"]').attrs.max, '100');
  assert.equal(parseParameters('<Params><Col id=""><Str id="Multiline">A&#13;&#10;B<![CDATA[<c>]]></Str></Col></Params>').parameters.get('["Multiline"]').text, 'A\r\nB<c>');
});

test('configuration reader rejects DTDs, malformed XML, duplicate paths and entities', () => {
  for (const xml of [
    '<!DOCTYPE Params [<!ENTITY p SYSTEM "file:///private">]><Params/>',
    '<Params><Col></Params>', '<Params/><Params/>', '<Params><Str id="x">&unknown;</Str></Params>',
    '<Params><Str id="x">&</Str></Params>', '<Params><Str id="x" id="y"/></Params>',
    '<Params><Col id=""><Str id="x"/><Str id="x"/></Col></Params>',
  ]) assert.throws(() => parseParameters(xml));
});

test('write preflight checks existing values, types, numeric ranges and string limits', () => {
  const config = parseParameters(source);
  assert.equal(validateChanges([change('Speed', 'Num', '60', '50')], config).length, 1);
  for (const changes of [
    [change('Speed', 'Num', '60', '40')], [change('Speed', 'Num', '101', '50')],
    [change('Speed', 'Str', '60', '50')], [change('Speed', 'Num', 'NaN', '50')],
    [change('Mode', 'Sta', '0.5', '0')], [change('Name', 'Str', 'x'.repeat(31), 'A&B')],
    [change('Reset', 'Evt', '1', '')], [change('New', 'Str', 'x', '')],
    [change('Name', 'Str', 'x\0', 'A&B')],
    [change('ReadOnly', 'Num', '20', '10')], [change('Deleted', 'Num', '20', '10')],
    [change('Speed', 'Num', '60', '50'), change('Speed', 'Num', '70', '50')],
  ]) assert.throws(() => validateChanges(changes, config));
});

test('update XML contains only chosen leaves, escapes content and preserves whitespace', () => {
  const changes = [change('Speed', 'Num', '60', '50'), change('Name', 'Str', '<Q>"\r\n&', 'A&B')];
  const xml = buildUpdateXml(changes, parseParameters(source));
  assert.doesNotMatch(xml, /Mode|Reset/);
  assert.match(xml, /flags="7" min="10" max="100"/);
  const { parameters } = parseParameters(xml);
  assert.equal(parameters.size, 2);
  assert.equal(parameters.get('["Print","Name"]').text, '<Q>"\r\n&');
});
