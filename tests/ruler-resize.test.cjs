const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('ruler backing and display scales stay aligned while its grid track animates', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/modules/30-rendering.js'), 'utf8');
  for (const ratio of [1, 1.25, 1.5, 2]) {
    const transforms = [];
    const context = vm.createContext({ window: { devicePixelRatio: ratio } });
    vm.runInContext(source, context);
    const canvas = {
      width: 0, height: 0, clientWidth: 900, clientHeight: 32, style: {},
      getContext: () => ({ setTransform: (...args) => transforms.push(args) }),
    };
    for (const width of [900, 912.375, 948.8125, 1136, 1052.625, 900, 1160.125]) {
      const fitted = context.fitHiDPICanvas(canvas, { width, height: 32 });
      const displayed = parseFloat(canvas.style.width);
      assert.equal(displayed, canvas.width / ratio, 'display every backing pixel at its original scale');
      assert.ok(displayed >= width && displayed - width < 1 / ratio);
      assert.equal(fitted.width, displayed);
      assert.equal(parseFloat(canvas.style.height), canvas.height / ratio);
      assert.deepEqual(transforms.at(-1), [ratio, 0, 0, ratio, 0, 0]);
      // The canvas keeps its previous inline size until the next host resize.
      canvas.clientWidth = Math.round(displayed);
    }
  }
});
