// Produce the Rust application's host boundary without shipping a second engine.
// Original implementations remain available to differential tests and legacy builds.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const slash = value => value.replaceAll('\\', '/');
const parse = (name, source) => ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true,
  name.endsWith('.tsx') ? ts.ScriptKind.TSX : name.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
const lines = source => source.split(/\r?\n/).filter(line => line.trim()).length;
function definitionName(node) {
  if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) return node.name.text;
  if (!ts.isExpressionStatement(node) || !ts.isBinaryExpression(node.expression)) return null;
  const expression = node.expression;
  if (expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken || !ts.isPropertyAccessExpression(expression.left) ||
      !ts.isIdentifier(expression.left.expression) || expression.left.expression.text !== 'globalThis' ||
      !(ts.isFunctionExpression(expression.right) || ts.isArrowFunction(expression.right))) return null;
  return expression.left.name.text;
}
function classicSources(workspace = root) {
  return fs.readdirSync(path.join(workspace, 'public/modules'), { recursive: true }).filter(name => name.endsWith('.js') && !path.basename(name).startsWith('rust-'))
    .map(name => 'public/modules/' + slash(name)).sort();
}
function adapterSources(workspace = root) {
  const loader = fs.readFileSync(path.join(workspace, 'src/hooks/useCiffEditorRuntime.ts'), 'utf8');
  return [...loader.matchAll(/loadScriptOnce\('(\/modules\/rust-[^']+-adapter\.js)'\)/g)].map(match => 'public' + match[1]);
}
function replacements(workspace = root) {
  const definitions = new Map();
  for (const name of classicSources(workspace)) {
    const source = fs.readFileSync(path.join(workspace, name), 'utf8');
    for (const node of parse(name, source).statements) {
      const definition = definitionName(node);
      if (definition) definitions.set(definition, name);
    }
  }
  // Installing these adapters only binds host functions. Domain operations must
  // never run before bootstrap. Capturing the actual installation covers both
  // direct assignments and tables of dynamically named adapters.
  const original = new Map([...definitions.keys()].map(name => [name, function unavailable() { throw new Error('Premature engine call: ' + name); }]));
  const context = vm.createContext({ ...Object.fromEntries(original), glyphRust: { call(method) { throw new Error('Premature Rust call: ' + method); } } });
  for (const name of adapterSources(workspace)) vm.runInContext(fs.readFileSync(path.join(workspace, name), 'utf8'), context, { filename: name, timeout: 5000 });
  const result = new Map();
  for (const [name, previous] of original) if (context[name] !== previous) {
    if (typeof context[name] !== 'function') throw new Error('Invalid Rust replacement: ' + name);
    result.set(name, definitions.get(name));
  }
  return result;
}
function hostClassic(source, filename, replaced) {
  const ast = parse(filename, source), edits = [], removed = [];
  // Two legacy module constants are initialized before the late adapter batch.
  // Give these initializers the Rust entry point directly; never run a legacy
  // recipe just to finish loading its declaration file.
  const early = {
    getPartyCodeComposition: `function getPartyCodeComposition(withBoxCounter = false, gtinFieldName = 'GTIN2', withWeight = false) { return globalThis.glyphRust.call('presetRecipe.partyComposition', { withBoxCounter, gtinFieldName, withWeight }); }`,
    createDefaultTemplatePresetDraft: `function createDefaultTemplatePresetDraft() { return globalThis.glyphRust.call('presetRecipe.default', {}); }`,
  };
  for (const node of ast.statements) {
    const name = definitionName(node);
    if (!name || !replaced.has(name)) continue;
    const stub = early[name] || (ts.isClassDeclaration(node)
      ? `class ${name} { constructor() { throw new Error('Rust adapter is not installed: ${name}'); } }`
      : ts.isExpressionStatement(node)
        ? `globalThis.${name} = function() { throw new Error('Rust adapter is not installed: ${name}'); };`
        : `function ${name}() { throw new Error('Rust adapter is not installed: ${name}'); }`);
    edits.push([node.getStart(ast), node.end, stub]); removed.push(name);
  }
  for (const [start, end, text] of edits.reverse()) source = source.slice(0, start) + text + source.slice(end);
  return { source, removed };
}
function withoutUnusedHelpers(sources, workspace) {
  const definitions = new Map(), roots = [];
  const refs = node => {
    const result = new Set();
    const visit = n => { if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) result.add(n.text); ts.forEachChild(n, visit); };
    visit(node); return result;
  };
  for (const [file, source] of sources) {
    const ast = parse(file, source);
    for (const node of ast.statements) {
      if (ts.isFunctionDeclaration(node) && node.name) definitions.set(node.name.text, { file, ast, node });
      else roots.push(...refs(node));
    }
  }
  // Public TS declarations are included: external consumers keep every declared
  // editor API, even where the current React tree does not invoke it.
  const src = path.join(workspace, 'src');
  for (const file of fs.readdirSync(src, { recursive: true }).filter(file => /\.tsx?$/.test(file))) {
    const source = fs.readFileSync(path.join(src, file), 'utf8'); roots.push(...refs(parse(file, source)));
  }
  for (const name of adapterSources(workspace)) roots.push(...refs(parse(name, fs.readFileSync(path.join(workspace, name), 'utf8'))));
  const live = new Set(), queue = roots;
  while (queue.length) {
    const name = queue.pop(), record = definitions.get(name);
    if (!record || live.has(name)) continue;
    live.add(name); queue.push(...refs(record.node));
  }
  const edits = new Map(), removed = [];
  for (const [name, record] of definitions) if (!live.has(name)) {
    const { file, node, ast } = record;
    if (!edits.has(file)) edits.set(file, []);
    edits.get(file).push([node.getStart(ast), node.end]); removed.push({ file, name });
  }
  for (const [file, changes] of edits) {
    let source = sources.get(file);
    for (const [start, end] of changes.sort((a,b) => b[0]-a[0])) source = source.slice(0,start) + source.slice(end);
    sources.set(file, source);
  }
  return removed;
}
// Restrict specialization to already-migrated functions. Keep host branching
// (desktop/browser APIs, cancellation, errors) intact. Rollup removes helpers
// whose only caller was a removed fallback.
const rustModules = new Set(['printerArchive.ts','printerConfig.ts','printerWorkspace.ts','qrArtwork.ts','templateInspection.ts','templateLibrary.ts','templateVersions.ts','ObjectSets.tsx','PrinterJobsPanel.tsx','workspaceRules.ts','workspacePresentation.ts']);
function hostTypeScript(source, filename) {
  if (!rustModules.has(path.basename(filename))) return source;
  const ast = parse(filename, source);
  const condition = node => {
    const value = node.getText(ast).replace(/\s+/g, '');
    return ['rust()', 'engine', 'core', 'window.glyphRust'].includes(value);
  };
  const factory = ts.factory;
  const transformer = context => {
    const visit = node => {
      if (ts.isIfStatement(node) && condition(node.expression)) return ts.visitNode(node.thenStatement, visit);
      if (ts.isConditionalExpression(node) && condition(node.condition)) return ts.visitNode(node.whenTrue, visit);
      if (ts.isBlock(node)) {
        const statements = [];
        for (const statement of node.statements) {
          const next = ts.visitNode(statement, visit); statements.push(next);
          const exits = n => ts.isReturnStatement(n) || ts.isThrowStatement(n) || ts.isBlock(n) && n.statements.some(exits);
          // Only discard the tail when the original branch explicitly covered
          // the Rust path, not an arbitrary block with a conditional return.
          if (ts.isIfStatement(statement) && condition(statement.expression) && exits(next)) break;
        }
        return factory.updateBlock(node, statements);
      }
      return ts.visitEachChild(node, visit, context);
    };
    return node => ts.visitNode(node, visit);
  };
  const result = ts.transform(ast, [transformer]);
  try { return ts.createPrinter({ newLine: ts.NewLineKind.LineFeed }).printFile(result.transformed[0]); }
  finally { result.dispose(); }
}
function prepareRenderer(workspace, outDir) {
  const replaced = replacements(workspace), files = [], sources = new Map(), originals = new Map();
  for (const name of classicSources(workspace)) {
    const file = path.join(outDir, name.slice('public/'.length));
    const before = fs.readFileSync(file, 'utf8');
    const result = hostClassic(before, name, replaced);
    sources.set(name, result.source); originals.set(name, { before, replaced: result.removed });
  }
  const unusedHelpers = withoutUnusedHelpers(sources, workspace);
  for (const [name, source] of sources) {
    const original = originals.get(name);
    fs.writeFileSync(path.join(outDir, name.slice('public/'.length)), source);
    files.push({ file: name, functions: original.replaced, sourceLinesBefore: lines(original.before), hostLinesAfter: lines(source) });
  }
  const report = { mode: 'rust-only', replacedFunctions: [...replaced.keys()].sort(), unusedHelpers, files,
    removedImplementationLines: files.reduce((sum, file) => sum + file.sourceLinesBefore - file.hostLinesAfter, 0),
    referenceSources: 'Original JavaScript implementations are retained only as differential-test/legacy sources.' };
  fs.mkdirSync(path.join(workspace, '.release-protected'), { recursive: true });
  fs.writeFileSync(path.join(workspace, '.release-protected/rust-production.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}
function createRustProductionPlugin() {
  return { name: 'glyph-rust-host-only', enforce: 'pre',
    transform(source, id) {
      if (process.env.VITE_GLYPH_RUST !== '1' || !/\.(ts|tsx)$/.test(id) || !slash(id).includes('/src/')) return;
      const code = hostTypeScript(source, id); return code === source ? null : { code, map: null };
    },
  };
}
module.exports = { replacements, hostClassic, hostTypeScript, withoutUnusedHelpers, prepareRenderer, classicSources, adapterSources, createRustProductionPlugin };
