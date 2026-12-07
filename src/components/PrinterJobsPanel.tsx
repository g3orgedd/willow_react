import { jobsPresentation } from '../utils/workspacePresentation';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import './PrinterJobsPanel.css';
import { SearchField } from './SearchField';
import { PrinterIcon } from './PrinterIcon';
import { createPrinterArchive, parsePrinterArchive, sha256, validArchiveJobName, type PrinterArchive, type ArchiveFile } from '../utils/printerArchive';
import { parsePrinterConfiguration } from '../utils/printerConfig';
import { recordTemplateVersion } from '../utils/templateVersions';
import { TemplatePreview, TemplateComparison } from './TemplateInspection';
import { decodeTemplateBytes, inspectionIssueText, validateTemplateForUpload } from '../utils/templateInspection';
import { formatPrinterError } from '../utils/printerWorkspace';
import { PrinterPreviewTransition } from './PrinterPreviewTransition';
import { PrinterTemplateCheckPopover } from './PrinterTemplateCheckPopover';
import { ModalCloseButton } from './ModalCloseButton';
import { applySelection, jobsView, retainSelection, selectedItems, selectionPlan } from '../utils/workspaceRules';

const words = {
  ru: {
    title: 'Шаблоны на принтере', read: 'Нажмите «Обновить список», чтобы получить шаблоны принтера.',
    empty: 'На принтере нет шаблонов CIFF.', search: 'Найти шаблон…', name: 'Имя шаблона', size: 'Размер',
    clearSearch: 'Очистить поиск', sendToPrinter: 'Отправить на принтер', shown: 'Показано', of: 'из',
    activeTemplate: 'Текущий шаблон', otherTemplates: 'Другие открытые шаблоны', unsaved: 'Есть несохранённые изменения',
    uploadFile: 'Отправить', uploadFileHint: 'Отправить файл CIFF с диска', current: 'Отправить текущий шаблон', filename: 'Имя на принтере',
    open: 'Открыть', save: 'Сохранить', select: 'Выберите шаблон в списке.',
    openHint: 'Открыть в Glyph', saveHint: 'Сохранить на компьютер', deleteHint: 'Удалить с принтера',
    reading: 'Получение списка шаблонов…', receiving: 'Получение шаблона…', sending: 'Отправка и проверка шаблона…',
    received: 'Шаблон открыт в новой вкладке.',
    sentNormalized: 'Принтер пересохранил служебные данные CIFF.',
    saved: 'Файл передан для сохранения на компьютер.', count: 'Шаблонов', noMatches: 'Шаблоны не найдены.',
    replaceTitle: 'Заменить шаблон на принтере?', replaceText: 'На принтере уже есть файл с таким именем. Его содержимое будет заменено.',
    compare: 'Отличия', compareTitle: 'Сравнение', compareStored: 'На принтере', compareOutgoing: 'Новый шаблон', compareChanged: 'Файл на принтере изменился.', close: 'Закрыть',
    cancel: 'Отмена', replace: 'Заменить', invalid: 'Выберите файл .ciff размером до 8 МиБ.',
    invalidName: 'Введите имя .ciff без пути и специальных символов.', openFailed: 'Не удалось открыть шаблон в редакторе.',
    noTemplate: 'Сначала откройте или создайте шаблон.', refreshFailed: 'Не удалось обновить список. Нажмите «Обновить список».',
    delete: 'Удалить', deleteTitle: 'Удалить шаблон с принтера?',
    deleteText: 'Этот файл будет удалён из памяти принтера. Копии на компьютере и открытые вкладки Glyph сохранятся.',
    deleting: 'Удаление и проверка списка шаблонов…', deleted: 'Шаблон удалён с принтера; список обновлён.',
    selectAll: 'Выбрать все найденные шаблоны', selectFile: 'Выбрать шаблон', selectedCount: 'Выбрано',
    deleteManyTitle: 'Удалить выбранные шаблоны с принтера?',
    deleteManyText: 'Перечисленные файлы будут удалены из памяти принтера. Копии на компьютере и открытые вкладки Glyph сохранятся.',
    deletedCount: 'Удалено', stopped: 'Удаление остановлено. Остальные выбранные файлы не обрабатывались.',
    more: 'Дополнительно', backup: 'Создать копию', restore: 'Восстановить из копии', restoreTitle: 'Восстановить', settings: 'Настройки',
    archiveError: 'Не удалось открыть архив.', archiveLarge: 'Выберите архив размером до 129 МиБ.',
    stop: 'Остановить', skipped: 'Пропустить', done: 'Готово', cancelled: 'Остановлено', results: 'Результаты',
    backingUp: 'Создание копии…', restoring: 'Открытие копии…', stored: 'Архив передан для сохранения.',
    uploading: 'Отправка', downloading: 'Получение', invalidBatch: 'Выберите до 1000 файлов CIFF, суммарно до 128 МиБ.',
  },
  en: {
    title: 'Printer templates', read: 'Press Refresh list to retrieve the template directory.',
    empty: 'No CIFF templates on this printer.', search: 'Find template…', name: 'Template name', size: 'Size',
    clearSearch: 'Clear search', sendToPrinter: 'Send to printer', shown: 'Shown', of: 'of',
    activeTemplate: 'Current template', otherTemplates: 'Other open templates', unsaved: 'Unsaved changes',
    uploadFile: 'Send', uploadFileHint: 'Send a CIFF file from disk', current: 'Send current template', filename: 'Filename on printer',
    open: 'Open', save: 'Save', select: 'Select a template from the list.',
    openHint: 'Open in Glyph', saveHint: 'Save to computer', deleteHint: 'Delete from printer',
    reading: 'Reading template directory…', receiving: 'Receiving template…', sending: 'Sending and verifying template…',
    received: 'Template opened in a new tab.',
    sentNormalized: 'The printer reserialized CIFF metadata.',
    saved: 'File handed off for saving to this computer.', count: 'Templates', noMatches: 'No matching templates.',
    replaceTitle: 'Replace template on printer?', replaceText: 'A file with this name already exists on the printer. Its contents will be replaced.',
    compare: 'Differences', compareTitle: 'Comparison', compareStored: 'On printer', compareOutgoing: 'New template', compareChanged: 'The file on the printer has changed.', close: 'Close',
    cancel: 'Cancel', replace: 'Replace', invalid: 'Choose a .ciff file up to 8 MiB.',
    invalidName: 'Enter a .ciff filename without a path or special characters.', openFailed: 'Could not open the template in the editor.',
    noTemplate: 'Open or create a template first.', refreshFailed: 'Could not refresh the directory. Press Refresh list.',
    delete: 'Delete', deleteTitle: 'Delete template from printer?',
    deleteText: 'This file will be removed from printer memory. Local copies and open Glyph tabs will be kept.',
    deleting: 'Deleting and verifying the template directory…', deleted: 'Template deleted from printer; directory refreshed.',
    selectAll: 'Select all matching templates', selectFile: 'Select template', selectedCount: 'Selected',
    deleteManyTitle: 'Delete selected templates from printer?',
    deleteManyText: 'The listed files will be removed from printer memory. Local copies and open Glyph tabs will be kept.',
    deletedCount: 'Deleted', stopped: 'Deletion stopped. The remaining selected files were not processed.',
    more: 'More actions', backup: 'Create backup', restore: 'Restore backup', restoreTitle: 'Restore', settings: 'Settings',
    archiveError: 'Could not open the archive.', archiveLarge: 'Choose an archive up to 129 MiB.',
    stop: 'Stop', skipped: 'Skip', done: 'Done', cancelled: 'Stopped', results: 'Results',
    backingUp: 'Creating backup…', restoring: 'Opening backup…', stored: 'Archive handed off for saving.',
    uploading: 'Sending', downloading: 'Receiving', invalidBatch: 'Choose up to 1000 CIFF files, totalling up to 128 MiB.',
  },
};
export type PrinterJob = { name: string; size: number | null };
const EMPTY_JOBS: PrinterJob[] = [];
type Props = {
  endpoint: { host: string; port: number }; valid: boolean; refreshKey: number;
  hidden: boolean; jobs?: PrinterJob[]; onJobsChange: (jobs: PrinterJob[]) => void;
  onBusyChange: (busy: boolean) => void; onOpened: () => void;
  onReadingChange?: (reading: boolean) => void;
};
type Upload = { name: string; data: Uint8Array; expectedSha256?: string };
type UploadQueue = { items: Upload[]; index: number; allowSkip: boolean; configuration?: string };
type Batch = { completed: number; total: number; name: string; kind: 'uploading' | 'downloading'; stopped: boolean };

function PrinterConflictComparison({ upload, endpoint: { host, port }, russian, onClose }: { upload: Upload; endpoint: Props['endpoint']; russian: boolean; onClose: () => void }) {
  const t = russian ? words.ru : words.en;
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [result, setResult] = useState<{ xml: string; changed: boolean } | { error: string }>();
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const current = await window.glyphPrinter!.downloadJob({ host, port, name: upload.name });
        const changed = Boolean(upload.expectedSha256 && await sha256(current.data) !== upload.expectedSha256);
        if (active) setResult({ xml: current.text, changed });
      } catch (issue) {
        if (active) setResult({ error: issue instanceof Error ? issue.message : String(issue) });
      }
    })();
    return () => { active = false; };
  }, [host, port, upload]);
  return <dialog ref={dialog} className="templateDifferencesDialog printerJobs__conflictComparison" aria-labelledby={titleId} onKeyDown={event => event.stopPropagation()}
    onCancel={event => event.stopPropagation()} onClose={event => { event.stopPropagation(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
    <div className="modal__card surface-card appDialogControls templateDifferences">
      <div className="modal__header">
        <div className="modal__topline"><h3 id={titleId} className="modal__title">{t.compareTitle}</h3><ModalCloseButton label={t.close} onClick={() => dialog.current?.close()} /></div>
        <p className="modal__subtitle">{upload.name}</p>
      </div>
      {!result ? <p role="status">{t.receiving}</p> : 'error' in result ? <p role="alert" className="printerConfig__fieldError">{formatPrinterError(result.error, russian)}</p> : <>
        {result.changed && <p role="status" className="printerConfig__fieldError">{t.compareChanged}</p>}
        <TemplateComparison leftXml={result.xml} rightXml={decodeTemplateBytes(upload.data)} leftName={t.compareStored} rightName={t.compareOutgoing} language={russian ? 'ru' : 'en'} inlineTable />
      </>}
    </div>
  </dialog>;
}

export function PrinterJobsPanel({ endpoint, valid, refreshKey, hidden, jobs: loadedJobs, onJobsChange, onBusyChange, onOpened, onReadingChange }: Props) {
  const t = document.documentElement.lang === 'ru' ? words.ru : words.en;
  const bridge = window.glyphPrinter!;
  const jobs = loadedJobs ?? EMPTY_JOBS;
  const loaded = loadedJobs !== undefined;
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const selectionAnchor = useRef<string | null>(null);
  const selected = selectedNames.length === 1 ? selectedNames[0] : '';
  const setSelected = (name: string) => { selectionAnchor.current = name || null; setSelectedNames(name ? [name] : []); };
  const [query, setQuery] = useState('');
  const [openTemplates, setOpenTemplates] = useState(() => window.getPrinterTemplateTabs?.() ?? []);
  const [templatesMenuOpen, setTemplatesMenuOpen] = useState(false);
  const sendActions = useRef<HTMLDivElement>(null);
  const templatesTrigger = useRef<HTMLButtonElement>(null);
  const templatesMenu = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<keyof typeof words.en | ''>('');
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<Upload>();
  const [reviewingConflict, setReviewingConflict] = useState<Upload>();
  const compareTrigger = useRef<HTMLButtonElement>(null);
  const [deleteNames, setDeleteNames] = useState<string[]>([]);
  const [deleteProgress, setDeleteProgress] = useState({ completed: 0, total: 0 });
  const [batch, setBatch] = useState<Batch>();
  const [expiredBatch, setExpiredBatch] = useState<Batch>();
  const [outcomes, setOutcomes] = useState<{ name: string; result: string }[]>([]);
  const archiveInput = useRef<HTMLInputElement>(null);
  const [archive, setArchive] = useState<PrinterArchive>();
  const [archiveNames, setArchiveNames] = useState<string[]>([]);
  const [restoreSettings, setRestoreSettings] = useState(false);
  const cancelled = useRef(false);
  const uploadQueue = useRef<UploadQueue>();
  const input = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const operation = useRef(false);
  const lastRefresh = useRef(refreshKey);
  const [preview, setPreview] = useState<{ name: string; xml: string; key: string }>();
  const [previewError, setPreviewError] = useState('');
  const [comparison, setComparison] = useState<{ name: string; xml: string }>();
  const [checked, setChecked] = useState<{ name: string; xml: string; tabId?: string }>();
  const [checkOpen, setCheckOpen] = useState(false);
  const checkTrigger = useRef<HTMLButtonElement>(null);
  const previewCache = useRef(new Map<string, { xml: string; error?: string }>());
  const previewPending = useRef('');
  const previewEpoch = useRef(0);
  const previewMounted = useRef(true);
  const [previewRevision, setPreviewRevision] = useState(0);
  const previewKey = `${endpoint.host}:${endpoint.port}/${selected}`;
  const latestPreviewKey = useRef(previewKey);
  latestPreviewKey.current = previewKey;
  const previewVisible = useRef(!hidden);
  previewVisible.current = !hidden;
  const ru = t === words.ru;
  useEffect(() => {
    if (!batch || (!batch.stopped && batch.completed < batch.total)) return;
    const timeout = window.setTimeout(() => setExpiredBatch(batch), 5000);
    return () => window.clearTimeout(timeout);
  }, [batch]);
  useEffect(() => { previewMounted.current = true; return () => { previewMounted.current = false; }; }, []);
  useEffect(() => { setPreview(undefined); setComparison(undefined); setPreviewError(''); }, [previewKey]);
  useEffect(() => {
    if (hidden || !valid || !selected || busy || conflict || deleteNames.length || archive) return;
    const cached = previewCache.current.get(previewKey);
    if (cached !== undefined) {
      if (preview?.key !== previewKey) setPreview({ key: previewKey, name: selected, xml: cached.xml });
      setPreviewError(cached.error ?? ''); return;
    }
    if (previewPending.current) return;
    const timer = setTimeout(() => {
      if (operation.current) return;
      const epoch = previewEpoch.current;
      previewPending.current = previewKey;
      void bridge.downloadJob({ ...endpoint, name: selected }).then(result => {
        if (!previewMounted.current || epoch !== previewEpoch.current) return;
        if (previewCache.current.size >= 20) previewCache.current.delete(previewCache.current.keys().next().value!);
        previewCache.current.set(previewKey, { xml: result.text });
        if (previewVisible.current && latestPreviewKey.current === previewKey) { setPreviewError(''); setPreview({ key: previewKey, name: result.name, xml: result.text }); }
      }).catch(issue => {
        if (!previewMounted.current || epoch !== previewEpoch.current) return;
        const message = issue instanceof Error ? issue.message : String(issue);
        if (previewVisible.current && latestPreviewKey.current === previewKey) { setPreview({ key: previewKey, name: selected, xml: '' }); setPreviewError(message); }
        if (previewCache.current.size >= 20) previewCache.current.delete(previewCache.current.keys().next().value!);
        previewCache.current.set(previewKey, { xml: '', error: message });
      }).finally(() => { previewPending.current = ''; if (previewMounted.current) setPreviewRevision(revision => revision + 1); });
    }, 180);
    return () => clearTimeout(timer);
  }, [previewKey, hidden, valid, busy, conflict, deleteNames.length, archive, previewRevision]);

  useEffect(() => {
    const update = () => setOpenTemplates(window.getPrinterTemplateTabs?.() ?? []);
    update(); window.addEventListener('glyph:template-tabs-changed', update);
    return () => window.removeEventListener('glyph:template-tabs-changed', update);
  }, []);
  useEffect(() => { if (hidden || busy) setTemplatesMenuOpen(false); }, [hidden, busy]);
  useEffect(() => { if (hidden) setCheckOpen(false); }, [hidden]);
  useEffect(() => {
    const command = (event: Event) => {
      if (hidden || busy || !valid || conflict || deleteNames.length || archive) return;
      const action = (event as CustomEvent<string>).detail;
      if (action === 'backup') downloadArchive(true);
      if (action === 'restore') archiveInput.current?.click();
    };
    window.addEventListener('glyph:printer-jobs-command', command);
    return () => window.removeEventListener('glyph:printer-jobs-command', command);
  }, [hidden, busy, valid, conflict, deleteNames.length, archive, endpoint.host, endpoint.port]);
  useEffect(() => {
    if (!templatesMenuOpen) return;
    (templatesMenu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? templatesMenu.current)?.focus();
    const outside = (event: PointerEvent) => { if (!sendActions.current?.contains(event.target as Node)) setTemplatesMenuOpen(false); };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [templatesMenuOpen]);

  useEffect(() => {
    selectionAnchor.current = retainSelection(selectionAnchor.current === null ? [] : [selectionAnchor.current], jobs)[0] ?? null;
    setSelectedNames(previous => retainSelection(previous, jobs));
    if (loaded) setStatus(previous => previous || 'count');
  }, [jobs]);
  useEffect(() => {
    if (lastRefresh.current === refreshKey) return;
    lastRefresh.current = refreshKey;
    void run('reading', refresh);
  }, [refreshKey]); // A read is explicitly requested by the connection form.
  useEffect(() => {
    if (conflict || deleteNames.length || archive) {
      previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      confirmation.current?.querySelector<HTMLButtonElement>('button')?.focus();
      return () => previousFocus.current?.focus({ preventScroll: true });
    }
  }, [conflict, deleteNames, archive]);

  function activity(action: 'list' | 'upload' | 'download' | 'backup' | 'restore' | 'delete', status: 'success' | 'error' | 'cancel', name?: string, detail?: string) {
    window.dispatchEvent(new CustomEvent('glyph:printer-operation', { detail: { action, status, endpoint, name, detail } }));
  }

  async function refresh() {
    previewEpoch.current++;
    previewCache.current.clear(); setPreview(undefined); setComparison(undefined);
    onReadingChange?.(true);
    try {
      const result = await bridge.listJobs(endpoint);
      onJobsChange(result.jobs);
      setSelectedNames(previous => retainSelection(previous, result.jobs));
      setStatus('count');
      activity('list', 'success');
    } finally { onReadingChange?.(false); }
  }
  async function run(message: keyof typeof words.en, action: () => Promise<void>) {
    if (operation.current || !valid) return;
    operation.current = true; setBusy(true); onBusyChange(true); setError(''); setRefreshFailed(false); setStatus(message === 'reading' || message === 'sending' ? '' : message);
    try { await action(); }
    catch (issue) {
      const errorMessage = issue instanceof Error ? issue.message : String(issue);
      setStatus(''); setConflict(undefined); setDeleteNames([]); setError(errorMessage);
      setBatch(previous => previous && previous.completed < previous.total && !previous.stopped ? { ...previous, stopped: true } : previous);
      if (uploadQueue.current) { const name = uploadQueue.current.items[uploadQueue.current.index]?.name; setOutcomes(previous => [...previous, { name: name ?? '', result: errorMessage }]); activity('upload', 'error', name, errorMessage); uploadQueue.current = undefined; }
      else activity(message === 'backingUp' ? 'backup' : message === 'deleting' ? 'delete' : message === 'sending' ? 'upload' : message === 'reading' ? 'list' : message === 'restoring' ? 'restore' : 'download', 'error', undefined, errorMessage);
    }
    finally { operation.current = false; setBusy(false); onBusyChange(false); }
  }
  async function send(upload: Upload) {
    const xml = decodeTemplateBytes(upload.data);
    const errors = validateTemplateForUpload(xml).filter(issue => issue.severity === 'error');
    if (errors.length) {
      setChecked({ name: upload.name, xml }); setCheckOpen(true);
      throw new Error(errors.map(issue => inspectionIssueText(issue, ru ? 'ru' : 'en')).join('\n'));
    }
    await recordTemplateVersion({ name: upload.name, xml, reason: 'send', endpoint });
    if (upload.expectedSha256) {
      const current = await bridge.downloadJob({ ...endpoint, name: upload.name });
      await recordTemplateVersion({ name: current.name, xml: current.text, reason: 'replace', endpoint });
    }
    const result = await bridge.uploadJob({ ...endpoint, ...upload });
    if (result.conflict) {
      setConflict({ ...upload, name: result.name, expectedSha256: result.sha256 }); setStatus(''); return false;
    }
    setConflict(undefined); setSelected(result.name);
    try { await refresh(); }
    catch { setRefreshFailed(true); }
    activity('upload', 'success', result.name, result.normalized ? t.sentNormalized : undefined);
    return true;
  }
  function advanceUpload(queue: UploadQueue, name: string, result = t.done) {
    queue.index++;
    setOutcomes(previous => [...previous, { name, result }]);
    setBatch({ completed: queue.index, total: queue.items.length, name, kind: 'uploading', stopped: false });
  }
  async function drainUploads() {
    const queue = uploadQueue.current;
    if (!queue) return;
    while (queue.index < queue.items.length && !cancelled.current) {
      const upload = queue.items[queue.index];
      setBatch({ completed: queue.index, total: queue.items.length, name: upload.name, kind: 'uploading', stopped: false });
      if (!await send(upload)) return;
      advanceUpload(queue, upload.name);
    }
    uploadQueue.current = undefined;
    if (cancelled.current) { setBatch(previous => previous ? { ...previous, stopped: true } : undefined); activity('upload', 'cancel'); return; }
    if (queue.configuration) stageSettings(queue.configuration);
  }
  function stageSettings(xml: string) {
    window.dispatchEvent(new CustomEvent('glyph:printer-restore-settings', { detail: { xml, name: 'configuration.xml', endpoint } }));
  }
  function startUploads(items: Upload[], allowSkip: boolean, configuration?: string) {
    cancelled.current = false; setOutcomes([]); setBatch(undefined);
    uploadQueue.current = { items, index: 0, allowSkip, configuration };
    return drainUploads();
  }
  function uploadFiles(files: File[]) {
    if (!files.length) return;
    void run('sending', async () => {
      if (window.glyphRust) {
        const issue = window.glyphRust.call('loadSaveRules.uploadFilesError', { files: files.map(file => ({ name: file.name, size: file.size, nameKey: file.name.toLocaleLowerCase() })) }) as 'invalidBatch' | 'invalid' | null;
        if (issue) throw new Error(t[issue]);
      } else {
        if (files.length > 1000 || files.reduce((sum, file) => sum + file.size, 0) > 128 * 1024 * 1024) throw new Error(t.invalidBatch);
        const names = new Set<string>();
        for (const file of files) {
          if (!validArchiveJobName(file.name) || file.size < 1 || file.size > 8 * 1024 * 1024 || names.has(file.name.toLocaleLowerCase())) throw new Error(t.invalid);
          names.add(file.name.toLocaleLowerCase());
        }
      }
      const items = await Promise.all(files.map(async file => ({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) })));
      await startUploads(items, true);
    });
  }
  function uploadTab(tabId: string) {
    setTemplatesMenuOpen(false);
    void run('sending', async () => {
      if (!window.prepareTemplateTabForPrinter) throw new Error(t.noTemplate);
      await startUploads([window.prepareTemplateTabForPrinter(tabId)], false);
    });
  }
  function receive(open: boolean) {
    void run('receiving', async () => {
      const result = await bridge.downloadJob({ ...endpoint, name: selected });
      activity('download', 'success', result.name);
      if (open) {
        if (!window.openXmlInNewTemplateTab?.(result.text, result.name)) throw new Error(t.openFailed);
        setStatus('received'); onOpened();
      } else {
        const blob = new Blob([new Uint8Array(result.data)], { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob), link = document.createElement('a');
        link.href = url; link.download = result.name; document.body.append(link); link.click();
        setTimeout(() => { URL.revokeObjectURL(url); link.remove(); }, 1000);
        setStatus('saved');
      }
    });
  }
  function saveData(data: Uint8Array, name: string) {
    const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: 'application/octet-stream' })), link = document.createElement('a');
    link.href = url; link.download = name; document.body.append(link); link.click();
    setTimeout(() => { URL.revokeObjectURL(url); link.remove(); }, 1000);
  }
  function downloadArchive(full: boolean) {
    void run(full ? 'backingUp' : 'receiving', async () => {
      cancelled.current = false; setOutcomes([]); setBatch(undefined);
      const entries: ArchiveFile[] = [];
      const current = full ? (await bridge.listJobs(endpoint)).jobs : jobs.filter(job => selectedNames.includes(job.name));
      if (window.glyphRust ? !window.glyphRust.call('loadSaveRules.archiveCountValid', { count: current.length }) : current.length > 1000) throw new Error(t.invalidBatch);
      const configuration = full ? (await bridge.readConfiguration(endpoint)).xml : undefined;
      if (configuration) parsePrinterConfiguration(configuration);
      let totalBytes = 0;
      for (const job of current) {
        if (cancelled.current) break;
        setBatch({ completed: entries.length, total: current.length, name: job.name, kind: 'downloading', stopped: false });
        const result = await bridge.downloadJob({ ...endpoint, name: job.name });
        if (window.glyphRust) {
          const progress = window.glyphRust.call('loadSaveRules.archiveProgress', { total: totalBytes, received: result.data.length }) as { total: number; valid: boolean };
          totalBytes = progress.total;
          if (!progress.valid) throw new Error(t.invalidBatch);
        } else {
          totalBytes += result.data.length;
          if (totalBytes > 128 * 1024 * 1024) throw new Error(t.invalidBatch);
        }
        entries.push({ name: result.name, data: new Uint8Array(result.data) });
        setOutcomes(previous => [...previous, { name: result.name, result: t.done }]);
        setBatch({ completed: entries.length, total: current.length, name: job.name, kind: 'downloading', stopped: false });
        activity('download', 'success', result.name);
      }
      if (cancelled.current) { setBatch(previous => previous ? { ...previous, stopped: true } : undefined); setStatus('cancelled'); activity(full ? 'backup' : 'download', 'cancel'); return; }
      const stamp = new Date().toISOString();
      saveData(await createPrinterArchive({ endpoint, createdAt: stamp, configuration, jobs: entries }), (full ? 'printer-' : 'templates-') + endpoint.host.replace(/[^a-z0-9.-]/gi, '_') + '-' + stamp.slice(0, 19).replace(/:/g, '-') + '.zip');
      setStatus('stored'); activity(full ? 'backup' : 'download', 'success');
    });
  }
  function openArchive(file: File | undefined) {
    if (!file) return;
    void run('restoring', async () => {
      if (window.glyphRust ? !window.glyphRust.call('loadSaveRules.archiveFileValid', { size: file.size }) : file.size > 129 * 1024 * 1024) throw new Error(t.archiveLarge);
      let parsed: PrinterArchive;
      try { parsed = await parsePrinterArchive(new Uint8Array(await file.arrayBuffer())); if (parsed.configuration) parsePrinterConfiguration(parsed.configuration); }
      catch { throw new Error(t.archiveError); }
      setArchive(parsed); setArchiveNames(parsed.jobs.map(job => job.name)); setRestoreSettings(false); setStatus('');
    });
  }
  function restoreArchive() {
    if (!archive) return;
    const restored = archive; setArchive(undefined);
    void run('sending', async () => {
      const items = selectedItems(restored.jobs, archiveNames);
      if (!items.length) { if (restoreSettings && restored.configuration) stageSettings(restored.configuration); return; }
      await startUploads(items, true, restoreSettings ? restored.configuration : undefined);
    });
  }
  function stopBatch() {
    cancelled.current = true;
    if (!busy) { uploadQueue.current = undefined; setConflict(undefined); setBatch(previous => previous ? { ...previous, stopped: true } : undefined); activity('upload', 'cancel'); }
  }
  function remove() {
    const names = [...deleteNames];
    void run('deleting', async () => {
      let completed = 0;
      setDeleteProgress({ completed, total: names.length });
      for (const name of names) {
        try {
          const result = await bridge.deleteJob({ ...endpoint, name, confirmed: true });
          if (!result.deleted) throw new Error(t.deleteTitle);
          completed++;
          activity('delete', 'success', name);
          onJobsChange(result.jobs);
          setSelectedNames(previous => retainSelection(previous, result.jobs));
          setDeleteProgress({ completed, total: names.length });
        } catch (issue) {
          const message = issue instanceof Error ? issue.message : String(issue);
          throw new Error(`${t.deletedCount}: ${completed}/${names.length}. ${name}: ${message} ${t.stopped}`);
        }
      }
      setDeleteNames([]); setStatus('deleted');
    });
  }
  function cancelConfirmation() { if (conflict && uploadQueue.current) stopBatch(); setConflict(undefined); setDeleteNames([]); setArchive(undefined); }
  function checkActiveTemplate(compare: boolean) {
    if (!compare && checkOpen) { setCheckOpen(false); return; }
    try {
      const active = openTemplates.find(tab => tab.active && tab.hasDocument);
      if (!active || !window.captureTemplateTabForHistory) throw new Error(t.noTemplate);
      const data = window.captureTemplateTabForHistory(active.id);
      if (compare) setComparison(data); else { setChecked({ ...data, tabId: active.id }); setCheckOpen(true); }
    } catch (issue) { setError(issue instanceof Error ? issue.message : String(issue)); }
  }
  const presentation = jobsPresentation({ busy, valid, conflict: Boolean(conflict), deleteCount: deleteNames.length, archive: Boolean(archive), previewKey, currentKey: preview?.key, xml: Boolean(preview?.xml), previewError, error, refreshFailed, batch });
  const { disabled } = presentation;
  const activeTemplate = openTemplates.find(tab => tab.active);
  const otherTemplates = openTemplates.filter(tab => !tab.active);
  const { visible, selectedVisible: visibleSelected, all: allVisibleSelected } = jobsView(jobs, query, selectedNames);
  const selectAll = useRef<HTMLInputElement>(null);
  useEffect(() => { if (selectAll.current) selectAll.current.indeterminate = visibleSelected > 0 && !allVisibleSelected; }, [visibleSelected, allVisibleSelected]);
  function selectFile(name: string, shift: boolean, toggle = false) {
    const plan = selectionPlan('jobs', visible.map(job => job.name), selectionAnchor.current, name, shift, toggle);
    selectionAnchor.current = plan.anchor;
    setSelectedNames(previous => applySelection(previous, plan));
  }
  const { previewReady, batchPending, visiblePreviewError, showPreviewNotice, centerPreviewNotice } = presentation;
  const previewView = useMemo(() => {
    if (!selected) return <div className="printerJobs__previewEmpty" role="status"><PrinterIcon name="file" /><span>{selectedNames.length > 1 ? ru ? 'Выберите один шаблон' : 'Select one template' : ru ? 'Выберите шаблон' : 'Select a template'}</span></div>;
    if (visiblePreviewError) return <div className="printerJobs__previewEmpty printerJobs__previewError" role="status"><span>{formatPrinterError(visiblePreviewError, ru)}</span><details className="printerConfig__technical appDisclosure"><summary>{ru ? 'Подробности' : 'Details'}</summary>{visiblePreviewError}</details><button className="btn btn--text" type="button" onClick={() => { if (latestPreviewKey.current !== previewKey) return; previewCache.current.delete(previewKey); setPreview(undefined); setPreviewError(''); setPreviewRevision(revision => revision + 1); }}>{ru ? 'Повторить' : 'Retry'}</button></div>;
    if (!previewReady || !preview) return <div className="printerJobs__previewEmpty" role="status"><span>{ru ? 'Загрузка…' : 'Loading…'}</span></div>;
    return comparison ? <TemplateComparison key={preview.key + '/comparison'} leftXml={preview.xml} rightXml={comparison.xml} leftName={preview.name} rightName={comparison.name} language={ru ? 'ru' : 'en'} /> : <TemplatePreview key={preview.key} xml={preview.xml} name={preview.name} language={ru ? 'ru' : 'en'} />;
  }, [selected, selectedNames.length, previewKey, previewReady, visiblePreviewError, preview, comparison, ru]);
  const connectionHint = ru ? 'Проверьте адрес и подключение.' : 'Check the address and connection.';
  return <section className="printerJobs" hidden={hidden} aria-label={t.title}>
    <div className="printerJobs__toolbar">
      <SearchField value={query} onChange={setQuery} label={t.search} clearLabel={t.clearSearch} />
      <button className="btn btn--tonal" title={t.uploadFileHint} disabled={disabled} type="button" onClick={() => input.current?.click()}><PrinterIcon name="send" />{t.uploadFile}</button>
      <input ref={input} hidden type="file" multiple accept=".ciff" aria-label={t.uploadFileHint} onChange={event => { uploadFiles(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
      <input ref={archiveInput} hidden type="file" accept=".zip" aria-label={t.restore} onChange={event => { openArchive(event.target.files?.[0]); event.target.value = ''; }} />
    </div>
    <div className="printerJobs__content has-preview">
    <div className="printerJobs__table" aria-busy={busy}>
      <table><thead><tr><th scope="col"><label className="printerJobs__selection"><input ref={selectAll} className="appCheckbox" type="checkbox" checked={allVisibleSelected} disabled={disabled || !visible.length} aria-label={t.selectAll}
        onChange={() => { selectionAnchor.current = null; setSelectedNames(previous => allVisibleSelected ? previous.filter(name => !visible.some(job => job.name === name)) : [...new Set([...previous, ...visible.map(job => job.name)])]); }} /><span>{t.name}</span></label></th><th scope="col">{t.size}</th></tr></thead>
        <tbody>{visible.map(job => <tr key={job.name} className={selectedNames.includes(job.name) ? 'is-selected' : ''}>
          <td><div className="printerJobs__file"><label className="printerJobs__selection"><input className="appCheckbox" type="checkbox" checked={selectedNames.includes(job.name)} disabled={disabled} aria-label={t.selectFile + ': ' + job.name} onChange={event => selectFile(job.name, Boolean((event.nativeEvent as MouseEvent).shiftKey), true)} /></label>
            <button type="button" disabled={disabled} aria-pressed={selectedNames.includes(job.name)} title={job.name} onClick={event => selectFile(job.name, event.shiftKey)}><PrinterIcon name="file" /><span>{job.name}</span></button></div></td>
          <td>{job.size === null ? '—' : new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 1 }).format(job.size / 1024) + (t === words.ru ? ' КБ' : ' KB')}</td>
        </tr>)}</tbody>
      </table>
      {!visible.length && <p className="printerConfig__emptyResults">{loaded ? (jobs.length ? t.noMatches : t.empty) : t.read}</p>}
    </div>
    <aside className="printerJobs__preview" aria-label={ru ? 'Предпросмотр' : 'Preview'} aria-busy={Boolean(selected && !previewReady && !visiblePreviewError && !centerPreviewNotice)}>
      <div className="printerJobs__previewHeader"><span>{comparison && previewReady ? ru ? 'Сравнение' : 'Comparison' : ru ? 'Предпросмотр' : 'Preview'}</span>
        <div className="printerJobs__previewActions">{comparison ? <button className="btn btn--text" type="button" onClick={() => setComparison(undefined)}>{ru ? 'Предпросмотр' : 'Preview'}</button> : <button type="button" className="btn btn--text" aria-label={ru ? 'Сравнить с текущим' : 'Compare with current'} title={ru ? 'Сравнить с текущим' : 'Compare with current'} disabled={disabled || !previewReady || !activeTemplate?.hasDocument} onClick={() => checkActiveTemplate(true)}>{ru ? 'Сравнить' : 'Compare'}</button>}</div>
      </div>
      {showPreviewNotice && <div className={'printerJobs__previewNotice' + (centerPreviewNotice ? ' is-centered' : '')}>
        <p className="printerConfig__fieldError" role="alert">{error ? formatPrinterError(error, ru).replace(` ${connectionHint}`, `\n${connectionHint}`) : t.refreshFailed}</p>
        {error && <details className="printerConfig__errorDetails appDisclosure"><summary>{ru ? 'Подробности' : 'Details'}</summary><pre>{error}</pre></details>}
      </div>}
      {!centerPreviewNotice && <div className="printerJobs__previewViewport" tabIndex={comparison ? 0 : undefined}><PrinterPreviewTransition view={previewView} /></div>}
    </aside>
    </div>
    <div className="printerJobs__receive">
      <span className="printerJobs__selectionSummary" title={selectedNames.join(', ')}><span data-selection-label>{selectedNames.length > 1 ? t.selectedCount + ': ' + selectedNames.length : selected || t.select}</span><small>{t.shown} {visible.length} {t.of} {jobs.length}</small></span>
      <button className="btn btn--tonal" title={t.openHint} disabled={disabled || !selected} type="button" onClick={() => receive(true)}><PrinterIcon name="open" />{t.open}</button>
      <button className="btn btn--tonal" title={t.saveHint} disabled={disabled || !selectedNames.length} type="button" onClick={() => selectedNames.length > 1 ? downloadArchive(false) : receive(false)}><PrinterIcon name="save" />{t.save}</button>
      <button className="btn btn--tonal btn--danger" title={t.deleteHint} disabled={disabled || !selectedNames.length} type="button" onClick={() => { const names = jobs.filter(job => selectedNames.includes(job.name)).map(job => job.name); setDeleteProgress({ completed: 0, total: names.length }); setDeleteNames(names); }}><PrinterIcon name="delete" />{t.delete}</button>
    </div>
    {batch && <div className="printerJobs__batchReveal" aria-hidden={batch === expiredBatch}>
      <div className="printerJobs__batchClip">
        <div className="printerJobs__batch">
          <div className="printerJobs__batchHeading">
            <span role="status">{batch.stopped ? t.cancelled : batch.completed === batch.total ? t.done : t[batch.kind]} {batch.completed}/{batch.total}</span>
            <span className="printerJobs__batchName" title={batch.name}>{batch.name}</span>
            {batchPending && (busy || conflict) && (batch.kind === 'downloading' || uploadQueue.current?.allowSkip) &&
              <button className="btn btn--text" type="button" disabled={cancelled.current} onClick={stopBatch}>{t.stop}</button>}
          </div>
          <div className="printerJobs__progress" role="progressbar" aria-label={t[batch.kind]} aria-valuemin={0} aria-valuemax={batch.total}
            aria-valuenow={batch.completed} data-running={batchPending && busy && !conflict}>
            <span className="printerJobs__progressFill" style={{ width: `${batch.completed / batch.total * 100}%` }} />
            <span className="printerJobs__progressPending" />
          </div>
        </div>
      </div>
    </div>}
    {outcomes.length > 1 && <details className="printerJobs__outcomes appDisclosure"><summary>{t.results} · {outcomes.length}</summary><ul>{outcomes.map((item, index) => <li key={index}><span>{item.name}</span><span>{item.result}</span></li>)}</ul></details>}
    <div className="printerJobs__send">
      <div className="printerJobs__activeTemplate printerConfig__footerSummary"><PrinterIcon name="edit" /><span>{t.activeTemplate}</span><strong className="printerConfig__footerSummaryValue" title={activeTemplate?.name}>{activeTemplate?.name ?? '—'}</strong></div>
      <button ref={checkTrigger} className="btn btn--text printerJobs__checkTrigger" type="button" disabled={disabled || !activeTemplate?.hasDocument} aria-haspopup="dialog" aria-expanded={checkOpen} aria-controls="printerTemplateCheckPopover" onClick={() => checkActiveTemplate(false)}>{ru ? 'Проверить шаблон' : 'Check template'}</button>
      <div className="printerJobs__sendActions" ref={sendActions}>
        <button className="btn btn--primary" disabled={disabled || !activeTemplate?.hasDocument} type="button" aria-label={t.current} title={activeTemplate?.name} onClick={() => { if (activeTemplate) uploadTab(activeTemplate.id); }}><PrinterIcon name="send" />{t.sendToPrinter}</button>
        <button ref={templatesTrigger} className="btn btn--primary printerJobs__templatesTrigger" disabled={disabled || !otherTemplates.length} type="button" aria-label={t.otherTemplates} title={t.otherTemplates} aria-haspopup="menu" aria-expanded={templatesMenuOpen} aria-controls="printerJobsTemplatesMenu"
          onClick={() => setTemplatesMenuOpen(previous => !previous)} onKeyDown={event => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setTemplatesMenuOpen(true); } }}>
          <svg className="printerJobs__templateArrow" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z" /></svg>
        </button>
        {templatesMenuOpen && <div ref={templatesMenu} id="printerJobsTemplatesMenu" className="templateTabMenu printerJobs__templatesMenu" role="menu" tabIndex={-1} aria-label={t.otherTemplates} onKeyDown={event => {
          const items = Array.from(templatesMenu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
          const index = items.indexOf(document.activeElement as HTMLButtonElement);
          if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault(); event.stopPropagation();
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            items[next]?.focus();
          } else if (event.key === 'Escape' || event.key === 'Tab') {
            event.preventDefault(); event.stopPropagation(); setTemplatesMenuOpen(false); templatesTrigger.current?.focus();
          }
        }}>
          {otherTemplates.map(tab => <button key={tab.id} className="templateTabMenu__item" role="menuitem" type="button" title={tab.name} disabled={!tab.hasDocument} onClick={() => uploadTab(tab.id)}>
            <span>{tab.name}</span>{tab.dirty && <span className="printerJobs__unsaved" aria-label={t.unsaved} title={t.unsaved}>•</span>}
          </button>)}
        </div>}
      </div>
    </div>
    <PrinterTemplateCheckPopover open={checkOpen && !hidden} template={checked} anchor={checkTrigger} russian={ru} onClose={returnFocus => { setCheckOpen(false); if (returnFocus) checkTrigger.current?.focus({ preventScroll: true }); }}
      onSelectIssue={checked?.tabId && checked.tabId === activeTemplate?.id ? issue => { if (window.focusTemplateInspectionIssue?.(issue)) onOpened(); } : undefined} />
    <div className="printerJobs__status" hidden={Boolean(error) || !status || status === 'count'} role="status">{status === 'count' ? '' : status === 'deleted' && deleteProgress.total > 1 ? t.deletedCount + ': ' + deleteProgress.completed + '/' + deleteProgress.total : status ? t[status] : ''}</div>
    {(conflict || deleteNames.length > 0 || archive) && <div className="printerJobs__confirmOverlay" onClick={event => { if (!busy && event.target === event.currentTarget) cancelConfirmation(); }}>
    <section ref={confirmation} className="modal__card surface-card appDialogControls printerJobs__confirm" role="alertdialog" aria-modal="true" aria-labelledby="printerJobReplaceTitle" aria-describedby="printerJobReplaceText" onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); if (!busy) cancelConfirmation(); }
      if (event.key === 'Tab') {
        const items = Array.from(confirmation.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)') ?? []), index = items.indexOf(document.activeElement as HTMLElement);
        if (items.length) { event.preventDefault(); items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length]?.focus(); }
      }
    }}>
      <h3 id="printerJobReplaceTitle" className="modal__title">{archive ? t.restoreTitle : deleteNames.length ? deleteNames.length > 1 ? t.deleteManyTitle + ' (' + deleteNames.length + ')' : t.deleteTitle : t.replaceTitle}</h3>
      {archive ? <>
        <p id="printerJobReplaceText">{archive.endpoint.host}:{archive.endpoint.port} · {new Date(archive.createdAt).toLocaleString(document.documentElement.lang)}</p>
        <div className="printerJobs__restoreList">
          {archive.configuration && <label><input className="appCheckbox" type="checkbox" checked={restoreSettings} onChange={event => setRestoreSettings(event.target.checked)} />{t.settings}</label>}
          {archive.jobs.length > 0 && <label><input className="appCheckbox" type="checkbox" checked={archiveNames.length === archive.jobs.length} onChange={event => setArchiveNames(event.target.checked ? archive.jobs.map(job => job.name) : [])} />{t.selectAll}</label>}
          {archive.jobs.map(job => <label key={job.name}><input className="appCheckbox" type="checkbox" checked={archiveNames.includes(job.name)} onChange={event => setArchiveNames(previous => event.target.checked ? [...previous, job.name] : previous.filter(name => name !== job.name))} /><span>{job.name}</span></label>)}
        </div>
      </> : <>
        {deleteNames.length ? <ul className="printerJobs__deleteList">{deleteNames.map(name => <li key={name}>{name}</li>)}</ul> : <p>{conflict?.name}</p>}
        <p id="printerJobReplaceText">{deleteNames.length ? deleteNames.length > 1 ? t.deleteManyText : t.deleteText : t.replaceText}</p>
      </>}
      {deleteNames.length > 0 && busy && <p role="status">{t.deleting} {deleteProgress.completed}/{deleteProgress.total}</p>}
      <div className="modal__actions"><button className="btn btn--text" type="button" disabled={busy} onClick={cancelConfirmation}>{t.cancel}</button>
        {conflict && <button ref={compareTrigger} className="btn btn--text" type="button" disabled={busy} aria-haspopup="dialog" onClick={() => setReviewingConflict(conflict)}>{t.compare}</button>}
        {conflict && uploadQueue.current?.allowSkip && <button className="btn btn--tonal" type="button" disabled={busy} onClick={() => {
          const queue = uploadQueue.current; if (!queue) return; advanceUpload(queue, conflict.name, t.skipped); setConflict(undefined); void run('sending', drainUploads);
        }}>{t.skipped}</button>}
        <button className={'btn ' + (archive ? 'btn--primary' : 'btn--tonal btn--danger')} type="button" disabled={busy || Boolean(archive && !archiveNames.length && !restoreSettings)} onClick={() => {
          if (archive) restoreArchive(); else if (deleteNames.length) remove(); else if (conflict) void run('sending', async () => {
            const queue = uploadQueue.current;
            if (queue && await send(conflict)) { advanceUpload(queue, conflict.name); await drainUploads(); }
          });
        }}>{archive ? t.restoreTitle : deleteNames.length ? t.delete : t.replace}</button></div>
      {reviewingConflict && reviewingConflict === conflict && !hidden && <PrinterConflictComparison upload={reviewingConflict} endpoint={endpoint} russian={ru} onClose={() => { setReviewingConflict(undefined); compareTrigger.current?.focus({ preventScroll: true }); }} />}
    </section></div>}
  </section>;
}
