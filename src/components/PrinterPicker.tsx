import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PrinterEndpoint, PrinterProfile } from '../utils/printerWorkspace';
import './PrinterPicker.css';

export function PrinterPicker({ endpoint, profiles, russian, disabled, triggerRef, onOpen, onSelect, onManage, closeWhen = false, contextKey = '' }: {
  endpoint: PrinterEndpoint; profiles: PrinterProfile[]; russian: boolean; disabled: boolean;
  triggerRef: RefObject<HTMLButtonElement>; onOpen: () => void; onSelect: (profile: PrinterProfile) => void; onManage: () => void;
  closeWhen?: boolean; contextKey?: string;
}) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation>();
  const pendingFocus = useRef<'current' | 'last'>('current');
  const current = profiles.find(profile => profile.host === endpoint.host && profile.port === endpoint.port);
  const address = `${endpoint.host}:${endpoint.port}`;
  const label = russian ? 'Выбрать принтер' : 'Choose printer';
  const manage = russian ? 'Управление принтерами…' : 'Manage printers…';

  function close(returnFocus = false, immediately = false) {
    const element = panel.current;
    if (element) {
      element.inert = true;
      if (immediately) {
        if (animation.current) { animation.current.onfinish = null; animation.current.cancel(); }
        if (element.matches(':popover-open')) element.hidePopover();
      }
    }
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus({ preventScroll: true });
  }
  function show(last = false) {
    if (disabled) return;
    pendingFocus.current = last ? 'last' : 'current';
    onOpen(); setOpen(true);
  }
  useEffect(() => { if (disabled || closeWhen) close(); }, [disabled, closeWhen]);
  useEffect(() => { close(); }, [endpoint.host, endpoint.port, contextKey]);

  useLayoutEffect(() => {
    const element = panel.current!;
    element.setAttribute('popover', 'manual');
    if (animation.current) { animation.current.onfinish = null; animation.current.cancel(); }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.inert = !open;
    if (!open) {
      if (!element.matches(':popover-open')) return;
      if (reduced) { element.hidePopover(); return; }
      animation.current = element.animate([{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(-4px)' }], { duration: 140, easing: 'ease-in' });
      animation.current.onfinish = () => { if (element.getAttribute('aria-hidden') === 'true') element.hidePopover(); };
      return;
    }
    element.showPopover();
    const position = () => {
      const button = triggerRef.current, card = button?.closest('.printerConfig');
      if (!button || !card) return;
      const bounds = card.getBoundingClientRect(), viewport = window.visualViewport;
      const left = Math.max(bounds.left, viewport?.offsetLeft ?? 0) + 12;
      const top = Math.max(bounds.top, viewport?.offsetTop ?? 0) + 12;
      const right = Math.min(bounds.right, (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth)) - 12;
      const bottom = Math.min(bounds.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight)) - 12;
      const trigger = button.getBoundingClientRect();
      const below = bottom - trigger.bottom - 6, above = trigger.top - top - 6;
      const placeBelow = below >= Math.min(220, above);
      element.style.width = `${Math.min(Math.max(300, trigger.width), right - left)}px`;
      element.style.maxHeight = `${Math.max(0, Math.min(380, placeBelow ? below : above))}px`;
      const box = element.getBoundingClientRect();
      element.style.left = `${Math.max(left, Math.min(trigger.left, right - box.width))}px`;
      element.style.top = `${Math.max(top, Math.min(placeBelow ? trigger.bottom + 6 : trigger.top - box.height - 6, bottom - box.height))}px`;
    };
    position();
    if (!reduced) animation.current = element.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 160, easing: 'ease-out' });
    const options = Array.from(element.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    const focused = pendingFocus.current === 'last' ? options.at(-1) : options.find(option => option.getAttribute('aria-selected') === 'true') ?? options[0];
    (focused ?? element.querySelector<HTMLButtonElement>('.printerPickerMenu__manage'))?.focus({ preventScroll: true });
    if (focused) {
      const list = focused.parentElement!;
      const item = focused.getBoundingClientRect(), viewport = list.getBoundingClientRect();
      if (item.bottom > viewport.bottom) list.scrollTop += item.bottom - viewport.bottom;
      else if (item.top < viewport.top) list.scrollTop -= viewport.top - item.top;
    }
    const observer = new ResizeObserver(position);
    observer.observe(element); observer.observe(cardFor(triggerRef.current!));
    const outside = (event: PointerEvent) => { if (!element.contains(event.target as Node) && !triggerRef.current?.contains(event.target as Node)) close(); };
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
  }, [open]);
  useLayoutEffect(() => () => { if (animation.current) { animation.current.onfinish = null; animation.current.cancel(); } }, []);

  return <div className={'customSelect printerPicker' + (open ? ' is-open' : '')}>
    <button ref={triggerRef} className="btn btn--text customSelect__button printerConfig__printerPicker" type="button" disabled={disabled}
      aria-label={`${label}: ${current ? current.name + ' · ' : ''}${address}`} title={current ? `${current.name} · ${address}` : address}
      aria-haspopup="listbox" aria-expanded={open} aria-controls="printerPickerList"
      onClick={() => { if (open) close(true); else show(); }} onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); show(event.key === 'ArrowUp'); }
        else if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(true); }
      }}>
      <span className="customSelect__value printerPicker__value">{current && <><strong>{current.name}</strong><span className="printerPicker__separator" aria-hidden="true">·</span></>}<span className={'printerConfig__endpointAddress' + (!current ? ' is-primary' : '')}>{address}</span></span>
    </button>
    <div ref={panel} id="printerPickerPopover" className="customSelectMenu inspectorPopover printerPickerMenu" role="dialog" aria-modal="false" aria-label={label} aria-hidden={!open}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
        else if (event.key === 'Tab') close(true);
        else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault(); event.stopPropagation();
          const options = Array.from(panel.current!.querySelectorAll<HTMLButtonElement>('[role="option"]'));
          const items = [...options, panel.current!.querySelector<HTMLButtonElement>('.printerPickerMenu__manage')!];
          const index = items.indexOf(document.activeElement as HTMLButtonElement);
          const next = event.key === 'Home' ? options[0] ?? items[0] : event.key === 'End' ? options.at(-1) ?? items[0] : items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
          next?.focus({ preventScroll: true }); next?.scrollIntoView({ block: 'nearest' });
        } else if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
      }}>
      <div id="printerPickerList" className="printerPickerMenu__options" role="listbox" aria-label={russian ? 'Сохранённые принтеры' : 'Saved printers'}>
        {!profiles.length && <p className="printerPickerMenu__empty">{russian ? 'Нет сохранённых принтеров' : 'No saved printers'}</p>}
        {profiles.map(profile => <button key={profile.id} className="customSelectOption printerPickerMenu__option" type="button" role="option" aria-selected={profile.id === current?.id} data-profile-id={profile.id}
          onClick={() => { close(true, true); onSelect(profile); }}>
          <span className="printerPickerMenu__copy"><strong>{profile.name}</strong><small>{profile.host}:{profile.port}</small></span>
          {profile.id === current?.id && <svg className="printerPickerMenu__check" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m9 16.2-4.2-4.2L3.4 13.4 9 19l12-12-1.4-1.4z" /></svg>}
        </button>)}
      </div>
      <button className="customSelectOption printerPickerMenu__manage" type="button" onClick={() => { close(true, true); onManage(); }}>{manage}</button>
    </div>
  </div>;
}

function cardFor(button: HTMLButtonElement): Element { return button.closest('.printerConfig')!; }
