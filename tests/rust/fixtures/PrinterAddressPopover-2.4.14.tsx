import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import './PrinterAddressPopover.css';

type Endpoint = { host: string; port: string };
const words = {
  ru: { title: 'Подключение принтера', host: 'IP-адрес', port: 'Порт', cancel: 'Отмена', save: 'Сохранить', hostError: 'Укажите корректный IP-адрес.', portError: 'Укажите целый порт от 1 до 65535.' },
  en: { title: 'Printer connection', host: 'IP address', port: 'Port', cancel: 'Cancel', save: 'Save', hostError: 'Enter a valid IP address.', portError: 'Enter an integer port from 1 to 65535.' },
};

export function PrinterAddressPopover({ open, endpoint, anchor, russian, busy, validHost, onSave, onClose }: {
  open: boolean; endpoint: Endpoint; anchor: RefObject<HTMLButtonElement>; russian: boolean; busy: boolean;
  validHost: (host: string) => boolean; onSave: (endpoint: Endpoint) => void; onClose: (returnFocus?: boolean) => void;
}) {
  const t = words[russian ? 'ru' : 'en'];
  const panel = useRef<HTMLFormElement>(null);
  const hostInput = useRef<HTMLInputElement>(null);
  const portInput = useRef<HTMLInputElement>(null);
  const animation = useRef<Animation>();
  const [draft, setDraft] = useState(endpoint);
  const [submitted, setSubmitted] = useState(false);
  const hostError = submitted && !validHost(draft.host.trim());
  const portError = submitted && !(/^\d+$/.test(draft.port) && Number(draft.port) >= 1 && Number(draft.port) <= 65535);

  useLayoutEffect(() => {
    const element = panel.current!;
    element.setAttribute('popover', 'manual');
    if (animation.current) { animation.current.onfinish = null; animation.current.cancel(); }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!open) {
      element.inert = true;
      if (!element.matches(':popover-open')) return;
      if (reduced) { element.hidePopover(); return; }
      animation.current = element.animate([{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(-4px)' }], { duration: 160, easing: 'ease-in' });
      animation.current.onfinish = () => { if (element.getAttribute('aria-hidden') === 'true') element.hidePopover(); };
      return;
    }
    setDraft({ ...endpoint }); setSubmitted(false);
    element.inert = false;
    element.showPopover();
    const position = () => {
      const button = anchor.current;
      if (!button) return;
      const card = button.closest('.printerConfig')!.getBoundingClientRect();
      const viewport = window.visualViewport;
      const leftEdge = Math.max(card.left, viewport?.offsetLeft ?? 0) + 12;
      const topEdge = Math.max(card.top, viewport?.offsetTop ?? 0) + 12;
      const rightEdge = Math.min(card.right, (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth)) - 12;
      const bottomEdge = Math.min(card.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight)) - 12;
      element.style.width = `${Math.min(352, rightEdge - leftEdge)}px`;
      element.style.maxHeight = `${Math.max(0, bottomEdge - topEdge)}px`;
      const box = element.getBoundingClientRect(), trigger = button.getBoundingClientRect();
      element.style.left = `${Math.max(leftEdge, Math.min(trigger.left, rightEdge - box.width))}px`;
      const below = trigger.bottom + 8;
      element.style.top = `${Math.max(topEdge, Math.min(below + box.height <= bottomEdge ? below : trigger.top - box.height - 8, bottomEdge - box.height))}px`;
    };
    position();
    if (!reduced) animation.current = element.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 180, easing: 'ease-out' });
    hostInput.current?.focus({ preventScroll: true }); hostInput.current?.select();
    const observer = new ResizeObserver(position);
    observer.observe(element); observer.observe(anchor.current!.closest('.printerConfig')!);
    const outside = (event: PointerEvent) => {
      if (!element.contains(event.target as Node) && !anchor.current?.contains(event.target as Node)) onClose();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      window.visualViewport?.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('scroll', position);
    };
    // A draft is reset only on opening. Saving/updating the selected endpoint closes it in the parent.
  }, [open]);
  useLayoutEffect(() => () => { if (animation.current) { animation.current.onfinish = null; animation.current.cancel(); } }, []);

  return <form ref={panel} id="printerAddressPopover" className="inspectorPopover surface-card printerAddressPopover" role="dialog" aria-modal="false" aria-labelledby="printerAddressTitle" aria-hidden={!open} noValidate
    onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); }
      else if (event.key === 'Enter' && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.requestSubmit(); }
    }}
    onSubmit={event => {
      event.preventDefault();
      if (!open || busy) return;
      setSubmitted(true);
      if (!validHost(draft.host.trim())) { hostInput.current?.focus(); return; }
      if (!/^\d+$/.test(draft.port) || Number(draft.port) < 1 || Number(draft.port) > 65535) { portInput.current?.focus(); return; }
      onSave({ host: draft.host.trim(), port: draft.port }); onClose(true);
    }}>
    <h3 id="printerAddressTitle" className="inspectorPopover__title">{t.title}</h3>
    <div className="printerAddressPopover__fields">
      <label htmlFor="printerAddressHost"><span>{t.host}</span><input ref={hostInput} id="printerAddressHost" className="input" value={draft.host} disabled={busy} spellCheck={false} autoComplete="off" aria-invalid={hostError} aria-describedby={hostError ? 'printerAddressHostError' : undefined} onChange={event => setDraft(previous => ({ ...previous, host: event.target.value }))} />
        {hostError && <span id="printerAddressHostError" className="printerConfig__fieldError" role="alert">{t.hostError}</span>}</label>
      <label htmlFor="printerAddressPort"><span>{t.port}</span><input ref={portInput} id="printerAddressPort" className="input" value={draft.port} disabled={busy} inputMode="numeric" autoComplete="off" aria-invalid={portError} aria-describedby={portError ? 'printerAddressPortError' : undefined} onChange={event => setDraft(previous => ({ ...previous, port: event.target.value }))} />
        {portError && <span id="printerAddressPortError" className="printerConfig__fieldError" role="alert">{t.portError}</span>}</label>
    </div>
    <div className="modal__actions"><button className="btn btn--text" type="button" onClick={() => onClose(true)}>{t.cancel}</button><button className="btn btn--primary" type="submit" disabled={busy}>{t.save}</button></div>
  </form>;
}
