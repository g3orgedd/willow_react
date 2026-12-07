// These four event handlers moved to Rust. Preserve the original UI baseline;
// compare every other JSX byte and separately execute both versions' handlers.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict'), ts = require('typescript');
const root = path.resolve(__dirname, '../..');
const contracts = {
  'src/components/PrinterWorkspaceTools.tsx': { fixture: 'PrinterWorkspaceTools-2.4.14.tsx', count: 2 },
  'src/components/TemplateTestData.tsx': { fixture: 'TemplateTestData-2.4.14.tsx', count: 1 },
  'src/components/PrinterAddressPopover.tsx': { fixture: 'PrinterAddressPopover-2.4.14.tsx', count: 1 },
};
function markup(source, name, expectedCount) {
  let ast = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const edits = [];
  function handlers(node) {
    if (ts.isJsxAttribute(node) && node.initializer) {
      const text = node.initializer.getText(ast), attr = node.name.getText(ast);
      const selected = name.endsWith('PrinterWorkspaceTools.tsx')
        ? attr === 'onSubmit' || attr === 'onClick' && text.includes('editing === profile.id) reset();')
        : name.endsWith('PrinterAddressPopover.tsx') ? attr === 'onSubmit'
        : attr === 'onChange' && text.includes('const value = event.target.value;');
      if (selected) edits.push([node.initializer.getStart(ast), node.initializer.end]);
    }
    ts.forEachChild(node, handlers);
  }
  handlers(ast); assert.equal(edits.length, expectedCount, name + ' audited handler count');
  for (const [start, end] of edits.reverse()) source = source.slice(0, start) + '{__VALIDATED_RUST_HANDLER__}' + source.slice(end);
  ast = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const parts = [];
  function visit(node) {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) { parts.push(source.slice(node.getStart(ast), node.end)); return; }
    ts.forEachChild(node, visit);
  }
  visit(ast); return parts;
}
function verifyHandlerOnlyChanges(name, expectedSourceHash) {
  const contract = contracts[name]; if (!contract) return false;
  const before = fs.readFileSync(path.join(__dirname, 'fixtures', contract.fixture), 'utf8');
  assert.equal(crypto.createHash('sha256').update(before).digest('hex').toUpperCase(), expectedSourceHash, name + ' original baseline');
  const current = fs.readFileSync(path.join(root, name), 'utf8');
  assert.deepEqual(markup(current, name, contract.count), markup(before, name, contract.count), name + ' exact markup excluding tested handlers');
  return true;
}
module.exports = { contracts, verifyHandlerOnlyChanges };
