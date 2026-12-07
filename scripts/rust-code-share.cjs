// Keep the same scope/line definition used for the 2.4.12 and 2.4.13 estimates.
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const language = { '.rs': 'Rust', '.js': 'JavaScript', '.cjs': 'JavaScript', '.ts': 'TypeScript', '.tsx': 'TypeScript', '.ps1': 'PowerShell', '.css': 'CSS', '.html': 'HTML' };
const directories = ['native/glyph-core/src', 'native/glyph-runtime/src', 'src', 'public/modules', 'electron'];
const count = source => source.split(/\r?\n/).filter(line => line.trim()).length;
function measure(workspace = root) {
  const files = directories.flatMap(directory => fs.readdirSync(path.join(workspace, directory), { recursive: true })
    .map(file => path.join(directory, file)).filter(file => fs.statSync(path.join(workspace, file)).isFile()));
  files.push('index.html', 'public/styles.css');
  const languages = {};
  for (const file of files) {
    const name = language[path.extname(file)]; if (!name) continue;
    const item = languages[name] ||= { files: 0, lines: 0 };
    item.files++; item.lines += count(fs.readFileSync(path.join(workspace, file), 'utf8'));
  }
  const total = Object.values(languages).reduce((sum, item) => sum + item.lines, 0);
  const programLines = total - languages.CSS.lines - languages.HTML.lines;
  const productionFile = path.join(workspace, '.release-protected/rust-production.json');
  let releaseScopeEstimate = null;
  let verifiedProduction = false;
  if (fs.existsSync(productionFile)) {
    try { require('./source-protection.cjs').verifyRenderer(workspace); verifiedProduction = true; } catch { /* A stale build must not describe the new sources. */ }
  }
  if (verifiedProduction) {
    const production = JSON.parse(fs.readFileSync(productionFile, 'utf8'));
    // These reference hosts are explicitly absent from the Rust Electron stage.
    const omittedHosts = ['fonts.cjs', 'font-renderer.ps1', 'printer.cjs', 'printer-protocol.cjs', 'printer-xml.cjs', 'printer-files.cjs', 'template-library.cjs', 'template-versions.cjs'];
    const omittedHostLines = omittedHosts.reduce((sum, file) => sum + count(fs.readFileSync(path.join(workspace, 'electron', file), 'utf8')), 0);
    const removed = production.removedImplementationLines + omittedHostLines;
    releaseScopeEstimate = { removedClassicLines: production.removedImplementationLines, omittedHostLines,
      rustPercentIncludingStyles: languages.Rust.lines / (total - removed) * 100,
      rustPercentProgramLines: languages.Rust.lines / (programLines - removed) * 100,
      note: 'Source-scope estimate only. TypeScript specialization/tree shaking is not subtracted; this is not executable size or functional coverage.' };
  }
  return { metric: 'Nonblank physical source lines, including comments and inline Rust tests; excludes standalone tests, scripts, dependencies, vendor libraries and build outputs.',
    directories, extraFiles: ['index.html', 'public/styles.css'], languages, total, programLines,
    rustPercentIncludingStyles: languages.Rust.lines / total * 100,
    rustPercentProgramLines: languages.Rust.lines / programLines * 100, releaseScopeEstimate };
}
module.exports = { measure };
if (require.main === module) console.log(JSON.stringify(measure(), null, 2));
