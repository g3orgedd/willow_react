import { memo, useLayoutEffect, useState } from 'react';
import { AppLayout } from './components/AppLayout';
import { ModalCloseButton } from './components/ModalCloseButton';
import { WindowTitleBar } from './components/WindowTitleBar';
import { useCiffEditorRuntime } from './hooks/useCiffEditorRuntime';
import { applyInitialUi } from './utils/startupUi';
import { initFocusVisibility } from './utils/focusVisibility';
import { initAppTooltips } from './utils/appTooltips';

const EditorLayout = memo(AppLayout);

export function App({ initialError }: { initialError?: Error }) {
  const runtime = useCiffEditorRuntime(initialError);
  const [dismissedError, setDismissedError] = useState<Error | null>();
  const russian = document.documentElement.lang === 'ru';
  useLayoutEffect(() => {
    applyInitialUi();
    performance.mark('glyph:shell-localized');
    const cleanupFocus = initFocusVisibility();
    const cleanupTooltips = initAppTooltips();
    return () => { cleanupTooltips(); cleanupFocus(); };
  }, []);

  return (
    <>
      <WindowTitleBar />
      {!initialError ? <EditorLayout /> : null}
      {runtime.status === 'error' && dismissedError !== runtime.error ? (
        <div className="modal" aria-live="assertive">
          <div className="modal__backdrop" />
          <div className="modal__card surface-card" role="alert">
            <div className="modal__header">
              <div className="modal__topline">
                <div className="modal__title">{russian ? 'Не удалось запустить редактор' : 'Could not start the editor'}</div>
                <ModalCloseButton label={russian ? 'Закрыть' : 'Close'} onClick={() => setDismissedError(runtime.error)} />
              </div>
              <div className="modal__subtitle">{runtime.error?.message ?? (russian ? 'Неизвестная ошибка' : 'Unknown error')}</div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
