import { useEffect, useState } from 'react';
import { CIFF_EDITOR_MODULE_FLAGS, CIFF_EDITOR_MODULES } from '../domain/ciffEditorModules';
import { loadScriptOnce } from '../utils/loadScript';
import { initializeRustCore } from '../utils/rustCore';
import { presentInitialUi, waitForInitialUiFonts } from '../utils/startupUi';

export type RuntimeStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface RuntimeState {
  readonly status: RuntimeStatus;
  readonly error: Error | null;
}

function logRuntime(
  level: GlyphLogPayload['level'],
  event: string,
  message: string,
  details: unknown = null,
): void {
  window.glyphLogger?.log({
    category: level === 'ERROR' || level === 'FATAL' ? 'errors' : 'application',
    level,
    event,
    message,
    details,
    source: 'react-runtime-loader',
    timestamp: new Date().toISOString(),
  });
}

function ensureGlobalSymbols(moduleKey: string, checks: readonly string[]): void {
  const missing = checks.filter((name) => typeof globalThis[name as keyof typeof globalThis] === 'undefined');
  if (missing.length > 0) {
    throw new Error(`Module "${moduleKey}" loaded without required symbols: ${missing.join(', ')}`);
  }
}

async function bootRuntime(): Promise<void> {
  if (window.__GLYPH_CIFF_RUNTIME_READY__) return;
  performance.mark('glyph:runtime-start');
  logRuntime('INFO', 'RUNTIME_BOOT_STARTED', 'Начата загрузка модулей редактора.', {
    moduleCount: CIFF_EDITOR_MODULES.length,
  });

  window.CIFF_EDITOR_MODULE_FLAGS = { ...CIFF_EDITOR_MODULE_FLAGS };
  window.CIFF_EDITOR_MODULE_LIST = CIFF_EDITOR_MODULES;

  await initializeRustCore();

  const dependency = loadScriptOnce('/libs/konva.min.js').then(() => {
    logRuntime('DEBUG', 'RUNTIME_DEPENDENCY_LOADED', 'Загружена библиотека Konva.', {
      source: '/libs/konva.min.js',
    });
  });

  const modules = CIFF_EDITOR_MODULES.filter(moduleEntry => moduleEntry.key !== 'bootstrap').map((moduleEntry) => {
    if (window.CIFF_EDITOR_MODULE_FLAGS?.[moduleEntry.key] === false) {
      logRuntime('WARN', 'RUNTIME_MODULE_SKIPPED', 'Модуль редактора отключён флагом конфигурации.', {
        key: moduleEntry.key,
        source: moduleEntry.src,
      });
      return Promise.resolve();
    }
    // async=false classic scripts execute in insertion order, while fetching in
    // parallel. Waiting on each network request used to serialize 21 round trips.
    return loadScriptOnce(moduleEntry.src).then(() => {
      ensureGlobalSymbols(moduleEntry.key, moduleEntry.checks);
      logRuntime('DEBUG', 'RUNTIME_MODULE_LOADED', 'Модуль редактора успешно загружен.', {
        key: moduleEntry.key,
        source: moduleEntry.src,
        checkedSymbols: moduleEntry.checks,
      });
    });
  });
  await Promise.all([dependency, ...modules]);
  if (window.glyphRust) {
    await loadScriptOnce('/modules/rust-clst-adapter.js');
    await loadScriptOnce('/modules/rust-dynamic-adapter.js');
    await loadScriptOnce('/modules/rust-ciff-adapter.js');
    await loadScriptOnce('/modules/rust-editor-adapter.js');
    await loadScriptOnce('/modules/rust-geometry-adapter.js');
    await loadScriptOnce('/modules/rust-preview-adapter.js');
    await loadScriptOnce('/modules/rust-actions-adapter.js');
    await loadScriptOnce('/modules/rust-preset-adapter.js');
    await loadScriptOnce('/modules/rust-preset-recipe-adapter.js');
    await loadScriptOnce('/modules/rust-editor-support-adapter.js');
    await loadScriptOnce('/modules/rust-validation-adapter.js');
    await loadScriptOnce('/modules/rust-save-adapter.js');
    await loadScriptOnce('/modules/rust-load-save-adapter.js');
    await loadScriptOnce('/modules/rust-snapshot-adapter.js');
    await loadScriptOnce('/modules/rust-dm-editor-adapter.js');
    await loadScriptOnce('/modules/rust-creation-adapter.js');
    await loadScriptOnce('/modules/rust-wizard-adapter.js');
    await loadScriptOnce('/modules/rust-renderer-adapter.js');
    await loadScriptOnce('/modules/rust-placement-adapter.js');
    await loadScriptOnce('/modules/rust-canvas-adapter.js');
    await loadScriptOnce('/modules/rust-editor-ui-adapter.js');
    await loadScriptOnce('/modules/rust-workflow-adapter.js');
  }
  await loadScriptOnce('/modules/90-bootstrap.js');
  await window.__GLYPH_CIFF_BOOTSTRAP_PROMISE__;
  await waitForInitialUiFonts();

  window.__GLYPH_CIFF_RUNTIME_READY__ = true;
  performance.mark('glyph:runtime-ready');
  logRuntime('INFO', 'RUNTIME_BOOT_COMPLETED', 'Все модули редактора успешно загружены.');
}

export function useCiffEditorRuntime(initialError?: Error): RuntimeState {
  const [state, setState] = useState<RuntimeState>({
    status: initialError ? 'error' : 'loading', error: initialError ?? null,
  });

  useEffect(() => {
    if (initialError) return;
    let cancelled = false;

    const runtimePromise = window.__GLYPH_CIFF_RUNTIME_PROMISE__ ?? bootRuntime();
    window.__GLYPH_CIFF_RUNTIME_PROMISE__ = runtimePromise;

    runtimePromise
      .then(() => {
        if (!cancelled) setState({ status: 'ready', error: null });
      })
      .catch((error: unknown) => {
        const normalizedError = error instanceof Error ? error : new Error(String(error));
        console.error('CIFF editor runtime error:', normalizedError);
        logRuntime('FATAL', 'RUNTIME_BOOT_FAILED', 'Не удалось загрузить или инициализировать редактор.', {
          error: {
            name: normalizedError.name,
            message: normalizedError.message,
            stack: normalizedError.stack,
          },
        });
        if (!cancelled) setState({ status: 'error', error: normalizedError });
      });

    return () => {
      cancelled = true;
    };
  }, [initialError]);

  useEffect(() => {
    if (state.status === 'ready' || state.status === 'error') {
      void presentInitialUi(state.status);
    }
  }, [state.status]);

  return state;
}
