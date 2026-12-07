const scriptLoads = new Map<string, Promise<void>>();

export function loadScriptOnce(src: string): Promise<void> {
  const pending = scriptLoads.get(src);
  if (pending) return pending;
  const existing = document.querySelector<HTMLScriptElement>(`script[data-glyph-src="${src}"]`);
  if (existing?.dataset.loaded === 'true') return Promise.resolve();

  const loading = new Promise<void>((resolve, reject) => {
    const script = existing ?? document.createElement('script');
    script.src = src;
    script.async = false;
    script.dataset.glyphSrc = src;
    script.addEventListener('load', () => {
      script.dataset.loaded = 'true';
      resolve();
    }, { once: true });
    script.addEventListener('error', () => {
      script.remove();
      scriptLoads.delete(src);
      reject(new Error(`Failed to load CIFF runtime script: ${src}`));
    }, { once: true });

    if (!existing) document.head.appendChild(script);
  });
  scriptLoads.set(src, loading);
  return loading;
}

export function preloadScripts(sources: readonly string[]): void {
  for (const src of sources) {
    if (document.querySelector(`link[data-glyph-preload="${src}"]`)) continue;
    const preload = document.createElement('link');
    preload.rel = 'preload';
    preload.as = 'script';
    preload.href = src;
    preload.dataset.glyphPreload = src;
    document.head.appendChild(preload);
  }
}
