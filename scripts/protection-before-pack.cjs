const { verifyRenderer, stageElectron } = require('./source-protection.cjs');
const staged = new Map();

module.exports = async function beforePack(context) {
  const workspace = context.packager.projectDir;
  verifyRenderer(workspace);
  if (require('node:fs').existsSync(require('node:path').join(workspace, 'dist/native/rust-mode.json'))) {
    require('./rust-build-integrity.cjs').verifyRenderer(workspace);
  }
  // A multi-architecture builder run can invoke this hook concurrently. Stage
  // once per process, so one architecture never deletes files another copies.
  if (!staged.has(workspace)) staged.set(workspace, Promise.resolve().then(() => stageElectron(workspace)));
  await staged.get(workspace);
};
