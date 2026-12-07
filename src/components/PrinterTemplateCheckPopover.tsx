import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { ModalCloseButton } from './ModalCloseButton';
import { TemplateChecks } from './TemplateInspection';
import { validateTemplateForUpload, type InspectionIssue } from '../utils/templateInspection';
import './PrinterTemplateCheckPopover.css';

export function PrinterTemplateCheckPopover({ open, template, anchor, russian, onClose, onSelectIssue }: {
  open: boolean; template?: { name: string; xml: string }; anchor: RefObject<HTMLButtonElement>; russian: boolean;
  onClose: (returnFocus?: boolean) => void;
  onSelectIssue?: (issue: InspectionIssue) => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const animation = useRef<Animation>();
  const issues = useMemo(() => template ? validateTemplateForUpload(template.xml) : [], [template]);
  const errors = issues.filter(issue => issue.severity === 'error').length;
  const warnings = issues.length - errors;
  useLayoutEffect(() => {
    const element = panel.current!;
    element.setAttribute('popover', 'manual');
    if (animation.current) { animation.current.onfinish = null; animation.current.cancel(); }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.inert = !open;
    if (!open) {
      if (!element.matches(':popover-open')) return;
      if (reduced) { element.hidePopover(); return; }
      animation.current = element.animate([{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(4px)' }], { duration: 160, easing: 'ease-in' });
      animation.current.onfinish = () => { if (element.getAttribute('aria-hidden') === 'true') element.hidePopover(); };
      return;
    }
    element.showPopover();
    const position = () => {
      const button = anchor.current;
      const card = button?.closest('.printerConfig');
      if (!button || !card) return;
      const bounds = card.getBoundingClientRect(), viewport = window.visualViewport;
      const left = Math.max(bounds.left, viewport?.offsetLeft ?? 0) + 12;
      const top = Math.max(bounds.top, viewport?.offsetTop ?? 0) + 12;
      const right = Math.min(bounds.right, (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth)) - 12;
      const bottom = Math.min(bounds.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight)) - 12;
      element.style.width = `${Math.min(380, right - left)}px`;
      element.style.maxHeight = `${Math.max(0, bottom - top)}px`;
      const box = element.getBoundingClientRect(), trigger = button.getBoundingClientRect();
      element.style.left = `${Math.max(left, Math.min(trigger.right - box.width, right - box.width))}px`;
      const below = trigger.bottom + 8;
      element.style.top = `${Math.max(top, Math.min(below + box.height <= bottom ? below : trigger.top - box.height - 8, bottom - box.height))}px`;
    };
    position();
    if (!reduced) animation.current = element.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 180, easing: 'ease-out' });
    element.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(element); observer.observe(anchor.current!.closest('.printerConfig')!);
    const outside = (event: PointerEvent) => { if (!element.contains(event.target as Node) && !anchor.current?.contains(event.target as Node)) onClose(); };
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
  return <section ref={panel} id="printerTemplateCheckPopover" className="inspectorPopover surface-card appDialogControls printerJobs__checks" role="dialog" aria-labelledby="printerTemplateCheckTitle" aria-hidden={!open}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); } }}>
    <header className="printerJobs__checkHeader"><strong id="printerTemplateCheckTitle">{russian ? 'Проверка шаблона' : 'Template check'}</strong><ModalCloseButton label={russian ? 'Закрыть' : 'Close'} onClick={() => onClose(true)} /></header>
    <strong className="printerJobs__checkName">{template?.name}</strong>
    <p className="printerJobs__checkPurpose">{russian ? 'Размеры, поля и DataMatrix перед отправкой.' : 'Dimensions, fields and DataMatrix before sending.'}</p>
    <p className="printerJobs__checkCounts">{russian ? `Ошибки: ${errors} · Предупреждения: ${warnings}` : `Errors: ${errors} · Warnings: ${warnings}`}</p>
    {template && <TemplateChecks xml={template.xml} language={russian ? 'ru' : 'en'} onSelectIssue={onSelectIssue} />}
  </section>;
}
