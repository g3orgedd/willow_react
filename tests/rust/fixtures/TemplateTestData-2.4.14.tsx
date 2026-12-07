import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ModalCloseButton } from './ModalCloseButton';
import './TemplateVersions.css';
import './TemplateTestData.css';

type TestField = { name: string; kind: 'text' | 'counter'; value: string };
type TestSource = { document: Document; dateTime: boolean; fields: TestField[]; draft: { date: string; values: [string, string][] } | null };

const copy = {
  ru: { title: 'Тестовые данные', date: 'Дата и время', reset: 'Сбросить', apply: 'Применить', close: 'Закрыть', empty: 'Нет полей для теста' },
  en: { title: 'Test data', date: 'Date and time', reset: 'Reset', apply: 'Apply', close: 'Close', empty: 'No fields to test' },
};

function readSource() {
  let source: TestSource | null = null;
  window.dispatchEvent(new CustomEvent('glyph:test-data-read', { detail: (next: TestSource | null) => { source = next; } }));
  return source as TestSource | null;
}

export function TemplateTestData() {
  const dialog = useRef<HTMLDialogElement>(null);
  const anchor = useRef<HTMLElement>();
  const sourceDocument = useRef<Document>();
  const [source, setSource] = useState<TestSource | null>(null);
  const [date, setDate] = useState('');
  const [values, setValues] = useState(() => new Map<string, string>());
  const [russian, setRussian] = useState(document.documentElement.lang === 'ru');
  const t = russian ? copy.ru : copy.en;

  function reset() {
    setDate('');
    setValues(new Map());
  }

  function close() {
    dialog.current?.close();
    sourceDocument.current = undefined;
    setSource(null);
    anchor.current?.focus({ preventScroll: true });
    anchor.current = undefined;
  }

  useEffect(() => {
    const open = (event: Event) => {
      if (sourceDocument.current) return;
      const next = readSource();
      if (!next) return;
      anchor.current = (event as CustomEvent<{ anchor?: HTMLElement }>).detail?.anchor;
      sourceDocument.current = next.document;
      setDate(next.dateTime ? next.draft?.date ?? '' : '');
      setValues(new Map(next.draft?.values.filter(([name]) => next.fields.some(field => field.name === name))));
      setSource(next);
    };
    const update = () => {
      if (!sourceDocument.current) return;
      const next = readSource();
      if (!next || next.document !== sourceDocument.current) { close(); return; }
    };
    const observer = new MutationObserver(() => setRussian(document.documentElement.lang === 'ru'));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    window.addEventListener('glyph:open-template-test-data', open);
    window.addEventListener('glyph:template-tabs-changed', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('glyph:open-template-test-data', open);
      window.removeEventListener('glyph:template-tabs-changed', update);
      window.dispatchEvent(new CustomEvent('glyph:test-data-change', { detail: null }));
    };
  }, []);

  useLayoutEffect(() => {
    if (!source) return;
    const element = dialog.current!;
    if (element.open) return;
    element.showModal();
    (element.querySelector<HTMLInputElement>('input') ?? element.querySelector('button'))?.focus({ preventScroll: true });
  }, [source]);

  function apply() {
    if (!source) return;
    window.dispatchEvent(new CustomEvent('glyph:test-data-change', {
      detail: { document: source.document, date: source.dateTime ? date : '', values: [...values] },
    }));
    close();
  }

  return <dialog ref={dialog} id="templateTestData" className="templateVersionsDialog templateTestDataDialog" aria-labelledby="templateTestDataTitle" aria-modal="true"
    onCancel={event => { event.preventDefault(); close(); }} onKeyDown={event => event.stopPropagation()}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    {source && <form className="modal__card modal__card--editor surface-card appDialogControls templateTestData" onSubmit={event => { event.preventDefault(); apply(); }}>
      <header className="modal__header editorModal__header modal__topline">
        <h2 id="templateTestDataTitle" className="modal__title">{t.title}</h2>
        <ModalCloseButton label={t.close} onClick={close} />
      </header>
      <div className="editorModal__content templateTestData__fields">
        {source.dateTime && <label>{t.date}<input className="input" type="datetime-local" step="1" value={date} onChange={event => setDate(event.target.value)} /></label>}
        {source.fields.map(field => <label key={field.name}>{field.name}<input className="input" type="text" maxLength={4096} autoComplete="off" spellCheck={false}
          inputMode={field.kind === 'counter' ? 'numeric' : undefined} value={values.get(field.name) ?? field.value}
          onChange={event => {
            const value = event.target.value;
            if (field.kind === 'counter' && !/^\d*$/.test(value)) return;
            setValues(previous => {
              const next = new Map(previous);
              if (value === field.value) next.delete(field.name);
              else next.set(field.name, value);
              return next;
            });
          }} /></label>)}
        {!source.dateTime && !source.fields.length && <span className="templateTestData__empty">{t.empty}</span>}
      </div>
      {(source.dateTime || source.fields.length > 0) && <div className="modal__actions">
        <button className="btn btn--text" type="button" disabled={!date && !values.size} onClick={reset}>{t.reset}</button>
        <button className="btn btn--primary" type="submit">{t.apply}</button>
      </div>}
    </form>}
  </dialog>;
}
