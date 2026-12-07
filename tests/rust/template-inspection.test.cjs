const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
test('actual WASM template inspection and semantic comparison match the browser legacy domain', {timeout:180000}, () => {
  const env = {...process.env}; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [path.join(__dirname,'template-inspection-browser.cjs')],
    {cwd:path.resolve(__dirname,'../..'),env,windowsHide:true,encoding:'utf8',timeout:170000,maxBuffer:8*1024*1024});
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert.match(result.stdout,/PASS \d+ Rust inspection checks/);
});
