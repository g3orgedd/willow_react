import { useLayoutEffect, useRef } from 'react';

type MaterialSelect = HTMLSelectElement & { _customSelectButton?: HTMLButtonElement };
type SelectRuntime = {
  createMaterialSelect?: (items: { value: string; label: string }[], value: string, change: (value: string) => void) => MaterialSelect;
  enhanceSelectControl?: (select: HTMLSelectElement) => void;
  syncCustomSelectControl?: (select: HTMLSelectElement) => void;
  closeCustomSelect?: () => void;
};

// React owns the host; the existing Glyph select implementation owns its contents.
// Updating the value does not recreate the trigger or close its open menu.
export function MaterialSelect({ id, labelId, value, options, disabled = false, invalid = false, describedBy = '', onChange }: {
  id: string; labelId: string; value: string; options: { value: string; label: string }[];
  disabled?: boolean; invalid?: boolean; describedBy?: string; onChange(value: string): void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const select = useRef<MaterialSelect>();
  const change = useRef(onChange);
  change.current = onChange;
  useLayoutEffect(() => {
    const runtime = globalThis as SelectRuntime;
    const node: MaterialSelect = runtime.createMaterialSelect?.([], '', next => change.current(next)) ?? document.createElement('select');
    if (!runtime.createMaterialSelect) { node.className = 'select'; node.addEventListener('change', () => change.current(node.value)); }
    host.current!.append(node); select.current = node;
    runtime.enhanceSelectControl?.(node);
    function menuKeys(event: KeyboardEvent) {
      const trigger = node._customSelectButton, menu = document.getElementById('customSelectMenu');
      if (trigger?.getAttribute('aria-expanded') !== 'true' || !(event.target instanceof Node) || !(host.current?.contains(event.target) || menu?.contains(event.target))) return;
      const items = Array.from(menu?.querySelectorAll<HTMLButtonElement>('.customSelectOption') ?? []);
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : index < 0
          ? Math.max(0, items.findIndex(item => item.getAttribute('aria-selected') === 'true'))
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      } else if ((event.key === 'Enter' || event.key === ' ') && index >= 0) {
        event.preventDefault(); event.stopPropagation(); items[index].click();
      } else if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
        runtime.closeCustomSelect?.(); trigger.focus({ preventScroll: true });
      }
    }
    const container = host.current!;
    function enterMenu(event: KeyboardEvent) {
      if (!['ArrowDown', 'Enter', ' '].includes(event.key) || event.target !== node._customSelectButton || node._customSelectButton?.getAttribute('aria-expanded') !== 'true') return;
      document.querySelector<HTMLButtonElement>('#customSelectMenu [aria-selected="true"]')?.focus({ preventScroll: true });
      event.stopPropagation();
    }
    container.addEventListener('keydown', enterMenu);
    document.addEventListener('keydown', menuKeys, true);
    return () => {
      container.removeEventListener('keydown', enterMenu);
      document.removeEventListener('keydown', menuKeys, true);
      if (node._customSelectButton?.getAttribute('aria-expanded') === 'true') runtime.closeCustomSelect?.();
      node.closest('.customSelect')?.remove(); node.remove(); select.current = undefined;
    };
  }, []);
  useLayoutEffect(() => {
    const node = select.current!;
    const choices = options.some(option => option.value === value) ? options : [{ value, label: value }, ...options];
    const signature = JSON.stringify(choices);
    if (node.dataset.choices !== signature) {
      node.replaceChildren(...choices.map(option => new Option(option.label, option.value)));
      node.dataset.choices = signature;
    }
    node.id = id; node.value = value; node.disabled = disabled;
    node.setAttribute('aria-invalid', String(invalid)); node.setAttribute('aria-describedby', describedBy);
    const runtime = globalThis as SelectRuntime;
    runtime.syncCustomSelectControl?.(node);
    if (disabled && node._customSelectButton?.getAttribute('aria-expanded') === 'true') runtime.closeCustomSelect?.();
    node._customSelectButton?.setAttribute('aria-labelledby', labelId);
    node._customSelectButton?.setAttribute('aria-describedby', describedBy);
  }, [id, labelId, value, options, disabled, invalid, describedBy]);
  return <div ref={host} />;
}
