import { useLayoutEffect, useRef, type ButtonHTMLAttributes } from 'react';

// Animate intrinsic content changes without pinning the button's responsive size.
export function PrinterButton({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const button = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLSpanElement>(null);
  const previous = useRef({ width: 0, height: 0, html: '', className: '' });
  const sizeAnimation = useRef<Animation>();
  const contentAnimation = useRef<Animation>();

  useLayoutEffect(() => {
    const element = button.current!;
    const label = content.current!;
    const before = previous.current;
    const html = label.innerHTML;
    const className = element.className;
    const running = sizeAnimation.current?.playState === 'running';
    if (html === before.html && className === before.className && running) return;
    const displayed = running ? element.getBoundingClientRect() : before;
    sizeAnimation.current?.cancel();
    contentAnimation.current?.cancel();
    const target = element.getBoundingClientRect();
    previous.current = { width: target.width, height: target.height, html, className };
    if (!displayed.width || !target.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (Math.abs(target.width - displayed.width) > .5 || Math.abs(target.height - displayed.height) > .5) {
      sizeAnimation.current = element.animate([
        { width: `${displayed.width}px`, height: `${displayed.height}px` },
        { width: `${target.width}px`, height: `${target.height}px` },
      ], { duration: 220, easing: 'cubic-bezier(.2, 0, 0, 1)' });
    }
    if (html !== before.html) contentAnimation.current = label.animate([{ opacity: .4 }, { opacity: 1 }], { duration: 160 });
  });

  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => {
      if (sizeAnimation.current?.playState === 'running') return;
      const bounds = button.current!.getBoundingClientRect();
      previous.current.width = bounds.width;
      previous.current.height = bounds.height;
    });
    observer.observe(button.current!);
    return () => { observer.disconnect(); sizeAnimation.current?.cancel(); contentAnimation.current?.cancel(); };
  }, []);

  return <button {...props} ref={button} className={(props.className ?? '') + ' printerButton'}><span ref={content} className="printerButton__content">{children}</span></button>;
}
