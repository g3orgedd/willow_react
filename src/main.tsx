import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CIFF_EDITOR_MODULES } from './domain/ciffEditorModules';
import { loadScriptOnce, preloadScripts } from './utils/loadScript';
import { initializeRustCore } from './utils/rustCore';
import { buildQrArtwork } from './domain/qrArtwork';

Object.assign(globalThis, { buildQrArtwork });

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element #root was not found.');
}

async function mountApplication(): Promise<void> {
  performance.mark('glyph:mount-start');
  // Fetch all classic dependencies together, while retaining their execution
  // order when the runtime loader inserts them after React has mounted the DOM.
  preloadScripts(['/libs/konva.min.js', ...CIFF_EDITOR_MODULES.map((entry) => entry.src)]);
  let initialError: Error | undefined;
  try {
    // Translation must be available for the first React layout effect, before
    // any frame of the hard-coded shell labels can become visible.
    await loadScriptOnce('/modules/05-i18n.js');
    await initializeRustCore();
  } catch (error) {
    initialError = error instanceof Error ? error : new Error(String(error));
  }
  createRoot(rootElement!).render(<App initialError={initialError} />);
}

void mountApplication();
