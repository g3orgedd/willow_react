export function applyInitialUi(): void {
  window.applyUiTranslations?.(document);
  // These labels become document/selection-dependent after initialization, so
  // they deliberately do not belong to the ordinary language-change targets.
  for (const [id, key] of [['topbarDocumentTitle', 'tabs.untitled'], ['statusSummary', 'status.openFile']]) {
    const element = document.getElementById(id);
    if (element && window.translateUi) element.textContent = window.translateUi(key);
  }
  const app = document.querySelector('.app');
  const desktop = !window.matchMedia || window.matchMedia('(min-width: 1121px)').matches;
  const preferences = window.__GLYPH_UI_BOOT__;
  const leftCollapsed = desktop && preferences?.leftPanelCollapsed === true;
  const inspectorCollapsed = desktop && preferences?.inspectorCollapsed === true;
  app?.classList.add('app--initialPanelLayout');
  app?.classList.toggle('app--leftPanelCollapsed', leftCollapsed);
  app?.classList.toggle('app--inspectorCollapsed', inspectorCollapsed);
  document.getElementById('leftPanel')?.classList.toggle('leftPanel--collapsed', leftCollapsed);
  document.getElementById('leftPanel')?.classList.toggle('leftPanel--compactList', leftCollapsed);
  document.getElementById('inspectorPanel')?.classList.toggle('inspector--collapsed', inspectorCollapsed);
  document.getElementById('leftPanel')?.setAttribute('data-collapsed', String(leftCollapsed));
  document.getElementById('inspectorPanel')?.setAttribute('data-collapsed', String(inspectorCollapsed));
}

export async function waitForInitialUiFonts(): Promise<void> {
  if (!document.fonts?.load) return;
  await Promise.allSettled([
    document.fonts.load('14px "Geist"'),
    document.fonts.load('20px "NType"'),
  ]);
}

export async function presentInitialUi(status: 'ready' | 'error'): Promise<void> {
  // The window already has its final size; paint once with restored preferences
  // and once after removing the startup-only transition suppression.
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  document.documentElement.dataset.startup = status;
  document.querySelector('.app')?.classList.remove('app--initialPanelLayout');
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  window.glyphStartup?.ready({
    status,
    language: document.documentElement.lang,
    theme: document.documentElement.dataset.theme,
  });
  performance.mark('glyph:presentable');
  window.dispatchEvent(new CustomEvent('glyph:startup-presentable', { detail: { status } }));
}
