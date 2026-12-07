import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './WindowTitleBar.css';

const copy = {
  ru: { controls: 'Управление окном', minimize: 'Свернуть', maximize: 'Развернуть', restore: 'Восстановить', close: 'Закрыть' },
  en: { controls: 'Window controls', minimize: 'Minimize', maximize: 'Maximize', restore: 'Restore', close: 'Close' },
};

export function WindowTitleBar() {
  const chrome = window.glyphWindowChrome;
  const [maximized, setMaximized] = useState(false);
  const [language, setLanguage] = useState(() => document.documentElement.lang);
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const floatingControls = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!chrome) return;
    const unsubscribe = chrome.onMaximizedChange(setMaximized);
    const root = document.documentElement;
    const openDialogs = new Set(document.querySelectorAll<HTMLDialogElement>('dialog:modal'));
    let activeDialog = [...openDialogs].at(-1) ?? null;
    setDialog(activeDialog);
    const observer = new MutationObserver(records => {
      let dialogsChanged = activeDialog !== null && !activeDialog.isConnected;
      for (const { target, attributeName } of records) {
        if (target === root && attributeName === 'lang') setLanguage(root.lang);
        if (attributeName !== 'open' || !(target instanceof HTMLDialogElement)) continue;
        openDialogs.delete(target);
        if (target.matches(':modal')) openDialogs.add(target);
        dialogsChanged = true;
      }
      if (!dialogsChanged) return;
      for (const item of openDialogs) if (!item.isConnected || !item.matches(':modal')) openDialogs.delete(item);
      activeDialog = [...openDialogs].at(-1) ?? null;
      setDialog(activeDialog);
    });
    observer.observe(root, { attributeFilter: ['lang', 'open'], childList: true, subtree: true });
    return () => {
      observer.disconnect();
      unsubscribe();
    };
  }, [chrome]);

  useLayoutEffect(() => {
    const panel = floatingControls.current;
    if (!panel?.isConnected || !dialog?.matches(':modal')) return;
    // A modal dialog makes the rest of the document inert. Keep window controls available above it.
    panel.setAttribute('popover', 'manual');
    panel.showPopover();
  }, [dialog]);

  if (!chrome) return null;
  const labels = language === 'ru' ? copy.ru : copy.en;
  const maximizeLabel = maximized ? labels.restore : labels.maximize;
  const controls = <div ref={dialog ? floatingControls : undefined} className={'windowTitleBar__controls' + (dialog ? ' windowTitleBar__controls--modal' : '')} role="group" aria-label={labels.controls}>
    <button id="btnWindowMinimize" className="btn btn--ghost windowTitleBar__button" type="button" aria-label={labels.minimize} data-tooltip={labels.minimize} onClick={() => chrome.minimize()}>
      <img className="btnIcon" src="/resourses/Icons/remove_24dp.svg" alt="" />
    </button>
    <button id="btnWindowMaximize" className="btn btn--ghost windowTitleBar__button" type="button" aria-label={maximizeLabel} data-tooltip={maximizeLabel} onClick={() => chrome.toggleMaximized()}>
      <svg className="btnIcon" viewBox="0 0 24 24" fill="#e3e3e3" fillRule="evenodd" aria-hidden="true" focusable="false">
        <path d={maximized ? 'M9 5h10v10h-2V7H9V5ZM5 9h10v10H5V9Zm2 2v6h6v-6H7Z' : 'M5 5h14v14H5V5Zm2 2v10h10V7H7Z'} />
      </svg>
    </button>
    <button id="btnWindowClose" className="btn btn--ghost windowTitleBar__button" type="button" aria-label={labels.close} data-tooltip={labels.close} onClick={() => chrome.close()}>
      <img className="btnIcon" src="/resourses/Icons/close_24dp.svg" alt="" />
    </button>
  </div>;
  return <header className="windowTitleBar">
    <div className="windowTitleBar__drag">
      <img src="/resourses/Icons/glyph-logo.svg" width="18" height="18" alt="" />
      <span>Glyph Studio</span>
    </div>
    {dialog ? <>
      <div className="windowTitleBar__controls" aria-hidden="true" />
      {createPortal(controls, dialog)}
    </> : controls}
  </header>;
}
