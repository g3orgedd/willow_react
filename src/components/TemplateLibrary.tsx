import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MaterialSelect } from './MaterialSelect';
import { ModalCloseButton } from './ModalCloseButton';
import { SearchField } from './SearchField';
import { TemplatePreview } from './TemplateInspection';
import { prepareTemplateLibraryCopy } from '../utils/templateLibrary';
import { applySelection, finalizedLibraryPlan, libraryModelOptions, libraryView, selectedItems, selectionPlan, toggleAllSelection } from '../utils/workspaceRules';
import './TemplateVersions.css';
import './TemplateLibrary.css';

type FileEntry = { name: string; model: string; width: number | null; height: number | null; unreadable?: boolean };
type LibraryFolder = { id: string; path: string; files: FileEntry[] };
type FieldChange = { field: string; image: number; before: string; after: string };
type BatchPreview = { id: string; changes: { name: string; fields: FieldChange[] }[]; skipped: { name: string; reason: 'length' | 'geometry' | 'invalid' }[] };
type Library = {
  choose(): Promise<LibraryFolder | null>;
  read(request: { id: string; name: string; previewId?: string }): Promise<string>;
  preview(request: { id: string; names: string[]; find: string; replacement: string }): Promise<BatchPreview>;
  finalize(request: { id: string; versions: { name: string; token: string }[] }): Promise<string[]>;
  save(id: string): Promise<{ path: string; count: number } | null>;
};

const copy = {
  ru: {
    title: 'Библиотека шаблонов', close: 'Закрыть', folder: 'Открыть папку', search: 'Найти шаблон…', clear: 'Очистить поиск',
    files: 'Шаблоны', batch: 'Замена текста', filters: 'Фильтры', model: 'Модель', allModels: 'Все модели', size: 'Размер', mm: 'мм',
    pickFolder: 'Выберите папку', empty: 'В папке нет CIFF', notFound: 'Шаблоны не найдены', selectAll: 'Выбрать все найденные',
    chooseFile: 'Выберите шаблон', loading: 'Загрузка…', open: 'Открыть', find: 'Найти текст', replace: 'Заменить на',
    preview: 'Предпросмотр', enlarge: 'Увеличить объекты', fullPage: 'Весь шаблон',
    review: 'Посмотреть изменения', save: 'Сохранить копии', field: 'Объект', before: 'Было', after: 'Стало', image: 'Область',
    noChanges: 'Совпадений в постоянном тексте нет', readError: 'Не удалось прочитать шаблон', folderError: 'Не удалось открыть папку', openError: 'Не удалось открыть',
    batchError: 'Не удалось подготовить изменения', saveError: 'Не удалось сохранить копии', limit: 'Слишком много файлов или изменений',
    skipped: 'Пропущено', length: 'Превышена длина поля', geometry: 'Текст не помещается в поле', changed: 'Файлов с изменениями', saved: 'Копий сохранено',
  },
  en: {
    title: 'Template library', close: 'Close', folder: 'Open folder', search: 'Find template…', clear: 'Clear search',
    files: 'Templates', batch: 'Replace text', filters: 'Filters', model: 'Model', allModels: 'All models', size: 'Size', mm: 'mm',
    pickFolder: 'Choose a folder', empty: 'No CIFF files in this folder', notFound: 'No matching templates', selectAll: 'Select all matches',
    chooseFile: 'Select a template', loading: 'Loading…', open: 'Open', find: 'Find text', replace: 'Replace with',
    preview: 'Preview', enlarge: 'Enlarge objects', fullPage: 'Full template',
    review: 'Preview changes', save: 'Save copies', field: 'Object', before: 'Before', after: 'After', image: 'Area',
    noChanges: 'No matches in fixed text', readError: 'Could not read template', folderError: 'Could not open folder', openError: 'Could not open',
    batchError: 'Could not prepare changes', saveError: 'Could not save copies', limit: 'Too many files or changes',
    skipped: 'Skipped', length: 'Field length exceeded', geometry: 'Text does not fit the field', changed: 'Files changed', saved: 'Copies saved',
  },
};

export function TemplateLibrary() {
  const library = (window as Window & { glyphTemplateLibrary?: Library }).glyphTemplateLibrary;
  const [language, setLanguage] = useState<'ru' | 'en'>(document.documentElement.lang === 'ru' ? 'ru' : 'en');
  const t = copy[language];
  const [open, setOpen] = useState(false);
  const [batch, setBatch] = useState(false);
  const [folder, setFolder] = useState<LibraryFolder>();
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState(false);
  const [model, setModel] = useState('');
  const [size, setSize] = useState('');
  const [active, setActive] = useState('');
  const [checked, setChecked] = useState<string[]>([]);
  const [find, setFind] = useState('');
  const [replacement, setReplacement] = useState('');
  const [plan, setPlan] = useState<BatchPreview>();
  const [documentPreview, setDocumentPreview] = useState<{ name: string; xml: string; previewId?: string }>();
  const [enlarged, setEnlarged] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const modal = useRef<HTMLDialogElement>(null);
  const filtersPanel = useRef<HTMLDivElement>(null);
  const replacePanel = useRef<HTMLDivElement>(null);
  const selectAll = useRef<HTMLInputElement>(null);
  const selectionAnchor = useRef('');
  const previewId = batch ? plan?.id : undefined;
  const dimension = (entry: FileEntry) => entry.width === null || entry.height === null ? '' : `${entry.width} × ${entry.height}`;
  const modelOptions = useMemo(() => {
    const options = libraryModelOptions(folder?.files ?? []);
    options.sort((left, right) => left.label.localeCompare(right.label, language, { numeric: true }));
    return [{ value: '', label: t.allModels }, ...options];
  }, [folder, language, t.allModels]);
  const { visible, selectable, selectedVisible, all } = libraryView(folder?.files ?? [], query, model, size, checked);
  const marked = new Set(checked);
  const currentXml = documentPreview?.name === active && documentPreview.previewId === previewId ? documentPreview.xml : '';

  useEffect(() => {
    const observer = new MutationObserver(() => setLanguage(document.documentElement.lang === 'ru' ? 'ru' : 'en'));
    observer.observe(document.documentElement, { attributeFilter: ['lang'] });
    return () => observer.disconnect();
  }, []);
  useEffect(() => { if (open) modal.current?.showModal(); }, [open]);
  useLayoutEffect(() => {
    if (filtersPanel.current) filtersPanel.current.inert = !filters;
    if (replacePanel.current) replacePanel.current.inert = !batch;
  }, [open, folder, filters, batch]);
  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = !all && selectedVisible > 0;
  }, [open, all, selectedVisible]);
  useEffect(() => {
    if (!library || !open || !folder || !active) return;
    let current = true;
    setDocumentPreview(undefined); setPreviewError(false);
    void library.read({ id: folder.id, name: active, previewId }).then(xml => {
      if (current) setDocumentPreview({ name: active, xml, previewId });
    }).catch(() => { if (current) setPreviewError(true); });
    return () => { current = false; };
  }, [library, open, folder, active, previewId]);

  if (!library) return null;

  async function run(action: () => Promise<void>, fallback: string) {
    if (working.current) return;
    working.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(); }
    catch (issue) { setError(String(issue).includes('LIBRARY_LIMIT') ? t.limit : fallback); }
    finally { working.current = false; setBusy(false); }
  }

  function invalidate() { setPlan(undefined); setNotice(''); setError(''); }

  function chooseFolder() {
    void run(async () => {
      const chosen = await library!.choose();
      if (!chosen) return;
      selectionAnchor.current = '';
      setFolder(chosen); setQuery(''); setModel(''); setSize(''); setChecked([]); setActive('');
      setDocumentPreview(undefined); setPreviewError(false); setPlan(undefined); setEnlarged(false);
    }, t.folderError);
  }

  function toggleFile(name: string, shift: boolean) {
    invalidate();
    const plan = selectionPlan('library', selectable.map(item => item.name), selectionAnchor.current, name, shift);
    selectionAnchor.current = plan.anchor;
    setChecked(previous => applySelection(previous, plan));
  }

  function toggleAll() {
    invalidate();
    selectionAnchor.current = '';
    setChecked(previous => toggleAllSelection(previous, selectable.map(item => item.name), all));
  }

  function openSelected() {
    if (!folder || !marked.size) return;
    void run(async () => {
      const openTemplate = window.openXmlInNewTemplateTab;
      if (!openTemplate) throw new Error(t.openError);

      const failed: string[] = [];
      for (const { name } of selectedItems(folder.files, marked)) {
        try {
          const xml = await library!.read({ id: folder.id, name });
          if (!openTemplate(xml, name, { notifyOnError: false })) failed.push(name);
        } catch { failed.push(name); }
      }

      setChecked(failed);
      selectionAnchor.current = '';
      invalidate();
      if (failed.length) {
        const remaining = failed.length > 1 ? ` (+${failed.length - 1})` : '';
        setError(`${t.openError}: ${failed[0]}${remaining}`);
        setActive(failed[0]);
      } else {
        modal.current?.close();
      }
    }, t.openError);
  }

  function review() {
    if (!folder || !checked.length || !find) return;
    void run(async () => {
      setPlan(undefined);
      const result = await library!.preview({ id: folder.id, names: checked, find, replacement });
      const versions = [];
      const skipped = [...result.skipped];
      for (const item of result.changes) {
        try {
          const xml = await library!.read({ id: folder.id, name: item.name, previewId: result.id });
          versions.push({ name: item.name, token: await prepareTemplateLibraryCopy(xml, item.name, item.fields) });
        } catch (issue) {
          skipped.push({ name: item.name, reason: String(issue).includes('LIBRARY_GEOMETRY') ? 'geometry' : 'invalid' });
        }
      }
      const rejected = await library!.finalize({ id: result.id, versions });
      const finalized = finalizedLibraryPlan(result.changes, skipped, rejected, active);
      setPlan({ id: result.id, changes: finalized.changes, skipped: finalized.skipped });
      if (finalized.active !== active) setActive(finalized.active);
    }, t.batchError);
  }

  function saveCopies() {
    if (!plan) return;
    void run(async () => {
      const result = await library!.save(plan.id);
      if (result) setNotice(`${t.saved}: ${result.count} · ${result.path}`);
    }, t.saveError);
  }

  const activeEntry = folder?.files.find(item => item.name === active);
  const folderName = folder?.path.split(/[\\/]/).filter(Boolean).at(-1) ?? folder?.path;
  const currentChanges = batch ? plan?.changes.find(item => item.name === active) : undefined;
  const close = () => { if (!working.current) modal.current?.close(); };

  return <>
    <button id="btnTemplateLibrary" className="btn btn--ghost btn--icon topbarUtilityButton" type="button" aria-label={t.title} data-tooltip={t.title} onClick={() => setOpen(true)}>
      <img className="iconButton__icon" src="/resourses/Icons/folder_open_24dp.svg" alt="" aria-hidden="true" />
    </button>
    {open && <dialog ref={modal} className="templateVersionsDialog" aria-labelledby="templateLibraryTitle" onClose={() => setOpen(false)}
      onClick={event => { if (event.target === event.currentTarget) close(); }} onCancel={event => { if (working.current) event.preventDefault(); }}>
      <div className="modal__card surface-card appDialogControls templateVersions templateLibrary" aria-busy={busy}>
        <div className="modal__topline"><div className="modal__title" id="templateLibraryTitle">{t.title}</div><ModalCloseButton label={t.close} onClick={close} /></div>
        <div className="templateLibrary__nav">
          <div className="fieldFilter snLengthSelector" role="group" aria-label={t.title}>
            <button className={'fieldFilter__button' + (!batch ? ' fieldFilter__button--active' : '')} type="button" aria-pressed={!batch} disabled={busy} onClick={() => { setBatch(false); setError(''); }}>{t.files}</button>
            <button className={'fieldFilter__button' + (batch ? ' fieldFilter__button--active' : '')} type="button" aria-pressed={batch} aria-controls={folder ? 'templateLibraryReplace' : undefined} disabled={busy} onClick={() => { setBatch(true); setError(''); }}>{t.batch}</button>
          </div>
          <div className="templateLibrary__folder">
            {folder && <span className="templateLibrary__path" title={folder.path}>{folderName}</span>}
            <button className="btn btn--tonal" type="button" disabled={busy} onClick={chooseFolder}>{t.folder}</button>
          </div>
        </div>
        {folder && <>
          <div>
            <div className="templateVersions__toolbar">
              <SearchField value={query} onChange={setQuery} label={t.search} clearLabel={t.clear} />
              <button type="button" className={'btn templateLibrary__filter ' + (filters || model || size ? 'btn--primary' : 'btn--tonal')} aria-label={t.filters} aria-expanded={filters} aria-controls="templateLibraryFilters" onClick={() => setFilters(open => !open)}>
                <img className="iconButton__icon" src="/resourses/Icons/printer/filter_list_24dp.svg" alt="" aria-hidden="true" /><span>{t.filters}</span>
              </button>
            </div>
            <div ref={filtersPanel} id="templateLibraryFilters" className="templateLibrary__reveal" aria-hidden={!filters}>
              <div className="templateLibrary__revealClip">
                <div className="templateLibrary__inputs">
                  <div className="templateLibrary__selectField">
                    <label id="templateLibraryModelLabel" htmlFor="templateLibraryModel">{t.model}</label>
                    <MaterialSelect id="templateLibraryModel" labelId="templateLibraryModelLabel" options={modelOptions} value={model}
                      disabled={!filters || modelOptions.length === 1} onChange={setModel} />
                  </div>
                  <label>{t.size}<input className="input" value={size} onChange={event => setSize(event.target.value)} /></label>
                </div>
              </div>
            </div>
            <div ref={replacePanel} id="templateLibraryReplace" className="templateLibrary__reveal" aria-hidden={!batch}>
              <div className="templateLibrary__revealClip">
                <form className="templateLibrary__inputs" onSubmit={event => { event.preventDefault(); if (batch) review(); }}>
                  <label>{t.find}<input className="input" maxLength={256} value={find} disabled={!batch || busy} onChange={event => { setFind(event.target.value); invalidate(); }} /></label>
                  <label>{t.replace}<input className="input" maxLength={256} value={replacement} disabled={!batch || busy} onChange={event => { setReplacement(event.target.value); invalidate(); }} /></label>
                  <button className="btn btn--tonal" type="submit" disabled={!batch || busy || !checked.length || !find || find === replacement}>{t.review}</button>
                </form>
              </div>
            </div>
          </div>
          <div className="templateVersions__body templateLibrary__body">
            <div className="templateLibrary__files">
              <div className="templateLibrary__paneHeader">
                <label className="templateLibrary__selectAll">
                  <input ref={selectAll} className="appCheckbox" type="checkbox" checked={all} disabled={busy || !selectable.length} onChange={toggleAll} />
                  <span>{t.selectAll}</span><span>({checked.length})</span>
                </label>
              </div>
              <div className="templateLibrary__list" role="group" aria-label={t.files}>
                {!visible.length && <p className="templateLibrary__empty" role="status">{folder.files.length ? t.notFound : t.empty}</p>}
                {visible.map(item => {
                  const selected = active === item.name;
                  const className = 'templateVersions__row templateLibrary__row' + (selected ? ' is-selected' : '');
                  const info = item.unreadable ? t.readError : [item.model, dimension(item) && `${dimension(item)} ${t.mm}`].filter(Boolean).join(' · ');
                  return <label className={className} key={item.name} title={item.name} onClick={event => {
                    setActive(item.name);
                    const checkbox = event.currentTarget.control;
                    if (event.shiftKey && event.target !== checkbox && !busy && !item.unreadable) {
                      // Label activation can forward a click without its modifier keys.
                      event.preventDefault();
                      checkbox?.focus({ preventScroll: true });
                      toggleFile(item.name, true);
                    }
                  }}>
                    <input className="appCheckbox" type="checkbox" aria-label={item.name} checked={marked.has(item.name)} disabled={busy || item.unreadable}
                      onChange={event => toggleFile(item.name, Boolean((event.nativeEvent as MouseEvent).shiftKey))} />
                    <span className="templateLibrary__rowText"><strong>{item.name}</strong><span title={info}>{info}</span></span>
                  </label>;
                })}
              </div>
            </div>
            <div className="templateLibrary__preview">
              <div className="templateLibrary__paneHeader">
                <span>{t.preview}</span>
                <button className="btn btn--text templateLibrary__zoom" type="button" disabled={!currentXml}
                  aria-pressed={enlarged} aria-label={t.enlarge} title={enlarged ? t.fullPage : t.enlarge} onClick={() => setEnlarged(value => !value)}>
                  <img className="iconButton__icon" src={`/resourses/Icons/${enlarged ? 'remove' : 'add'}_24dp.svg`} alt="" aria-hidden="true" />
                </button>
              </div>
              <div className="templateLibrary__previewContent">
                {currentXml ? <TemplatePreview xml={currentXml} name={active} language={language} fit={enlarged ? 'objects' : 'page'} /> :
                  <div className="templateInspection__empty" role="status">{!activeEntry ? t.chooseFile : previewError || activeEntry.unreadable ? t.readError : t.loading}</div>}
                {currentChanges && <table className="templateLibrary__changes"><thead><tr><th scope="col">{t.field}</th><th scope="col">{t.before}</th><th scope="col">{t.after}</th></tr></thead>
                  <tbody>{currentChanges.fields.map((change, index) => <tr key={index}><th scope="row">{change.field}{change.image > 1 && <small>{t.image} {change.image}</small>}</th><td>{change.before || '—'}</td><td>{change.after || '—'}</td></tr>)}</tbody></table>}
              </div>
            </div>
          </div>
          {batch && plan && <div className="templateLibrary__results" role="status">
            {plan.changes.length ? <span>{t.changed}: {plan.changes.length}</span> : !plan.skipped.length && <span>{t.noChanges}</span>}
            {plan.changes.length > 0 && <details className="appDisclosure"><summary>{t.files}</summary><ul>{plan.changes.map(item => <li key={item.name}>
              <button type="button" className="btn btn--text" onClick={() => setActive(item.name)}>{item.name} · {item.fields.length}</button>
            </li>)}</ul></details>}
            {plan.skipped.length > 0 && <details className="appDisclosure"><summary>{t.skipped}: {plan.skipped.length}</summary><ul>{plan.skipped.map(item => <li key={item.name}>{item.name} · {item.reason === 'invalid' ? t.readError : t[item.reason]}</li>)}</ul></details>}
          </div>}
        </>}
        {!folder && <div className="templateInspection__empty" role="status">{busy ? t.loading : t.pickFolder}</div>}
        {error && <div className="templateVersions__error" role="alert">{error}</div>}
        {batch && notice && <div className="templateLibrary__notice" role="status">{notice}</div>}
        {folder && <div className="modal__actions">
          {batch ? <button className="btn btn--primary" type="button" disabled={busy || !plan?.changes.length} onClick={saveCopies}>{t.save}</button> :
            <button className="btn btn--primary" type="button" disabled={busy || !checked.length} onClick={openSelected}>{t.open}{checked.length > 1 ? ` (${checked.length})` : ''}</button>}
        </div>}
      </div>
    </dialog>}
  </>;
}
