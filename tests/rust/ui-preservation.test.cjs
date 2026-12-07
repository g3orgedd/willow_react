const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { projectBeforeImageFeature: projectBeforeImages } = require('./image-ui-contract.cjs');
const { projectBeforeTextBlockFeature } = require('./text-block-ui-contract.cjs');
function projectBeforeBarcodePreviews(name, source) {
  if (name !== 'src/components/TemplateInspection.tsx') return source;
  for (const preview of [
    'if (code128?.parentElement) return <InspectionCode128 field={field} barcode={code128.parentElement} language={language} />;',
    "if (field.type === 'Barcode' && field.source.querySelector('Barcode > QR')) return <InspectionQr field={field} language={language} />;",
  ]) {
    assert.equal(source.split(preview).length, 2, name + ': barcode preview');
    source = source.replace(preview, '');
  }
  return source;
}
function projectBeforeWorkspaceControls(name, source) {
  if (name === 'public/styles.css') {
    assert.equal(source.split('.inspectorSwitch').length - 1, 8, 'Shared inspector switch selectors');
    // The idle file-drop overlay no longer needs a compositor surface.
    const idleFilter = /(\.canvasWrap::before\s*\{[^}]*?\bbackdrop-filter: )none;(\s*-webkit-backdrop-filter: )none;/;
    assert.match(source, idleFilter);
    source = source.replace(idleFilter, '$1blur(0);$2blur(0);');
    return source.replaceAll('.inspectorSwitch', '.code128Feature');
  }
  if (name === 'src/components/RightPanel.tsx') {
    const control = [
      '                    <div className="inspectorSwitchCard">',
      '                      <label className="checkboxField inspectorSwitch" htmlFor="printerDots">',
      '                        <span id="printerDotsLabel" className="checkboxField__label">Printer dots</span>',
      '                        <input id="printerDots" className="checkboxField__native" type="checkbox" role="switch" />',
      '                        <span className="checkboxField__switch" aria-hidden="true">',
      '                          <span className="checkboxField__handle" />',
      '                        </span>',
      '                      </label>',
      '                    </div>', '',
    ].join(source.includes('\r\n') ? '\r\n' : '\n');
    assert.equal(source.split(control).length, 2, 'Printer dot workspace control');
    assert.ok(source.indexOf('id="moveStepSelect"') < source.indexOf(control), 'Printer dots follow Move step');
    return source.replace(control, '');
  }
  if (name !== 'src/components/LeftPanel.tsx') return source;
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  for (const [indent, target] of [[12, 'id'], [10, 'data-add-object-target']]) {
    const space = ' '.repeat(indent);
    for (const [id, icon, label] of [['addCode128', 'barcode', 'Code 128'], ['addQr', 'qr', 'QR code']]) {
      const button = [space + `<button className="btn btn--ghost toolButton" ${target}="${id}" type="button">`,
        space + `  <img className="buttonIcon" src="/resourses/Icons/${icon}_24dp.svg" alt="" aria-hidden="true" />`,
        space + `  <span>${label}</span>`, space + '</button>', '', ''].join(newline);
      assert.equal(source.split(button).length, 2, name + ': ' + label + ' tool');
      source = source.replace(button, '');
    }
  }
  const moved = `
            <button id="btnObjectSets" className="btn btn--ghost toolButton" type="button" aria-label="Object sets" aria-haspopup="dialog" aria-controls="objectSetsPopover" aria-expanded="false" onClick={event => openObjectSets(event.currentTarget)}>
              <img className="buttonIcon" src="/resourses/Icons/toolbox/cards_stack_24dp.svg" alt="" aria-hidden="true" />
              <span>Sets</span>
            </button>
`.replaceAll('\n', newline);
  const original = `              <button id="btnObjectSets" className="btn btn--ghost leftPanelIconButton" type="button" aria-label="Object sets" aria-haspopup="dialog" aria-controls="objectSetsPopover" aria-expanded="false" onClick={event => openObjectSets(event.currentTarget)}>
                <img className="btnIcon" src="/resourses/Icons/printer/description_24dp.svg" alt="" aria-hidden="true" />
              </button>
`.replaceAll('\n', newline);
  assert.equal(source.split(moved).length, 2, `${name}: exact Object sets button move`);
  const collapsedIcon = '<img className="btnIcon" src="/resourses/Icons/toolbox/cards_stack_24dp.svg" alt="" aria-hidden="true" />';
  assert.equal(source.split(collapsedIcon).length, 2, `${name}: exact collapsed Object sets icon`);
  return source.replace(moved, '')
    .replace(collapsedIcon, collapsedIcon.replace('toolbox/cards_stack_24dp.svg', 'printer/description_24dp.svg'))
    .replace(`            <div className="leftPanel__headerActions">${newline}`, `$&${original}`);
}
const projectBeforeImageFeature = (name, source) => projectBeforeImages(name,
  projectBeforeTextBlockFeature(name, projectBeforeWorkspaceControls(name, projectBeforeBarcodePreviews(name, source))));
// Approved interface changes after the migration baseline.
const approvedUi = {
  'src/components/ObjectSets.tsx': 'aa58cba34596f6c05fa5f912fbec7f12d09d81718fb4533f2819a3429c197de4',
  'src/components/ObjectSets.css': '523F4BE77CD6FB9CA67A5CBDE8E6C1B48A86633D4D643AF75AE0B8A446F1CA67',
  'src/components/LeftPanel.tsx': 'ED038EF5E4C5F37C74EB97429B529BCD3DAEE448841ABB71CF46E1FA49B1B0D8',
  'public/styles.css': '9F4CB8BBE506313CDFEFDDE551B160E8C2278672E3C7D894943519DEA75AE349', // Responsive toolbar and approved inspector styles
  'src/components/TopBar.tsx': '7A61F24A6D15BA81E702BF82EE435513261714A0DCD07E8F747D6C69BFFF94A7',
  'src/components/PrinterConfigModal.tsx': '17188a25b23214f4b9b582cb93b312a1e6ede380904aa911525356bc6f9d84c2',
  'src/components/PrinterConfigModal.css': 'DBDE3CE2D7495D9D955A8FF77416E004659CAE21D5A94386BBF90C0111B4B2F9',
  'src/components/PrinterPicker.css': 'A1FC096B298F2A341829175F6E83E234870777C9B56E6BD20CE55F32254E5290',
  'src/components/PrinterWebMonitor.tsx': '9910782FC64A72222B3D3E5A271A517B9FB66BE9FE01763A1188908ECD5C5711',
  'src/components/PrinterWebMonitor.css': '4DAFDF0099000A6AA787B238C1A7A11BEE8C9BF1FDBB5913695695DF23F9A128',
  'src/components/PrinterJobsPanel.tsx': '324094ceabc3315e0306a155a4ef9e36dbb79e2bc98017d7125dfac70de48754',
  'src/components/PrinterJobsPanel.css': 'E6D88BD94DEA037ACE4CBA0A11060555CE2C8FA4F86C7DA4E517DC78F3DE912D',
  'src/components/TemplateLibrary.tsx': '2cca5c031e408a7e291a1b8e4c4ef1f1879a827ccb77d97b40237be6f45c058d',
  'src/components/TemplateLibrary.css': '4D5858FF42F61ACED2DAECE0BB4147B8F6D140FD34AEE543359439A4CF73F39D',
  'src/components/RightPanel.tsx': '3D60367E08FCC158F02525364B9F386814ADF94615D0250FAAB38436CF6FBEC1',
  'src/components/TemplateVersions.tsx': '6412077144c2fa504c6bc8c1501724f2a631cf128adc347716b7d439cdf8d409',
  'src/components/TemplateVersions.css': '30C8A6D70E2F09E135AB26ACADCEDA07048A6F4C0E872F820D72F0F072186564',
};
test('Styles and component markup match the migration baseline and approved UI changes', () => {
  const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, 'ui-baseline.json'), 'utf8').replace(/^\uFEFF/, ''));
  const markup = JSON.parse(fs.readFileSync(path.join(__dirname, 'ui-markup-baseline.json'), 'utf8'));
  assert.ok(Object.keys(baseline).length > 40);
  for (const [name, hash] of Object.entries(baseline)) {
    if (require('./workspace-component-contract.cjs').verifyHandlerOnlyChanges(name, hash)) continue;
    if (Object.hasOwn(markup, name)) {
      const ts = require('typescript'), source = projectBeforeImageFeature(name, fs.readFileSync(path.join(root, name), 'utf8'));
      const ast = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), parts = [];
      function walk(node) {
        if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) { parts.push(source.slice(node.getStart(ast), node.end)); return; }
        ts.forEachChild(node, walk);
      }
      walk(ast);
      assert.equal(crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex'), approvedUi[name] ?? markup[name], name + ' markup');
      continue;
    }
    const actual = crypto.createHash('sha256').update(projectBeforeImageFeature(name, fs.readFileSync(path.join(root, name), 'utf8'))).digest('hex').toUpperCase();
    assert.equal(actual, approvedUi[name] ?? hash, name);
  }
});
