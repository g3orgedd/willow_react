import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const require = createRequire(import.meta.url);
// Vite reloads this config in the same process. Its native helpers use CJS,
// whose separate Node cache must also be refreshed after a watched update.
for (const helper of ['./scripts/vite-fonts.cjs', './electron/fonts.cjs', './scripts/source-protection.cjs']) {
  delete require.cache[require.resolve(helper)];
}
const { createViteFontPlugin } = require('./scripts/vite-fonts.cjs') as {
  createViteFontPlugin: () => Plugin;
};
const { createSourceProtectionPlugin } = require('./scripts/source-protection.cjs') as {
  createSourceProtectionPlugin: () => Plugin;
};
const { createRustProductionPlugin } = require('./scripts/rust-production.cjs') as { createRustProductionPlugin: () => Plugin };
const { createViteGraphicsPlugin } = require('./scripts/vite-graphics.cjs') as { createViteGraphicsPlugin: () => Plugin };

export default defineConfig({
  plugins: [createRustProductionPlugin(), react(), createViteFontPlugin(), createViteGraphicsPlugin(), {
    name: 'glyph-rust-mode',
    generateBundle() {
      if (process.env.VITE_GLYPH_RUST === '1') this.emitFile({
        type: 'asset', fileName: 'native/rust-mode.json',
        source: JSON.stringify({ enabled: true, protocol: 1 }),
      });
    },
  }, createSourceProtectionPlugin()],
  build: {
    sourcemap: false,
    minify: 'esbuild',
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
});
