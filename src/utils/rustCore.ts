import { loadScriptOnce } from './loadScript';

let pending: Promise<void> | undefined;

// Initialize before React reads persisted profiles/catalogs. Rust mode must not
// temporarily execute legacy domain rules while the WASM request is in flight.
export function initializeRustCore(): Promise<void> {
  if (import.meta.env.VITE_GLYPH_RUST !== '1' || window.glyphRust) return Promise.resolve();
  return pending ??= (async () => {
    await loadScriptOnce('/modules/rust-core.js');
    const response = await fetch('/native/glyph_core.wasm');
    if (!response.ok || !window.createGlyphRust) throw new Error('Glyph Rust engine could not be loaded.');
    window.glyphRust = await window.createGlyphRust(response);
  })();
}
