// Keep keyboard navigation and focus return, without decorative control rings.
// Input modality is retained separately for keyboard-triggered tab tooltips.
export function initFocusVisibility(): () => void {
  let keyboardNavigation = false;
  let focusedControl: HTMLElement | null = null;
  const navigationKeys = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' ', 'ContextMenu']);

  const updateFocus = () => {
    focusedControl?.removeAttribute('data-pointer-focus');
    focusedControl?.removeAttribute('data-no-focus-ring');
    focusedControl = null;
    const target = document.activeElement;
    if (!(target instanceof HTMLElement)) return;
    // Text editing always retains the form's existing focus/error indicators.
    if (target.matches('textarea, select, [contenteditable]:not([contenteditable="false"]), input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="range"])')) return;
    focusedControl = target;
    focusedControl.setAttribute('data-no-focus-ring', '');
    if (!keyboardNavigation) focusedControl.setAttribute('data-pointer-focus', '');
  };
  const onPointerDown = () => {
    keyboardNavigation = false;
    updateFocus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const navigates = navigationKeys.has(event.key) || (event.key === 'F10' && event.shiftKey);
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || !navigates) return;
    keyboardNavigation = true;
    updateFocus();
  };
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('focusin', updateFocus, true);
  updateFocus();
  return () => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('focusin', updateFocus, true);
    focusedControl?.removeAttribute('data-pointer-focus');
    focusedControl?.removeAttribute('data-no-focus-ring');
  };
}
