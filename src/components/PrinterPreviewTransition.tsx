import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

// Keep the outgoing view intact until it fades; a rapid selection replaces the
// pending view, so an older request never becomes the next visible template.
export function PrinterPreviewTransition({ view }: { view: ReactNode }) {
  const [shown, setShown] = useState(view);
  const latest = useRef(view);
  const content = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation>();
  latest.current = view;
  useLayoutEffect(() => {
    const element = content.current;
    if (!element || shown === view) return;
    const opacity = getComputedStyle(element).opacity;
    animation.current?.cancel();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(view); return; }
    const outgoing = element.animate([{ opacity }, { opacity: 0 }], { duration: 90, fill: 'forwards', easing: 'ease-out' });
    animation.current = outgoing;
    outgoing.onfinish = () => { if (animation.current === outgoing) setShown(latest.current); };
  }, [view]);
  useLayoutEffect(() => {
    const element = content.current;
    animation.current?.cancel();
    if (!element || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    animation.current = element.animate([{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: 'ease-out' });
  }, [shown]);
  useLayoutEffect(() => {
    const stage = content.current?.querySelector<HTMLElement>(':scope > .templateInspection > .templateInspection__sheetWrap');
    const sheet = stage?.querySelector<SVGSVGElement>('svg.templateInspection__sheet');
    if (!stage || !sheet) return;
    const fit = () => {
      const style = getComputedStyle(stage), px = (value: string) => parseFloat(value) || 0;
      const width = stage.clientWidth - px(style.paddingLeft) - px(style.paddingRight);
      const height = stage.clientHeight - px(style.paddingTop) - px(style.paddingBottom);
      const box = sheet.viewBox.baseVal;
      if (width <= 0 || height <= 0 || !box.width || !box.height) return;
      const fittedWidth = Math.min(width, height * box.width / box.height);
      sheet.style.width = `${fittedWidth}px`; sheet.style.height = `${fittedWidth * box.height / box.width}px`;
      sheet.style.maxHeight = 'none';
    };
    const observer = new ResizeObserver(fit); observer.observe(stage); fit();
    return () => observer.disconnect();
  }, [shown]);
  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => { if (preference.matches) { animation.current?.cancel(); setShown(latest.current); } };
    preference.addEventListener('change', change);
    return () => { preference.removeEventListener('change', change); animation.current?.cancel(); };
  }, []);
  return <div ref={content} className={'printerJobs__previewContent' + (shown !== view ? ' is-changing' : '')}>{shown}</div>;
}
