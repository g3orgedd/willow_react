import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ModalCloseButton } from './ModalCloseButton';
import { PrinterIcon } from './PrinterIcon';
import { PrinterButton } from './PrinterButton';
import { clearPrinterOperations, formatPrinterError, listPrinterOperations, printerWebUrl, savePrinterProfiles, validPrinterEndpoint, type PrinterEndpoint, type PrinterProfile } from '../utils/printerWorkspace';
import './PrinterWorkspaceTools.css';

export function PrinterWorkspaceTools({ mode, endpoint, profiles, russian, onProfiles, onSelect, onClose }: {
  mode: 'profiles' | 'activity'; endpoint: PrinterEndpoint; profiles: PrinterProfile[]; russian: boolean;
  onProfiles: (profiles: PrinterProfile[]) => void; onSelect: (profile: PrinterProfile) => void; onClose: () => void;
}) {
  const [entries, setEntries] = useState(listPrinterOperations);
  const [editing, setEditing] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState({ name: '', host: endpoint.host, port: String(endpoint.port) });
  const [error, setError] = useState('');
  const sheet = useRef<HTMLElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const editorOpener = useRef<HTMLElement | null>(null);
  const restoreEditorFocus = useRef(false);
  const t = russian ? { profiles: 'Принтеры', activity: 'Журнал', close: 'Закрыть', name: 'Название', host: 'IP-адрес', port: 'Порт', save: 'Сохранить', add: 'Добавить', cancel: 'Отмена', delete: 'Удалить', edit: 'Изменить', empty: 'Нет сохранённых принтеров', noActivity: 'Нет операций', clear: 'Очистить', details: 'Подробности', storage: 'Не удалось сохранить. Проверьте свободное место.', invalid: 'Проверьте название, IP-адрес и порт.', status: { success: 'Готово', error: 'Ошибка', cancel: 'Отменено' }, actions: { read: 'Чтение настроек', apply: 'Применение настроек', list: 'Список шаблонов', upload: 'Отправка', download: 'Получение', delete: 'Удаление', backup: 'Резервная копия', restore: 'Восстановление' } }
    : { profiles: 'Printers', activity: 'Activity', close: 'Close', name: 'Name', host: 'IP address', port: 'Port', save: 'Save', add: 'Add', cancel: 'Cancel', delete: 'Delete', edit: 'Edit', empty: 'No saved printers', noActivity: 'No operations', clear: 'Clear', details: 'Details', storage: 'Could not save. Check available storage.', invalid: 'Check the name, IP address and port.', status: { success: 'Done', error: 'Failed', cancel: 'Cancelled' }, actions: { read: 'Read settings', apply: 'Apply settings', list: 'Template directory', upload: 'Upload', download: 'Download', delete: 'Delete', backup: 'Backup', restore: 'Restore' } };
  useEffect(() => { const focused = document.activeElement as HTMLElement | null; sheet.current?.querySelector<HTMLButtonElement>('button')?.focus(); return () => focused?.focus({ preventScroll: true }); }, []);
  useEffect(() => { const update = () => setEntries(listPrinterOperations()); window.addEventListener('glyph:printer-activity-changed', update); return () => window.removeEventListener('glyph:printer-activity-changed', update); }, []);
  useLayoutEffect(() => {
    if (editor.current) editor.current.inert = !editorOpen;
    if (editorOpen) nameInput.current?.focus({ preventScroll: true });
    else if (restoreEditorFocus.current) {
      restoreEditorFocus.current = false;
      const button = editorOpener.current?.isConnected ? editorOpener.current : sheet.current?.querySelector<HTMLButtonElement>('.printerTools__primary');
      button?.focus({ preventScroll: true });
    }
  }, [editorOpen, editing]);
  function save(next: PrinterProfile[]) { if (!savePrinterProfiles(next)) { setError(t.storage); return false; } onProfiles(next); setError(''); return true; }
  function reset() { restoreEditorFocus.current = true; setEditorOpen(false); setEditing(''); setError(''); }
  function add(opener: HTMLButtonElement) {
    editorOpener.current = opener; setEditing(''); setDraft({ name: '', host: endpoint.host, port: String(endpoint.port) }); setError(''); setEditorOpen(true);
  }
  function edit(profile: PrinterProfile, opener: HTMLButtonElement) {
    if (editorOpen && editing === profile.id) { reset(); return; }
    editorOpener.current = opener; setEditing(profile.id); setDraft({ name: profile.name, host: profile.host, port: String(profile.port) }); setError(''); setEditorOpen(true);
  }
  return <div className="printerTools__backdrop" onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={sheet} id={mode === 'profiles' ? 'printerProfilesDialog' : undefined} className="modal__card surface-card appDialogControls printerTools" role="alertdialog" aria-modal="true" aria-label={t[mode]} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (mode === 'profiles' && editorOpen) reset(); else onClose(); } }}>
      <header className="modal__topline"><h3 className="modal__title">{t[mode]}</h3><ModalCloseButton label={t.close} onClick={onClose} /></header>
      {mode === 'profiles' ? <>
        <div className="printerTools__list printerTools__profiles">{!profiles.length && <p className="printerConfig__muted">{t.empty}</p>}{profiles.map(profile => <div className={'printerTools__profile' + (profile.host === endpoint.host && profile.port === endpoint.port ? ' is-current' : '')} key={profile.id}>
          <button className="printerTools__choose" type="button" aria-current={profile.host === endpoint.host && profile.port === endpoint.port ? 'true' : undefined} onClick={() => onSelect(profile)}><PrinterIcon name="printer" /><span><strong>{profile.name}</strong><small><span>{profile.host}</span><span>:{profile.port}</span></small></span></button>
          <div className="printerTools__profileActions">
            <button className="btn btn--text btn--icon" type="button" aria-label={`${t.edit}: ${profile.name}`} title={`${t.edit}: ${profile.name}`} aria-expanded={editorOpen && editing === profile.id} aria-controls="printerProfileEditor" onClick={event => edit(profile, event.currentTarget)}><PrinterIcon name="edit" /></button>
            <button className="btn btn--text btn--icon btn--danger" type="button" aria-label={`${t.delete}: ${profile.name}`} title={`${t.delete}: ${profile.name}`} onClick={() => { if (save(profiles.filter(item => item.id !== profile.id)) && editing === profile.id) reset(); }}><PrinterIcon name="delete" /></button>
          </div>
        </div>)}</div>
        <div ref={editor} id="printerProfileEditor" className={'printerTools__editor' + (editorOpen ? ' is-open' : '')} aria-hidden={!editorOpen}>
        <div className="printerTools__editorBody"><form id="printerProfileForm" className="printerTools__form" onSubmit={event => {
          event.preventDefault(); const next = { host: draft.host.trim(), port: Number(draft.port) };
          if (!editorOpen) return;
          if (!draft.name.trim() || draft.name.trim().length > 80 || !/^\d+$/.test(draft.port) || !validPrinterEndpoint(next) || (!editing && profiles.length >= 40)) { setError(t.invalid); return; }
          const profile = { ...next, name: draft.name.trim(), id: editing || crypto.randomUUID(), webUrl: printerWebUrl(next.host) };
          const updated = editing ? profiles.map(item => item.id === editing ? profile : item) : [...profiles, profile];
          if (save(updated)) reset();
        }}>
          <label className="printerTools__name">{t.name}<input ref={nameInput} className="input" value={draft.name} maxLength={80} required onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
          <label>{t.host}<input className="input" value={draft.host} spellCheck={false} required onChange={event => setDraft({ ...draft, host: event.target.value })} /></label>
          <label>{t.port}<input className="input" inputMode="numeric" value={draft.port} required onChange={event => setDraft({ ...draft, port: event.target.value })} /></label>
        </form></div></div>
        <div className="modal__actions printerTools__editorActions">
          {editorOpen && <button className="btn btn--text printerTools__cancel" type="button" onClick={reset}>{t.cancel}</button>}
          <PrinterButton className={'btn btn--primary printerTools__primary' + (!editorOpen ? ' printerTools__add' : '')} type={editorOpen ? 'submit' : 'button'} form={editorOpen ? 'printerProfileForm' : undefined} disabled={!editorOpen && profiles.length >= 40} aria-expanded={editorOpen} aria-controls="printerProfileEditor" onClick={event => { if (!editorOpen) { event.preventDefault(); add(event.currentTarget); } }}>{editorOpen && editing ? t.save : t.add}</PrinterButton>
        </div>
      </> : <>
        <div className="printerTools__list">{!entries.length && <p className="printerConfig__muted">{t.noActivity}</p>}{[...entries].reverse().map(entry => <article key={entry.id} className="printerTools__entry">
          <div><strong>{t.actions[entry.action]}{entry.name ? ' · ' + entry.name : ''}</strong><span className={entry.status === 'error' ? 'printerConfig__fieldError' : 'printerConfig__muted'}>{t.status[entry.status]}</span></div>
          <small>{new Date(entry.at).toLocaleString(russian ? 'ru-RU' : 'en-GB')} · {entry.endpoint.host}:{entry.endpoint.port}</small>
          {entry.status === 'error' && entry.detail && <p>{formatPrinterError(entry.detail, russian)}</p>}
          {entry.detail && <details className="printerConfig__technical appDisclosure"><summary>{t.details}</summary><pre>{entry.detail}</pre></details>}
        </article>)}</div>
        <div className="modal__actions"><button className="btn btn--tonal" type="button" disabled={!entries.length} onClick={clearPrinterOperations}>{t.clear}</button></div>
      </>}
      {error && <p className="printerConfig__fieldError" role="alert">{error}</p>}
    </section>
  </div>;
}
