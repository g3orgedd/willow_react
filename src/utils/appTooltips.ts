export function initAppTooltips(): () => void {
  if (!HTMLElement.prototype.showPopover) return () => {};

  const tooltip = document.createElement('div');
  tooltip.id = 'appTooltip';
  tooltip.className = 'appTooltip';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.setAttribute('popover', 'manual');

  let hover: HTMLElement | null = null;
  let nativeTitle: string | null = null;
  let anchor: HTMLElement | null = null;
  let showTimer: number | undefined;
  let leaveTimer: number | undefined;
  const events = new AbortController();
  const capture = { capture: true, signal: events.signal };

  function targetFor(target: EventTarget | null) {
    const element = target instanceof Element ? target.closest('[data-tooltip], [title]') : null;
    return element instanceof HTMLElement && !(element instanceof HTMLIFrameElement) ? element : null;
  }

  function textFor(element: HTMLElement) {
    return (element.dataset.tooltip ?? (element === hover ? nativeTitle : element.getAttribute('title')))?.trim();
  }

  function hide() {
    window.clearTimeout(showTimer);
    resize.disconnect();
    if (tooltip.matches(':popover-open')) tooltip.hidePopover();
    tooltip.remove();
    if (anchor) {
      const ids = anchor.getAttribute('aria-describedby')?.split(/\s+/);
      if (ids?.includes(tooltip.id)) {
        const description = ids.filter(id => id && id !== tooltip.id).join(' ');
        if (description) anchor.setAttribute('aria-describedby', description);
        else anchor.removeAttribute('aria-describedby');
      }
    }
    anchor = null;
  }

  function position() {
    if (!anchor) return;
    const bounds = anchor.getBoundingClientRect();
    if (!bounds.width || !bounds.height || !anchor.isConnected) { hide(); return; }
    const { width, height } = tooltip.getBoundingClientRect();
    const margin = 8;
    const left = bounds.left + (bounds.width - width) / 2;
    const below = bounds.bottom + margin;
    const top = below + height <= innerHeight - margin ? below : bounds.top - height - margin;
    tooltip.style.left = `${Math.round(Math.max(margin, Math.min(left, innerWidth - width - margin)))}px`;
    tooltip.style.top = `${Math.round(Math.max(margin, Math.min(top, innerHeight - height - margin)))}px`;
  }

  const resize = new ResizeObserver(position);
  function schedule(element: HTMLElement | null) {
    if (anchor === element) return;
    hide();
    if (!element || !textFor(element)) return;
    anchor = element;
    showTimer = window.setTimeout(() => {
      const text = textFor(element);
      if (!text || !element.isConnected || !element.getClientRects().length) { hide(); return; }
      tooltip.textContent = text;
      const host = element.closest(':popover-open, dialog[open]') ?? document.body;
      host.appendChild(tooltip);
      tooltip.showPopover();
      if (element.getAttribute('aria-label') !== text && element.getAttribute('title') !== text) {
        element.setAttribute('aria-describedby', [element.getAttribute('aria-describedby'), tooltip.id].filter(Boolean).join(' '));
      }
      position();
      if (anchor) resize.observe(element);
    }, 400);
  }

  function suppressNativeTitle() {
    if (!hover) return;
    nativeTitle = hover.getAttribute('title');
    if (nativeTitle) hover.setAttribute('title', '');
  }

  const titleChanges = new MutationObserver(records => {
    if (!hover) return;
    if (records.some(record => record.attributeName === 'title')) {
      suppressNativeTitle();
      titleChanges.takeRecords();
    }
    if (anchor !== hover) return;
    const text = textFor(hover);
    if (!text) hide();
    else if (tooltip.matches(':popover-open')) { tooltip.textContent = text; position(); }
  });

  function releaseHover() {
    window.clearTimeout(leaveTimer);
    titleChanges.disconnect();
    if (hover && nativeTitle && hover.getAttribute('title') === '') hover.setAttribute('title', nativeTitle);
    hover = null;
    nativeTitle = null;
  }

  document.addEventListener('pointerover', event => {
    if (event.pointerType !== 'mouse' || event.buttons !== 0) return;
    if (event.target instanceof Node && tooltip.contains(event.target)) { window.clearTimeout(leaveTimer); return; }
    const element = targetFor(event.target);
    if (!element) return;
    if (hover === element) { window.clearTimeout(leaveTimer); return; }
    releaseHover();
    hover = element;
    suppressNativeTitle();
    titleChanges.observe(hover, { attributeFilter: ['title', 'data-tooltip'] });
    schedule(hover);
  }, capture);

  document.addEventListener('pointerout', event => {
    if (!hover || event.pointerType !== 'mouse' || targetFor(event.relatedTarget) === hover) return;
    if (!tooltip.matches(':popover-open')) { releaseHover(); hide(); return; }
    window.clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(() => { releaseHover(); hide(); }, 110);
  }, capture);

  document.addEventListener('focusin', event => {
    if (event.target instanceof HTMLElement && event.target.matches(':focus-visible:not([data-pointer-focus])')) {
      schedule(targetFor(event.target));
    }
  }, capture);
  document.addEventListener('focusout', event => { if (targetFor(event.target) === anchor && anchor !== hover) hide(); }, capture);
  document.addEventListener('pointerdown', () => { releaseHover(); hide(); }, capture);
  document.addEventListener('scroll', event => { if (event.target !== tooltip) hide(); }, capture);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && tooltip.matches(':popover-open')) {
      event.preventDefault();
      event.stopPropagation();
    }
    hide();
  }, capture);
  window.addEventListener('blur', () => { releaseHover(); hide(); }, capture);
  window.addEventListener('resize', hide, capture);

  return () => { events.abort(); releaseHover(); hide(); };
}
