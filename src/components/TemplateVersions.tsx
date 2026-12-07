import { useEffect, useMemo, useRef, useState } from 'react';
import { ModalCloseButton } from './ModalCloseButton';
import { PrinterIcon } from './PrinterIcon';
import { PrinterPreviewTransition } from './PrinterPreviewTransition';
import { SearchField } from './SearchField';
import { TemplatePreview, TemplateComparison } from './TemplateInspection';
import { getTemplateVersion, listTemplateVersions, recordTemplateVersion, removeTemplateVersion, renameTemplateVersion, versionError, type TemplateVersion } from '../utils/templateVersions';
import { versionsView } from '../utils/workspaceRules';
import './PrinterJobsPanel.css';
import './TemplateVersions.css';

type VersionPreview = { id: string; xml: string } | { id: string; error: string; detail: string };

export function TemplateVersions() {
  const [open, setOpen] = useState(false);
  const [records, setRecords] = useState<TemplateVersion[]>([]);
  const [selected, setSelected] = useState('');
  const [loadedPreview, setLoadedPreview] = useState<VersionPreview>();
  const [renameDraft, setRenameDraft] = useState<{ id: string; label: string }>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState('');
  const [comparison, setComparison] = useState<{ xml: string; name: string }>();
  const [removing, setRemoving] = useState(false);
  const [language, setLanguage] = useState(document.documentElement.lang);
  const dialog = useRef<HTMLDialogElement>(null);
  const renameInput = useRef<HTMLInputElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const returnRenameFocus = useRef<string>();
  const requestId = useRef(0);
  const ru = language === 'ru';
  const title = ru ? 'Версии шаблонов' : 'Template versions';
  const buttonLabel = ru ? 'Версии' : 'Versions';
  const previewLabel = ru ? 'Предпросмотр' : 'Preview';
  const compareLabel = ru ? 'Сравнить с текущим' : 'Compare with current';
  const versionView = versionsView(records, query, selected, renameDraft);
  const record = versionView.record;
  const preview = loadedPreview?.id === selected ? loadedPreview : undefined;
  const xml = record && preview && 'xml' in preview ? preview.xml : '';
  const comparing = Boolean(comparison && xml);
  const renaming = renameDraft?.id === selected;
  const renameLabel = ru ? 'Переименовать' : 'Rename';
  const saveLabel = ru ? 'Сохранить имя' : 'Save name';
  const cancelLabel = ru ? 'Отмена' : 'Cancel';
  const tabs = window.getPrinterTemplateTabs?.() ?? [];
  const active = tabs.find(tab => tab.active && tab.hasDocument);
  const reason = (value: TemplateVersion['reason']) => ({ manual: ru ? 'Снимок' : 'Snapshot', send: ru ? 'Перед отправкой' : 'Before sending', replace: ru ? 'Перед заменой' : 'Before replacing' })[value];
  async function run(action: () => Promise<void>) {
    if (busy) return; setBusy(true); setError(''); setDetail('');
    try { await action(); }
    catch (issue) { setError(versionError(issue, ru)); setDetail(issue instanceof Error ? issue.message : String(issue)); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    const observer = new MutationObserver(() => setLanguage(document.documentElement.lang));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener('glyph:open-template-versions', show);
    return () => window.removeEventListener('glyph:open-template-versions', show);
  }, []);
  useEffect(() => {
    if (!open) return;
    dialog.current?.showModal();
    void run(async () => setRecords(await listTemplateVersions()));
    const update = () => { void listTemplateVersions().then(setRecords).catch(issue => { setError(versionError(issue, ru)); }); };
    window.addEventListener('glyph:template-versions-changed', update);
    return () => { window.removeEventListener('glyph:template-versions-changed', update); requestId.current++; };
  }, [open]);
  useEffect(() => {
    const id = ++requestId.current;
    setLoadedPreview(undefined); setComparison(undefined); setRemoving(false); setRenameDraft(undefined);
    if (!selected || !open) return;
    void getTemplateVersion(selected).then(result => {
      if (requestId.current === id) setLoadedPreview({ id: selected, xml: result.xml });
    }).catch(issue => {
      if (requestId.current === id) setLoadedPreview({ id: selected, error: versionError(issue, ru), detail: String(issue) });
    });
  }, [selected, open]);
  useEffect(() => {
    if (renaming) {
      renameInput.current?.scrollIntoView({ block: 'nearest' });
      renameInput.current?.focus({ preventScroll: true });
      renameInput.current?.select();
    } else if (returnRenameFocus.current) {
      if (returnRenameFocus.current === selected) renameButton.current?.focus({ preventScroll: true });
      returnRenameFocus.current = undefined;
    }
  }, [renaming, selected]);
  function finishRename(id: string) {
    returnRenameFocus.current = id;
    setRenameDraft(draft => draft?.id === id ? undefined : draft);
  }
  function saveRename() {
    if (!versionView.canRename || !renameDraft) return;
    void run(async () => {
      await renameTemplateVersion(renameDraft.id, renameDraft.label);
      finishRename(renameDraft.id);
    });
  }
  function close() { if (!busy) { dialog.current?.close(); setOpen(false); } }
  async function saveSnapshot() {
    await run(async () => {
      if (!active || !window.captureTemplateTabForHistory) throw new Error('No template.');
      const data = window.captureTemplateTabForHistory(active.id);
      const saved = await recordTemplateVersion({ ...data, reason: 'manual' });
      setRecords(await listTemplateVersions()); setSelected(saved.id);
    });
  }
  const visible = versionView.visible;
  const previewView = useMemo(() => {
    if (!record) return <div className="printerJobs__previewEmpty" role="status"><PrinterIcon name="file" /><span>{ru ? 'Выберите версию' : 'Select a version'}</span></div>;
    if (preview && 'error' in preview) return <div className="printerJobs__previewEmpty printerJobs__previewError" role="alert">
      <span className="templateVersions__error">{preview.error}</span>
      <details className="appDisclosure"><summary>{ru ? 'Подробности' : 'Details'}</summary>{preview.detail}</details>
    </div>;
    if (!xml) return <div className="printerJobs__previewEmpty" role="status">{ru ? 'Загрузка…' : 'Loading…'}</div>;
    return comparison
      ? <TemplateComparison key={record.id + '/comparison'} leftXml={xml} rightXml={comparison.xml} leftName={record.name} rightName={comparison.name} language={ru ? 'ru' : 'en'} />
      : <TemplatePreview key={record.id} xml={xml} name={record.name} language={ru ? 'ru' : 'en'} />;
  }, [record, xml, preview, comparison, ru]);
  return <>
    <button id="btnTemplateVersions" className="btn btn--ghost btn--icon topbarUtilityButton" type="button" aria-label={buttonLabel} data-tooltip={buttonLabel} onClick={() => setOpen(true)}>
      <img className="iconButton__icon" src="/resourses/Icons/history_24dp.svg" alt="" aria-hidden="true" />
    </button>
    {open && <dialog ref={dialog} className="templateVersionsDialog" aria-labelledby="templateVersionsTitle" onCancel={event => {
      if (busy || renaming) event.preventDefault();
      if (!busy && renaming) finishRename(selected);
    }} onClose={() => setOpen(false)} onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className="modal__card surface-card appDialogControls templateVersions templateVersions--history" aria-busy={busy}>
        <div className="modal__topline"><h2 className="modal__title" id="templateVersionsTitle">{title}</h2><ModalCloseButton label={ru ? 'Закрыть' : 'Close'} onClick={close} /></div>
        <div className="templateVersions__toolbar">
          <SearchField value={query} onChange={setQuery} label={ru ? 'Найти версию…' : 'Find version…'} clearLabel={ru ? 'Очистить поиск' : 'Clear search'} />
          <button className="btn btn--tonal" type="button" disabled={busy || !active} onClick={() => void saveSnapshot()}><PrinterIcon name="save" />{ru ? 'Сохранить версию' : 'Save version'}</button>
        </div>
        {error && <div role="alert" className="templateVersions__error">{error}<details className="appDisclosure"><summary>{ru ? 'Подробности' : 'Details'}</summary>{detail}</details></div>}
        <div className="printerJobs__content templateVersions__workspace">
          <div className="printerJobs__table templateVersions__list">
            <table aria-label={title}>
              <thead><tr><th scope="col">{ru ? 'Имя версии' : 'Version name'}</th><th scope="col">{ru ? 'Дата' : 'Date'}</th></tr></thead>
              <tbody>
            {visible.map(item => {
              const current = selected === item.id;
              const draft = current && renameDraft?.id === item.id ? renameDraft : undefined;
              const name = item.label || item.name;
              const metadata = item.label ? `${item.name} · ${reason(item.reason)}` : reason(item.reason);
              const date = new Date(item.createdAt).toLocaleString(ru ? 'ru-RU' : 'en-GB');
              const endpoint = item.endpoint && `${item.endpoint.host}:${item.endpoint.port}`;
              return <tr className={current ? 'is-selected' : undefined} key={item.id} onClick={() => { if (!busy) setSelected(item.id); }}>
                {draft ? <td colSpan={2} className="templateVersions__renameCell">
                  <form className="templateVersions__rename" onSubmit={event => { event.preventDefault(); saveRename(); }}>
                    <input ref={renameInput} className="input" aria-label={ru ? 'Имя версии' : 'Version name'} placeholder={item.name} maxLength={100} value={draft.label} disabled={busy}
                      onChange={event => setRenameDraft({ id: item.id, label: event.target.value })} />
                    <button className="btn btn--tonal" type="submit" aria-label={saveLabel} data-tooltip={saveLabel} disabled={busy || draft.label === (item.label ?? '')}>
                      <img className="iconButton__icon" src="/resourses/Icons/check_24dp.svg" alt="" aria-hidden="true" />
                    </button>
                    <button className="btn btn--tonal" type="button" aria-label={cancelLabel} data-tooltip={cancelLabel} disabled={busy} onClick={() => finishRename(item.id)}>
                      <img className="iconButton__icon" src="/resourses/Icons/close_24dp.svg" alt="" aria-hidden="true" />
                    </button>
                  </form>
                  <div className="templateVersions__renameMeta"><span title={metadata}>{metadata}</span><time dateTime={item.createdAt}>{date}</time></div>
                </td> : <>
                  <td>
                    <button type="button" className="templateVersions__row" aria-pressed={current} title={name} disabled={busy}>
                      <PrinterIcon name="file" />
                      <span className="templateVersions__rowText"><strong>{name}</strong><small title={metadata}>{metadata}</small></span>
                    </button>
                  </td>
                  <td className="templateVersions__date"><time dateTime={item.createdAt}>{date}</time>{endpoint && <small title={endpoint}>{endpoint}</small>}</td>
                </>}
              </tr>;
            })}
              </tbody>
            </table>
            {!visible.length && <p className="templateVersions__empty">{records.length ? ru ? 'Версии не найдены' : 'No matching versions' : ru ? 'Нет сохранённых версий' : 'No saved versions'}</p>}
          </div>
          <aside className="printerJobs__preview templateVersions__preview" aria-label={previewLabel} aria-busy={Boolean(record && !preview)}>
            <div className="printerJobs__previewHeader">
              <span>{comparing ? ru ? 'Сравнение' : 'Comparison' : previewLabel}</span>
              <div className="printerJobs__previewActions">
                {comparing ? <button className="btn btn--text" type="button" onClick={() => setComparison(undefined)}>{previewLabel}</button> :
                  <button className="btn btn--text" type="button" aria-label={compareLabel} data-tooltip={compareLabel} disabled={busy || !xml || !active}
                    onClick={() => void run(async () => { if (active && window.captureTemplateTabForHistory) setComparison(window.captureTemplateTabForHistory(active.id)); })}>{ru ? 'Сравнить' : 'Compare'}</button>}
              </div>
            </div>
            <div className="printerJobs__previewViewport" tabIndex={comparing ? 0 : undefined}><PrinterPreviewTransition view={previewView} /></div>
          </aside>
        </div>
        <div className="modal__actions printerJobs__receive">
          {removing ? <>
            <span>{ru ? 'Удалить эту версию?' : 'Delete this version?'}</span>
            <button className="btn btn--text" type="button" disabled={busy} onClick={() => setRemoving(false)}>{cancelLabel}</button>
            <button className="btn btn--tonal btn--danger" type="button" disabled={busy} onClick={() => void run(async () => { await removeTemplateVersion(selected); setRecords(await listTemplateVersions()); setSelected(''); setRemoving(false); })}><PrinterIcon name="delete" />{ru ? 'Удалить' : 'Delete'}</button>
          </> : <>
            <span className="printerJobs__selectionSummary" title={record?.label || record?.name}>
              {record && <span>{record.label || record.name}</span>}
              <small>{ru ? `Показано ${visible.length} из ${records.length}` : `Showing ${visible.length} of ${records.length}`}</small>
            </span>
            <button ref={renameButton} className="btn btn--tonal btn--icon templateVersions__edit" type="button" aria-label={renameLabel} data-tooltip={renameLabel}
              disabled={busy || renaming || !record || !visible.includes(record)}
              onClick={() => { if (record) setRenameDraft({ id: record.id, label: record.label ?? '' }); }}><PrinterIcon name="editConnection" /></button>
            <button className="btn btn--tonal" type="button" disabled={busy || !xml} onClick={() => void run(async () => { if (!window.openXmlInNewTemplateTab?.(xml, record?.name ?? 'template.ciff')) throw new Error('Could not open version.'); close(); })}><PrinterIcon name="open" />{ru ? 'Открыть' : 'Open'}</button>
            <button className="btn btn--tonal btn--danger" type="button" disabled={busy || !record} onClick={() => setRemoving(true)}><PrinterIcon name="delete" />{ru ? 'Удалить' : 'Delete'}</button>
          </>}
        </div>
      </div>
    </dialog>}
  </>;
}
