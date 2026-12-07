import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import './PrinterWebMonitor.css';
import { PrinterIcon } from './PrinterIcon';
import { PrinterButton } from './PrinterButton';

const words = {
  ru: { title: 'Веб-монитор', loading: 'Загрузка веб-интерфейса…', invalid: 'Укажите корректный IP-адрес принтера.',
    failed: 'Не удалось загрузить веб-интерфейс принтера.\nПроверьте адрес и подключение, затем нажмите «Обновить».',
    browser: 'Открыть отдельно', desktop: 'Веб-монитор доступен в desktop-версии Glyph.',
    fullscreen: 'Открыть на весь экран', exitFullscreen: 'Выйти из полноэкранного режима', fullscreenError: 'Не удалось изменить полноэкранный режим. Попробуйте ещё раз.' },
  en: { title: 'Web monitor', loading: 'Loading the web interface…', invalid: 'Enter a valid printer IP address.',
    failed: 'Could not load the printer web interface.\nCheck the address and connection, then click Reload.',
    browser: 'Open separately', desktop: 'The web monitor is available in Glyph for desktop.',
    fullscreen: 'Open fullscreen', exitFullscreen: 'Exit fullscreen', fullscreenError: 'Could not change fullscreen mode. Please try again.' },
};

function webMonitorUrl(host: string, valid: boolean) {
  return valid ? `http://${host.includes(':') ? '[' + host + ']' : host}/` : '';
}

function PrinterWebMonitorLink({ host, valid, russian }: { host: string; valid: boolean; russian: boolean }) {
  const url = webMonitorUrl(host, valid);
  const t = russian ? words.ru : words.en;
  return url ? <a className="btn btn--text printerConfig__webExternal" href={url} target="_blank" rel="noopener noreferrer"><PrinterIcon name="openInNew" />{t.browser}</a> : null;
}

function PrinterMonitorFrame({ url, title, onLoaded, onFailed }: { url: string; title: string; onLoaded: () => void; onFailed: () => void }) {
  const element = useRef<HTMLIFrameElement>(null);
  const [source, setSource] = useState<string>();
  useLayoutEffect(() => {
    let first = 0, second = 0;
    // Allocate the native viewport before navigating the one-time firmware
    // layout. In particular, never let its load handler observe a 0×0 widget.
    const prepare = () => {
      if (!element.current?.isConnected) return;
      if (element.current.clientWidth !== 800 || element.current.clientHeight !== 480) { first = requestAnimationFrame(prepare); return; }
      second = requestAnimationFrame(() => setSource(url));
    };
    first = requestAnimationFrame(prepare);
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [url]);
  return <iframe ref={element} src={source ?? 'about:blank'} width={800} height={480} title={title} className="printerWebMonitor__frame"
    sandbox="allow-scripts allow-forms allow-same-origin allow-modals" referrerPolicy="no-referrer"
    allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
    onLoad={event => {
      if (!source || event.currentTarget.contentDocument?.URL === 'about:blank') return;
      onLoaded();
    }} onError={() => { if (source) onFailed(); }} />;
}

export function PrinterWebMonitor({ host, valid, active, refreshKey, russian, onLoadingChange }: {
  host: string; valid: boolean; active: boolean; refreshKey: number; russian: boolean;
  onLoadingChange?: (loading: boolean) => void;
}) {
  const t = russian ? words.ru : words.en;
  const [frame, setFrame] = useState<{ url: string; key: number }>();
  const [status, setStatus] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const viewer = useRef<HTMLDivElement>(null);
  const prepareFullscreenMotion = useRef<() => void>();
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenPending, setFullscreenPending] = useState(false);
  const [fullscreenError, setFullscreenError] = useState(false);
  const available = Boolean(window.glyphPrinter?.checkWebMonitor);
  useEffect(() => { onLoadingChange?.(active && valid && available && status === 'loading'); }, [active, valid, available, status, onLoadingChange]);
  useEffect(() => () => onLoadingChange?.(false), [onLoadingChange]);
  useLayoutEffect(() => {
    const element = viewer.current;
    const screen = element?.querySelector<HTMLElement>('.printerWebMonitor__screen');
    const actions = element?.querySelector<HTMLElement>('.printerWebMonitor__actions');
    if (!active || !element || !screen || !actions) return;
    // Keep CLARiTY's own viewport at its native size. Some firmware only
    // recalculates its layout on load or after a delayed resize handler.
    // Scaling the existing frame also keeps its controls and live state intact.
    let resizeFrame = 0, trackingFrame = 0;
    let screenAnimation: Animation | undefined, actionsAnimation: Animation | undefined;
    let lastScreen = screen.getBoundingClientRect(), lastActions = actions.getBoundingClientRect();
    let wasFullscreen = document.fullscreenElement === element;
    let motionUntil = 0;
    let requestedStart: { screen: DOMRect; actions: DOMRect } | undefined;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const clearMotion = () => {
      screenAnimation?.cancel(); actionsAnimation?.cancel();
      screenAnimation = actionsAnimation = undefined;
      cancelAnimationFrame(trackingFrame); trackingFrame = 0;
      delete element.dataset.transitioning;
    };
    const track = () => {
      lastScreen = screen.getBoundingClientRect(); lastActions = actions.getBoundingClientRect();
      if (screenAnimation?.playState === 'running' || actionsAnimation?.playState === 'running') trackingFrame = requestAnimationFrame(track);
      else { trackingFrame = 0; delete element.dataset.transitioning; }
    };
    const fit = () => {
      resizeFrame = 0;
      const nextFullscreen = document.fullscreenElement === element;
      const modeChanged = nextFullscreen !== wasFullscreen;
      const beforeScreen = requestedStart?.screen ?? (modeChanged ? lastScreen : screen.getBoundingClientRect());
      const beforeActions = requestedStart?.actions ?? (modeChanged ? lastActions : actions.getBoundingClientRect());
      requestedStart = undefined;
      if (modeChanged) motionUntil = performance.now() + 500;
      wasFullscreen = nextFullscreen;
      clearMotion();
      const style = getComputedStyle(element), border = getComputedStyle(screen);
      const px = (value: string) => parseFloat(value) || 0;
      const error = element.querySelector<HTMLElement>('.printerWebMonitor__fullscreenError');
      const borderX = px(border.borderLeftWidth) + px(border.borderRightWidth);
      const borderY = px(border.borderTopWidth) + px(border.borderBottomWidth);
      const width = element.clientWidth - px(style.paddingLeft) - px(style.paddingRight) - borderX;
      const height = element.clientHeight - px(style.paddingTop) - px(style.paddingBottom) - actions.getBoundingClientRect().height
        - px(style.rowGap) * (error ? 2 : 1) - (error?.getBoundingClientRect().height ?? 0) - borderY;
      const contentWidth = Math.max(0, Math.min(width, height * 800 / 480));
      screen.style.width = `${contentWidth + borderX}px`;
      screen.style.height = `${contentWidth * 480 / 800 + borderY}px`;
      screen.style.setProperty('--printer-monitor-scale', String(contentWidth / 800));
      const afterScreen = screen.getBoundingClientRect(), afterActions = actions.getBoundingClientRect();
      const moved = (a: DOMRect, b: DOMRect) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.width - b.width) + Math.abs(a.height - b.height) > .5;
      if (!reducedMotion.matches && performance.now() < motionUntil && beforeScreen.width > 0 && afterScreen.width > 0 && moved(beforeScreen, afterScreen)) {
        element.dataset.transitioning = 'true';
        screenAnimation = screen.animate([
          { transform: `translate(${beforeScreen.left - afterScreen.left}px, ${beforeScreen.top - afterScreen.top}px) scale(${beforeScreen.width / afterScreen.width}, ${beforeScreen.height / afterScreen.height})` },
          { transform: 'none' },
        ], { duration: 280, easing: 'cubic-bezier(.2, 0, 0, 1)' });
        actionsAnimation = actions.animate([
          { transform: `translate(${beforeActions.right - afterActions.right}px, ${beforeActions.top - afterActions.top}px)` },
          { transform: 'none' },
        ], { duration: 280, easing: 'cubic-bezier(.2, 0, 0, 1)' });
        trackingFrame = requestAnimationFrame(track);
      } else { lastScreen = afterScreen; lastActions = afterActions; }
    };
    const schedule = () => { if (!resizeFrame) resizeFrame = requestAnimationFrame(fit); };
    prepareFullscreenMotion.current = () => {
      requestedStart = { screen: screen.getBoundingClientRect(), actions: actions.getBoundingClientRect() };
    };
    fit();
    const observer = new ResizeObserver(schedule);
    observer.observe(element); observer.observe(actions);
    window.addEventListener('resize', schedule);
    document.addEventListener('fullscreenchange', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    reducedMotion.addEventListener('change', schedule);
    return () => {
      observer.disconnect(); cancelAnimationFrame(resizeFrame); clearMotion();
      window.removeEventListener('resize', schedule);
      document.removeEventListener('fullscreenchange', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
      reducedMotion.removeEventListener('change', schedule);
      prepareFullscreenMotion.current = undefined;
    };
  }, [active, fullscreenError]);
  useEffect(() => {
    setFrame(undefined); setStatus('loading');
    if (!active || !valid || !available) return;
    let cancelled = false;
    // Debounce IP editing; changing a digit must not open multiple devices.
    const timer = window.setTimeout(() => {
      void window.glyphPrinter!.checkWebMonitor({ host }).then(result => {
        if (!cancelled) setFrame({ url: result.url, key: refreshKey });
      }).catch(() => { if (!cancelled) setStatus('failed'); });
    }, 400);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [active, host, valid, refreshKey, available]);
  useEffect(() => {
    if (!frame || status !== 'loading') return;
    const timer = window.setTimeout(() => { setFrame(undefined); setStatus('failed'); }, 15000);
    return () => window.clearTimeout(timer);
  }, [frame, status]);
  useEffect(() => {
    setFullscreen(false); setFullscreenError(false);
    const element = viewer.current;
    if (!active || !element) return;
    let wasFullscreen = false;
    const changed = () => {
      const next = document.fullscreenElement === element;
      setFullscreen(next);
      if (wasFullscreen && !next && element.isConnected) element.querySelector<HTMLButtonElement>('.printerWebMonitor__fullscreenButton')?.focus({ preventScroll: true });
      wasFullscreen = next;
    };
    document.addEventListener('fullscreenchange', changed);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      if (document.fullscreenElement === element) void document.exitFullscreen().catch(() => {});
    };
  }, [active]);
  async function toggleFullscreen() {
    if (!viewer.current || fullscreenPending) return;
    setFullscreenPending(true); setFullscreenError(false);
    try {
      prepareFullscreenMotion.current?.();
      if (document.fullscreenElement === viewer.current) await document.exitFullscreen();
      else await viewer.current.requestFullscreen();
    } catch { setFullscreenError(true); }
    finally { setFullscreenPending(false); }
  }
  if (!active) return null;
  return <section className="printerWebMonitor" aria-label={t.title}>
    <div ref={viewer} className="printerWebMonitor__viewer" onKeyDownCapture={event => {
      if (event.key === 'Escape' && document.fullscreenElement === viewer.current) {
        event.preventDefault(); event.stopPropagation(); prepareFullscreenMotion.current?.(); void document.exitFullscreen().catch(() => setFullscreenError(true));
      }
    }}>
    <div className="printerWebMonitor__screen" aria-busy={valid && available && status === 'loading'}>
      {(!valid || !available || status !== 'loaded') && <p className={'printerWebMonitor__message' + (status === 'failed' ? ' printerConfig__fieldError' : '')} role="status">
        {!valid ? t.invalid : !available ? t.desktop : status === 'failed' ? t.failed : t.loading}
      </p>}
      {frame && <PrinterMonitorFrame key={frame.key + frame.url} url={frame.url} title={t.title}
        onLoaded={() => setStatus('loaded')} onFailed={() => { setFrame(undefined); setStatus('failed'); }} />}
    </div>
    <div className="printerWebMonitor__actions">
      <PrinterWebMonitorLink host={host} valid={valid} russian={russian} />
      <PrinterButton className="btn btn--text printerWebMonitor__fullscreenButton" type="button" aria-pressed={fullscreen} disabled={!valid || !available || fullscreenPending || !document.fullscreenEnabled} onClick={() => void toggleFullscreen()}><PrinterIcon name={fullscreen ? 'fullscreenExit' : 'fullscreen'} />{fullscreen ? t.exitFullscreen : t.fullscreen}</PrinterButton>
    </div>
    {fullscreenError && <p className="printerConfig__fieldError printerWebMonitor__fullscreenError" role="alert">{t.fullscreenError}</p>}
    </div>
  </section>;
}
