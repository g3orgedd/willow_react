import { configurationOperation, configurationStatus, initialPrinterEndpoint, printerIpPlan, validPrinterPort } from '../utils/workspacePresentation';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  isPrinterParamEditable, parsePrinterConfiguration, parsePrinterLanguage, getPrinterConfigRows,
  readPrinterXmlFile, validatePrinterValue, previewPrinterRestore, stagePrinterRestore, serializePrinterBackup,
  type PrinterConfiguration, type PrinterLanguage, type PrinterParam, type PrinterRestorePreview,
} from '../utils/printerConfig';
import './PrinterConfigModal.css';
import { PrinterWebMonitor } from './PrinterWebMonitor';
import { ModalCloseButton } from './ModalCloseButton';
import { PrinterConfigTree } from './PrinterConfigTree';
import { MaterialSelect } from './MaterialSelect';
import { PrinterJobsPanel, type PrinterJob } from './PrinterJobsPanel';
import { SearchField } from './SearchField';
import { PrinterIcon } from './PrinterIcon';
import { PrinterButton } from './PrinterButton';
import { PrinterAddressPopover } from './PrinterAddressPopover';
import { PrinterWorkspaceTools } from './PrinterWorkspaceTools';
import { PrinterPicker } from './PrinterPicker';
import { acceptPrinterOperation, formatPrinterError, listPrinterProfiles, loadPrinterCatalog, recordPrinterOperation, savePrinterCatalog, type PrinterActivity, type PrinterProfile } from '../utils/printerWorkspace';
import { configurationApplyPlan, configurationChanges, mergeConfigurationDrafts, updateConfigurationDraft } from '../utils/workspaceRules';

const ADDRESS_KEY = 'glyphXml.printerEndpoint';
const DEFAULT_SIDE_WIDTH = 320;
const MIN_SIDE_WIDTH = 190;
const MAX_SIDE_WIDTH = 440;
const words = {
  en: {
    title: 'Printer configuration', open: 'Configure printer', close: 'Close', host: 'IP address', port: 'Port', editConnection: 'Change IP and port',
    read: 'Read', reading: 'Reading…', applying: 'Applying…', search: 'Find parameter…',
    all: 'All parameters', parameter: 'Parameter', value: 'Value', type: 'Type',
    empty: 'Read the printer configuration or open an XML backup.', noResults: 'No matching parameters.',
    desktop: 'Printer connection is available in the desktop version.',
    backup: 'Save XML backup', import: 'Open XML', labels: 'Load descriptions',
    labelsHint: 'Optional CLARiTY language XML: parameter names and state labels.',
    snapshot: 'XML backup', live: 'Printer', loaded: 'Configuration read from printer', saved: 'Changes applied and configuration refreshed.',
    pending: 'Pending changes', discard: 'Discard edits', review: 'Review changes', apply: 'Apply changes to printer',
    old: 'Previous value', next: 'New value', readonly: 'This parameter is available for viewing only.',
    readFirst: 'Read the configuration from this printer before applying changes.',
    endpoint: 'Enter an IP address and a port from 1 to 65535.', portHint: '3001 is the configuration port used by CLARiTYConfig for this printer.',
    number: 'Enter a valid number.', integer: 'Enter a whole number.', minimum: 'Below the minimum.',
    maximum: 'Above the maximum.', interval: 'The value does not match the parameter increment.', state: 'Choose a value defined by the language file.',
    xml: 'The value contains unsupported characters or is too long.', unsupported: 'Unsupported parameter type.',
    error: 'Operation failed', flags: 'Flags', min: 'Minimum', max: 'Maximum', default: 'Default',
    options: 'State type', nativeName: 'Device parameter names are shown as supplied by the printer.',
    partial: 'The write did not report completion for every change. Read the printer again before continuing.',
    refreshFailed: 'Changes were sent, but reading the updated configuration failed. Read the printer again.',
    labelsLoaded: 'Language descriptions loaded', count: 'parameters', importing: 'Opening…',
    restore: 'Take value from backup', restoring: 'Reading printer for comparison…',
    restoreHint: 'Select a parameter from the backup to compare with the printer before restoring it.',
    restoreSource: 'Restore from backup', restorePrepared: 'Backup value prepared. Review the change before applying.',
    restored: 'Parameter restored from backup and configuration refreshed.',
    restoreUnchanged: 'The selected parameter already matches the backup.',
    restoreMissing: 'The selected parameter is missing from this printer.',
    restoreType: 'The parameter type differs from the backup.',
    restoreReadonly: 'The selected parameter cannot be written on this printer.',
    restoreInvalid: 'The backup value is not valid for this printer.',
    source: 'Source', noSource: 'No source loaded', xmlLoaded: 'XML backup opened', more: 'More actions',
    atPrinter: 'Value in printer', atBackup: 'In XML backup', lastPrinter: 'Previously read from printer', notRead: 'Not read',
    absentBackup: 'Not in backup', absentPrinter: 'Not in printer snapshot', emptyValue: 'Empty string',
    newValue: 'New value', revert: 'Revert local edit', technical: 'Technical details',
    noChanges: 'No local changes', notSent: 'Changes have not been sent', fixErrors: 'Correct invalid values before continuing.',
    selectParameter: 'Select a parameter to view its values.', total: 'Total',
    minimumLabel: 'Min', maximumLabel: 'Max', increment: 'Increment',
    stale: 'Read the printer again before applying. Local edits have been retained.',
    readError: 'Read failed', applyError: 'Apply failed', xmlError: 'XML operation failed',
    jobsReadError: 'Settings were read, but the template directory could not be loaded',
    clearSearch: 'Clear search',
    exported: 'XML copy sent to downloads. This does not apply changes to the printer.',
    replaceTitle: 'Replace data and discard local edits?', replaceText: 'Only edits in the source being replaced will be discarded after a successful operation.',
    replace: 'Replace and discard edits', cancel: 'Cancel', pendingOther: 'Edits in the other source are retained.',
    resizeEditor: 'Resize parameter editor', editHint: 'Local value',
    restoreError: 'Cannot take the backup value',
    unchanged: 'Unchanged', changed: 'Modified', viewOnly: 'Read only', invalidValue: 'Invalid value',
    fullPath: 'Parameter path',
    pendingOne: '{count} parameter changed', pendingFew: '{count} parameters changed', pendingMany: '{count} parameters changed',
    onlyChanges: 'Only changes',
  },
  ru: {
    title: 'Настройки принтера', open: 'Настроить принтер', close: 'Закрыть', host: 'IP-адрес', port: 'Порт', editConnection: 'Изменить IP и порт',
    read: 'Прочитать', reading: 'Чтение…', applying: 'Применение…', search: 'Найти параметр…',
    all: 'Все параметры', parameter: 'Параметр', value: 'Значение', type: 'Тип',
    empty: 'Прочитайте настройки принтера или откройте резервную копию XML.', noResults: 'Параметры не найдены.',
    desktop: 'Подключение к принтеру доступно в настольной версии.',
    backup: 'Сохранить копию', import: 'Открыть XML', labels: 'Загрузить описания',
    labelsHint: 'Необязательный XML-файл языка CLARiTY: названия параметров и варианты значений.',
    snapshot: 'XML-копия', live: 'Принтер', loaded: 'Настройки прочитаны с принтера', saved: 'Изменения применены, настройки перечитаны.',
    pending: 'Изменения', discard: 'Отменить изменения', review: 'Просмотр изменений', apply: 'Применить к принтеру',
    old: 'Прежнее значение', next: 'Новое значение', readonly: 'Параметр доступен только для просмотра.',
    readFirst: 'Перед применением прочитайте настройки этого принтера.',
    endpoint: 'Укажите IP-адрес и порт от 1 до 65535.', portHint: '3001 — порт настройки, который CLARiTYConfig использует для этого принтера.',
    number: 'Введите число.', integer: 'Введите целое число.', minimum: 'Значение меньше минимума.',
    maximum: 'Значение больше максимума.', interval: 'Значение не соответствует шагу параметра.', state: 'Выберите значение из файла описаний.',
    xml: 'Значение содержит неподдерживаемые символы или слишком длинное.', unsupported: 'Неподдерживаемый тип параметра.',
    error: 'Не удалось выполнить операцию', flags: 'Флаги', min: 'Минимум', max: 'Максимум', default: 'По умолчанию',
    options: 'Тип состояния', nativeName: 'Имена параметров отображаются так, как их передаёт принтер.',
    partial: 'Запись не подтверждена для всех изменений. Прочитайте настройки принтера заново.',
    refreshFailed: 'Изменения отправлены, но перечитать настройки не удалось. Прочитайте их заново.',
    labelsLoaded: 'Описания параметров загружены', count: 'параметров', importing: 'Открытие…',
    restore: 'Взять значение из копии', restoring: 'Чтение принтера для сравнения…',
    restoreHint: 'Выберите параметр из копии, чтобы сравнить его с принтером перед восстановлением.',
    restoreSource: 'Восстановление из копии', restorePrepared: 'Значение из копии подготовлено. Проверьте изменение перед применением.',
    restored: 'Параметр восстановлен из копии, настройки перечитаны.',
    restoreUnchanged: 'Выбранный параметр уже совпадает с копией.',
    restoreMissing: 'Выбранный параметр отсутствует на этом принтере.',
    restoreType: 'Тип параметра отличается от копии.',
    restoreReadonly: 'Запись выбранного параметра на этом принтере недоступна.',
    restoreInvalid: 'Значение из копии не подходит для этого принтера.',
    source: 'Источник', noSource: 'Источник не загружен', xmlLoaded: 'XML-копия открыта', more: 'Дополнительные действия',
    atPrinter: 'Значение в принтере', atBackup: 'В копии XML', lastPrinter: 'Ранее прочитано с принтера', notRead: 'Не прочитано',
    absentBackup: 'Нет в копии', absentPrinter: 'Нет в снимке принтера', emptyValue: 'Пустая строка',
    newValue: 'Новое значение', revert: 'Вернуть исходное', technical: 'Технические сведения',
    noChanges: 'Локальных изменений нет', notSent: 'Изменения ещё не отправлены', fixErrors: 'Исправьте недопустимые значения перед продолжением.',
    selectParameter: 'Выберите параметр для просмотра значений.', total: 'Всего',
    minimumLabel: 'Мин.', maximumLabel: 'Макс.', increment: 'Шаг',
    stale: 'Перед применением перечитайте принтер. Локальные правки сохранены.',
    readError: 'Ошибка чтения', applyError: 'Ошибка применения', xmlError: 'Ошибка операции XML',
    jobsReadError: 'Настройки прочитаны, но список шаблонов получить не удалось',
    clearSearch: 'Очистить поиск',
    exported: 'XML-копия передана в загрузки. Настройки принтеру не отправлялись.',
    replaceTitle: 'Заменить данные и отменить локальные правки?', replaceText: 'Правки заменяемого источника будут отменены только после успешной операции.',
    replace: 'Заменить и отменить правки', cancel: 'Отмена', pendingOther: 'Правки другого источника сохранены.',
    resizeEditor: 'Изменить ширину редактора', editHint: 'Локальное значение',
    restoreError: 'Не удалось взять значение из копии',
    unchanged: 'Без изменений', changed: 'Изменено', viewOnly: 'Только чтение', invalidValue: 'Ошибка ввода',
    fullPath: 'Путь параметра',
    pendingOne: 'Изменён {count} параметр', pendingFew: 'Изменено {count} параметра', pendingMany: 'Изменено {count} параметров',
    onlyChanges: 'Только изменения',
  },
};

function usePrinterLanguage() {
  const [language, setLanguage] = useState<'ru' | 'en'>(() => document.documentElement.lang === 'ru' ? 'ru' : 'en');
  useEffect(() => {
    const observer = new MutationObserver(() => setLanguage(document.documentElement.lang === 'ru' ? 'ru' : 'en'));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    return () => observer.disconnect();
  }, []);
  return words[language];
}

function initialEndpoint() {
  try {
    const saved = JSON.parse(localStorage.getItem(ADDRESS_KEY) || 'null');
    return initialPrinterEndpoint(saved);
  } catch { /* A malformed or unavailable preference does not block the editor. */ }
  return initialPrinterEndpoint(null);
}

function isIpAddress(host: string) {
  const plan = printerIpPlan(host);
  if (plan !== 'browser') return plan === 'valid';
  try { return new URL(`http://[${host}]/`).hostname.startsWith('['); } catch { return false; }
}

export function PrinterConfigButton() {
  const t = usePrinterLanguage();
  return <button id="btnPrinterConfig" className="btn btn--ghost btn--icon topbarUtilityButton printerConfigOpen" type="button"
    aria-label={t.open} data-tooltip={t.open} onClick={() => window.dispatchEvent(new CustomEvent('glyph:open-printer'))}>
    <svg className="iconButton__icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18 7V3H6v4H4a3 3 0 0 0-3 3v7h5v4h12v-4h5v-7a3 3 0 0 0-3-3h-2ZM8 5h8v2H8V5Zm8 14H8v-6h8v6Zm5-4h-3v-4H6v4H3v-5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v5Zm-3-5h2v2h-2v-2Z" />
    </svg>
  </button>;
}

type SourceKind = 'printer' | 'backup';
type PrinterSnapshot = { configuration: PrinterConfiguration; name: string; target: string; readAt: number };
type BackupSnapshot = { configuration: PrinterConfiguration; name: string };
type Operation = 'read' | 'apply' | 'import' | 'restore' | 'jobs';
type UiError = { scope: Operation | 'export'; message: string };

function changesFor(configuration: PrinterConfiguration | undefined, drafts: Record<string, string>, language?: PrinterLanguage) {
  return configurationChanges(configuration, drafts, language);
}

export function PrinterConfigModal() {
  const t = usePrinterLanguage();
  const [open, setOpen] = useState(false);
  const [editingEndpoint, setEditingEndpoint] = useState(false);
  const endpointEditor = useRef<HTMLButtonElement>(null);
  const printerPicker = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<'settings' | 'jobs' | 'web'>('settings');
  const [monitorRefreshKey, setMonitorRefreshKey] = useState(0);
  const [jobsRefreshKey, setJobsRefreshKey] = useState(0);
  const [jobsRefreshing, setJobsRefreshing] = useState(false);
  const [webLoading, setWebLoading] = useState(false);
  const [printerJobs, setPrinterJobs] = useState<{ target: string; jobs: PrinterJob[] } | undefined>(() => {
    const initial = initialEndpoint(), jobs = loadPrinterCatalog({ host: initial.host, port: Number(initial.port) });
    return jobs ? { target: JSON.stringify([initial.host, Number(initial.port)]), jobs } : undefined;
  });
  const [endpoint, setEndpoint] = useState(initialEndpoint);
  const [profiles, setProfiles] = useState(listPrinterProfiles);
  const [tools, setTools] = useState<'profiles' | 'activity'>();
  const [restorePreview, setRestorePreview] = useState<PrinterRestorePreview>();
  const [restoreKeys, setRestoreKeys] = useState<string[]>([]);
  const endpointSessions = useRef(new Map<string, { live?: PrinterSnapshot; backup?: BackupSnapshot; printerDrafts: Record<string, string>; backupDrafts: Record<string, string>; jobs?: PrinterJob[]; sourceKind: SourceKind }>());
  const [live, setLive] = useState<PrinterSnapshot>();
  const [backup, setBackup] = useState<BackupSnapshot>();
  const [sourceKind, setSourceKind] = useState<SourceKind>('printer');
  const [liveTrusted, setLiveTrusted] = useState(false);
  const [printerDrafts, setPrinterDrafts] = useState<Record<string, string>>({});
  const [backupDrafts, setBackupDrafts] = useState<Record<string, string>>({});
  const [language, setLanguage] = useState<PrinterLanguage>();
  const [selected, setSelected] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [search, setSearch] = useState('');
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [filteredCollapsed, setFilteredCollapsed] = useState<Set<string>>(() => new Set());
  const [review, setReview] = useState(false);
  const [restoreSource, setRestoreSource] = useState('');
  const [busy, setBusy] = useState<Operation | null>(null);
  const [error, setError] = useState<UiError>();
  const [notice, setNotice] = useState<keyof typeof words.en | ''>('');
  const [replaceAction, setReplaceAction] = useState<{ kind: 'read' } | { kind: 'import'; file: File }>();
  const [editorWidth, setEditorWidth] = useState(DEFAULT_SIDE_WIDTH);
  const dialog = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const configInput = useRef<HTMLInputElement>(null);
  const languageInput = useRef<HTMLInputElement>(null);
  const fileMenu = useRef<HTMLDetailsElement>(null);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const replaceOpener = useRef<HTMLElement | null>(null);
  const operation = useRef(false);
  const drag = useRef<{ x: number; width: number }>();
  const bridge = window.glyphPrinter;
  const target = JSON.stringify([endpoint.host.trim(), Number(endpoint.port)]);
  useEffect(() => { setEditingEndpoint(false); }, [open, target]);
  const hostValid = isIpAddress(endpoint.host.trim());
  const endpointValid = hostValid && validPrinterPort(endpoint.port);
  const configuration = sourceKind === 'printer' ? live?.configuration : backup?.configuration;
  const drafts = sourceKind === 'printer' ? printerDrafts : backupDrafts;
  const printerChanges = useMemo(() => changesFor(live?.configuration, printerDrafts, language), [live, printerDrafts, language]);
  const backupChanges = useMemo(() => changesFor(backup?.configuration, backupDrafts, language), [backup, backupDrafts, language]);
  const changes = sourceKind === 'printer' ? printerChanges : backupChanges;
  const applyPlan = configurationApplyPlan(changes, { bridge: Boolean(bridge), sourceKind, hasLive: Boolean(live), liveTarget: live?.target, target, liveTrusted, busy: Boolean(busy), replacing: Boolean(replaceAction) });
  const { invalid, liveCurrent, canApply } = applyPlan;
  const xmlPrimary = sourceKind === 'backup';
  const rows = useMemo(() => getPrinterConfigRows(configuration?.tree ?? [], { query: search, onlyChanges, drafts, collapsed, filteredCollapsed, language }),
    [configuration, search, onlyChanges, drafts, collapsed, filteredCollapsed, language]);
  useEffect(() => { setFilteredCollapsed(new Set()); }, [search, onlyChanges, sourceKind]);
  const selectedParam = configuration?.params.find(param => param.key === selected);
  const savedParam = backup?.configuration.params.find(param => param.key === selectedParam?.key);
  const printerParam = live?.configuration.params.find(param => param.key === selectedParam?.key);
  function updateJobs(jobs: PrinterJob[]) {
    setPrinterJobs({ target, jobs }); savePrinterCatalog({ host: endpoint.host.trim(), port: Number(endpoint.port) }, jobs);
  }
  function switchEndpoint(next: { host: string; port: string }) {
    const nextTarget = JSON.stringify([next.host.trim(), Number(next.port)]);
    if (busy || nextTarget === target) return;
    endpointSessions.current.set(target, { live, backup, printerDrafts, backupDrafts, sourceKind, jobs: printerJobs?.target === target ? printerJobs.jobs : undefined });
    const cached = endpointSessions.current.get(nextTarget);
    const jobs = cached?.jobs ?? loadPrinterCatalog({ host: next.host.trim(), port: Number(next.port) });
    setEndpoint(next); setLive(cached?.live); setBackup(cached?.backup); setPrinterDrafts(cached?.printerDrafts ?? {}); setBackupDrafts(cached?.backupDrafts ?? {});
    setSourceKind(cached?.sourceKind ?? 'printer'); setLiveTrusted(false); setError(undefined); setNotice(''); setReview(false); setRestoreSource(''); setSelected(''); setSearch(''); setOnlyChanges(false);
    setPrinterJobs(jobs ? { target: nextTarget, jobs } : undefined); setCollapsed(new Set()); setRestorePreview(undefined); setRestoreKeys([]);
    try { localStorage.setItem(ADDRESS_KEY, JSON.stringify({ host: next.host.trim(), port: Number(next.port) })); } catch { /* Optional preference. */ }
  }
  function report(action: PrinterActivity['action'], status: PrinterActivity['status'], detail?: string, name?: string) { recordPrinterOperation({ action, status, detail, name, endpoint: { host: endpoint.host.trim(), port: Number(endpoint.port) } }); }
  useEffect(() => {
    const receive = (event: Event) => acceptPrinterOperation((event as CustomEvent<PrinterActivity>).detail);
    window.addEventListener('glyph:printer-operation', receive);
    return () => window.removeEventListener('glyph:printer-operation', receive);
  }, []);
  useEffect(() => {
    const receive = (event: Event) => {
      const data = (event as CustomEvent<{ xml?: unknown; name?: string; endpoint?: { host: string; port: number } }>).detail;
      if (!data || typeof data.xml !== 'string' || data.xml.length > 8 * 1024 * 1024 || (data.endpoint && JSON.stringify([data.endpoint.host, data.endpoint.port]) !== target) || operation.current) return;
      setView('settings'); setOpen(true);
      void importXml(new File([data.xml], data.name || 'Printer.xml', { type: 'application/xml' }));
    };
    window.addEventListener('glyph:printer-restore-settings', receive); window.addEventListener('glyph:open-printer-backup', receive);
    return () => { window.removeEventListener('glyph:printer-restore-settings', receive); window.removeEventListener('glyph:open-printer-backup', receive); };
  }, [target, backupChanges.length]);

  useEffect(() => {
    if (!configuration?.params.some(param => param.key === selected)) setSelected(configuration?.params[0]?.key ?? '');
  }, [configuration, selected]);
  useEffect(() => {
    if (!open) return;
    const list = dialog.current?.querySelector('.printerConfig__list');
    const row = list?.querySelector('.printerConfig__row.is-selected');
    if (!list || !row) return;
    const area = list.getBoundingClientRect(), targetRow = row.getBoundingClientRect();
    const headingHeight = list.querySelector('.printerConfig__listHeading')?.getBoundingClientRect().height ?? 0;
    if (targetRow.top < area.top + headingHeight) list.scrollTop += targetRow.top - area.top - headingHeight;
    else if (targetRow.bottom > area.bottom) list.scrollTop += targetRow.bottom - area.bottom;
  }, [open, selected, sourceKind, configuration, view]);
  useEffect(() => {
    dialog.current?.querySelector('.printerConfig__editor')?.scrollTo({ top: 0 });
  }, [selected, sourceKind, configuration, view]);
  useEffect(() => {
    const show = () => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setOpen(true); };
    window.addEventListener('glyph:open-printer', show);
    return () => window.removeEventListener('glyph:open-printer', show);
  }, []);
  useEffect(() => {
    if (!open) return;
    document.body.classList.add('modal-open');
    dialog.current?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (fileMenu.current && !fileMenu.current.contains(event.target as Node)) closeFileMenu(); };
    window.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('pointerdown', outside);
      document.body.classList.toggle('modal-open', Boolean(document.querySelector('.modal:not(.hidden)')));
      opener.current?.focus({ preventScroll: true });
    };
  }, [open]);
  useEffect(() => {
    if (!replaceAction) return;
    dialog.current?.querySelector<HTMLElement>('[role="alertdialog"] button')?.focus({ preventScroll: true });
    return () => replaceOpener.current?.focus({ preventScroll: true });
  }, [replaceAction]);
  useEffect(() => {
    if (!restorePreview) return;
    const focused = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLButtonElement>('.printerTools [class*="modal__close"]')?.focus({ preventScroll: true });
    return () => focused?.focus({ preventScroll: true });
  }, [restorePreview]);
  useEffect(() => {
    if (!open || busy || replaceAction || !dialog.current) return;
    if (dialog.current.contains(document.activeElement) && document.activeElement?.getClientRects().length) return;
    dialog.current.focus({ preventScroll: true });
  }, [open, busy, replaceAction, view]);
  useEffect(() => {
    if (!open || !workspace.current) return;
    const observer = new ResizeObserver(entries => {
      const width = entries[0].contentRect.width;
      if (window.innerWidth <= 720) return;
      setEditorWidth(previous => Math.max(MIN_SIDE_WIDTH, Math.min(previous, width - 4 - 320)));
    });
    observer.observe(workspace.current);
    return () => observer.disconnect();
  }, [open, configuration, view]);

  function closeFileMenu(returnFocus = false) {
    const details = fileMenu.current;
    if (details) {
      details.open = false;
      const panel = details.querySelector<HTMLElement>('#printerConfigFileMenu');
      if (panel?.matches(':popover-open')) panel.hidePopover();
      if (returnFocus) details.querySelector('summary')?.focus({ preventScroll: true });
    }
    setFileMenuOpen(false);
  }
  function fileMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeFileMenu(true); }
    else if (event.key === 'Tab') closeFileMenu(true);
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation();
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }
  }
  useEffect(() => { closeFileMenu(); }, [open, view, target, busy]);
  useLayoutEffect(() => {
    const details = fileMenu.current;
    const panel = details?.querySelector<HTMLElement>('#printerConfigFileMenu');
    const trigger = details?.querySelector('summary');
    if (!panel || !trigger || !dialog.current) return;
    panel.setAttribute('popover', 'manual');
    if (!fileMenuOpen || !details?.open) { if (panel.matches(':popover-open')) panel.hidePopover(); return; }
    panel.showPopover();
    const position = () => {
      const card = dialog.current!.getBoundingClientRect(), anchor = trigger.getBoundingClientRect(), viewport = window.visualViewport;
      const left = Math.max(card.left, viewport?.offsetLeft ?? 0) + 12;
      const right = Math.min(card.right, (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth)) - 12;
      const top = Math.max(card.top, viewport?.offsetTop ?? 0) + 12;
      const bottom = Math.min(card.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight)) - 12;
      panel.style.maxWidth = `${Math.max(0, right - left)}px`;
      panel.style.maxHeight = `${Math.max(0, bottom - top)}px`;
      const bounds = panel.getBoundingClientRect(), below = anchor.bottom + 8;
      panel.style.left = `${Math.max(left, Math.min(anchor.right - bounds.width, right - bounds.width))}px`;
      panel.style.top = `${Math.max(top, Math.min(below + bounds.height <= bottom ? below : anchor.top - bounds.height - 8, bottom - bounds.height))}px`;
    };
    position(); panel.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const observer = new ResizeObserver(position); observer.observe(panel); observer.observe(dialog.current);
    window.addEventListener('resize', position); window.addEventListener('scroll', position, true);
    window.visualViewport?.addEventListener('resize', position); window.visualViewport?.addEventListener('scroll', position);
    return () => {
      observer.disconnect(); window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true);
      window.visualViewport?.removeEventListener('resize', position); window.visualViewport?.removeEventListener('scroll', position);
      if (panel.matches(':popover-open')) panel.hidePopover();
    };
  }, [open, view, fileMenuOpen]);

  function installLive(xml: string) {
    const next = { configuration: parsePrinterConfiguration(xml), name: endpoint.host.trim() + ':' + endpoint.port, target, readAt: Date.now() };
    setLive(next); setLiveTrusted(true);
    return next.configuration;
  }
  async function readConfiguration(confirmed = false) {
    const plan = configurationOperation('read', { bridge: Boolean(bridge), running: operation.current, valid: endpointValid, changes: printerChanges.length, confirmed });
    if (!plan.allowed || !bridge) return;
    if (plan.replace) {
      replaceOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setReplaceAction({ kind: 'read' }); return;
    }
    setReplaceAction(undefined);
    operation.current = true; setBusy('read'); setError(undefined); setNotice('');
    try {
      const host = endpoint.host.trim(), port = Number(endpoint.port);
      const result = await bridge.readConfiguration({ host, port });
      installLive(result.xml); setPrinterDrafts({}); setSourceKind('printer'); setReview(false); setRestoreSource('');
      try { localStorage.setItem(ADDRESS_KEY, JSON.stringify({ host, port })); } catch { /* Optional preference. */ }
      setNotice('loaded');
      if (bridge.listJobs) {
        try {
          const result = await bridge.listJobs({ host, port });
          updateJobs(result.jobs); report('list', 'success');
        } catch (reason) {
          report('list', 'error', reason instanceof Error ? reason.message : String(reason));
          setError({ scope: 'jobs', message: reason instanceof Error ? reason.message : String(reason) });
        }
      }
      report('read', 'success');
    } catch (reason) {
      report('read', 'error', reason instanceof Error ? reason.message : String(reason));
      setLiveTrusted(false); setError({ scope: 'read', message: reason instanceof Error ? reason.message : String(reason) });
    } finally { operation.current = false; setBusy(null); }
  }
  async function applyChanges() {
    if (!canApply || !bridge || operation.current) return;
    operation.current = true; setBusy('apply'); setError(undefined); setNotice('');
    try {
      const request = { host: endpoint.host.trim(), port: Number(endpoint.port) };
      const result = await bridge.applyChanges({ ...request, changes: applyPlan.changes });
      if (result.applied !== changes.length) throw new Error(t.partial);
      let xml = result.xml;
      if (!xml) {
        try { xml = (await bridge.readConfiguration(request)).xml; }
        catch { throw new Error(t.refreshFailed); }
      }
      installLive(xml); setPrinterDrafts({}); setReview(false);
      setNotice(restoreSource ? 'restored' : 'saved'); setRestoreSource('');
      report('apply', 'success');
    } catch (reason) {
      report('apply', 'error', reason instanceof Error ? reason.message : String(reason));
      // An uncertain or failed write never discards drafts or claims that any
      // individual change succeeded. A fresh read is required before retrying.
      setLiveTrusted(false); setError({ scope: 'apply', message: reason instanceof Error ? reason.message : String(reason) });
    } finally { operation.current = false; setBusy(null); }
  }
  async function importXml(file: File | undefined, descriptions = false, confirmed = false) {
    const plan = configurationOperation('import', { hasFile: Boolean(file), running: operation.current, descriptions, changes: backupChanges.length, confirmed });
    if (!plan.allowed || !file) return;
    if (plan.replace) {
      replaceOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setReplaceAction({ kind: 'import', file }); return;
    }
    setReplaceAction(undefined);
    operation.current = true; setBusy('import'); setError(undefined); setNotice('');
    try {
      const xml = await readPrinterXmlFile(file);
      if (descriptions) { setLanguage(parsePrinterLanguage(xml)); setNotice('labelsLoaded'); }
      else {
        const parsed = parsePrinterConfiguration(xml);
        setBackup({ configuration: parsed, name: file.name }); setBackupDrafts({}); setSourceKind('backup'); setReview(false);
        setNotice('xmlLoaded');
      }
    } catch (reason) { setError({ scope: 'import', message: reason instanceof Error ? reason.message : String(reason) }); }
    finally { operation.current = false; setBusy(null); }
  }
  async function restoreSelectedParameter() {
    const plan = configurationOperation('restore', { bridge: Boolean(bridge), running: operation.current, valid: endpointValid, backup: Boolean(backup), savedParam: Boolean(savedParam), selectedParam: Boolean(selectedParam), changes: printerChanges.length, liveCurrent, current: Boolean(live?.configuration) });
    if (!plan.allowed || !bridge || !backup || !savedParam) return;
    if (plan.stale) { setError({ scope: 'restore', message: t.stale }); return; }
    const key = savedParam.key;
    operation.current = true; setBusy('restore'); setError(undefined); setNotice('');
    let reading = false;
    try {
      // Preserve other pending printer edits against their original baseline.
      // When there are none, compare the backup with a fresh device snapshot.
      let current = live?.configuration;
      if (plan.read || !current) {
        reading = true;
        current = installLive((await bridge.readConfiguration({ host: endpoint.host.trim(), port: Number(endpoint.port) })).xml);
        reading = false;
      }
      const preview = previewPrinterRestore(backup.configuration, current, language);
      const entry = preview.entries.find(candidate => candidate.key === key);
      if (entry?.issue) {
        const messages = { missing: t.restoreMissing, type: t.restoreType, readonly: t.restoreReadonly, invalid: t.restoreInvalid };
        throw new Error(messages[entry.issue]);
      }
      const staged = entry ? stagePrinterRestore(preview, [key]) : {};
      setPrinterDrafts(previous => mergeConfigurationDrafts(previous, staged, key));
      setSourceKind('printer'); setSelected(key); setSearch(''); setOnlyChanges(false); setReview(Boolean(entry));
      setRestoreSource(entry ? backup.name : ''); setNotice(entry ? 'restorePrepared' : 'restoreUnchanged');
    } catch (reason) {
      if (reading) setLiveTrusted(false);
      setError({ scope: 'restore', message: reason instanceof Error ? reason.message : String(reason) });
    }
    finally { operation.current = false; setBusy(null); }
  }
  async function prepareRestoreMany() {
    const plan = configurationOperation('restoreMany', { bridge: Boolean(bridge), running: operation.current, valid: endpointValid, backup: Boolean(backup), changes: printerChanges.length, liveCurrent, current: Boolean(live?.configuration) });
    if (!plan.allowed || !bridge || !backup) return;
    if (plan.stale) { setError({ scope: 'restore', message: t.stale }); return; }
    operation.current = true; setBusy('restore'); setError(undefined);
    let reading = false;
    try {
      let current = live?.configuration;
      if (plan.read || !current) { reading = true; current = installLive((await bridge.readConfiguration({ host: endpoint.host.trim(), port: Number(endpoint.port) })).xml); reading = false; }
      const preview = previewPrinterRestore(backup.configuration, current, language);
      setRestorePreview(preview); setRestoreKeys([]);
    } catch (reason) {
      if (reading) setLiveTrusted(false);
      setError({ scope: 'restore', message: reason instanceof Error ? reason.message : String(reason) });
      report('restore', 'error', reason instanceof Error ? reason.message : String(reason));
    } finally { operation.current = false; setBusy(null); }
  }
  function stageRestoreMany() {
    if (!restorePreview || !backup || !restoreKeys.length || !liveCurrent) return;
    try {
      const staged = stagePrinterRestore(restorePreview, restoreKeys);
      setPrinterDrafts(previous => mergeConfigurationDrafts(previous, staged)); setSourceKind('printer'); setSelected(restoreKeys[0]); setSearch(''); setOnlyChanges(true); setReview(true);
      setRestoreSource(backup.name); setNotice('restorePrepared'); setRestorePreview(undefined); setRestoreKeys([]);
    } catch (reason) { setError({ scope: 'restore', message: reason instanceof Error ? reason.message : String(reason) }); }
  }
  function exportBackup() {
    if (!configuration || operation.current || invalid) return;
    setError(undefined);
    try {
      const xml = serializePrinterBackup(configuration, drafts, language);
      const url = URL.createObjectURL(new Blob([xml], { type: 'application/xml;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'Glyph-printer-' + endpoint.host.replace(/[^a-zA-Z0-9.-]/g, '_') + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.xml';
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      // Browsers provide no completion/cancellation signal for anchor downloads.
      // Keep drafts, and report handoff rather than inventing a confirmed save.
      setNotice('exported');
    } catch (reason) { setError({ scope: 'export', message: reason instanceof Error ? reason.message : String(reason) }); }
  }
  function updateValue(param: PrinterParam, value: string) {
    const setter = sourceKind === 'printer' ? setPrinterDrafts : setBackupDrafts;
    setter(previous => updateConfigurationDraft(previous, param, value));
    setRestoreSource(''); setNotice(''); setReview(false);
  }
  function discard() {
    (sourceKind === 'printer' ? setPrinterDrafts : setBackupDrafts)({});
    setReview(false); setRestoreSource(''); setNotice(''); setError(undefined);
  }
  function activateSource(kind: SourceKind) {
    setSourceKind(kind); setReview(false); setNotice(''); setError(undefined);
  }
  function keyDown(event: React.KeyboardEvent) {
    event.stopPropagation();
    if ((event.target as HTMLElement).closest('dialog[open]')) return;
    if (window.matchesPrimaryShortcut?.(event.nativeEvent, 'KeyS', 's')) event.preventDefault();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (tools) { setTools(undefined); return; }
      if (restorePreview) { setRestorePreview(undefined); return; }
      if (document.fullscreenElement && dialog.current?.contains(document.fullscreenElement)) { void document.exitFullscreen().catch(() => {}); return; }
      if (editingEndpoint && !replaceAction) { setEditingEndpoint(false); endpointEditor.current?.focus(); return; }
      if (replaceAction) setReplaceAction(undefined);
      else if (fileMenu.current?.open) closeFileMenu(true);
      else if (review) setReview(false);
      else if (!busy) setOpen(false);
    }
    if (event.key !== 'Tab') return;
    const focusRoot = document.fullscreenElement && dialog.current?.contains(document.fullscreenElement) ? document.fullscreenElement : tools || restorePreview || replaceAction ? dialog.current?.querySelector('[role="alertdialog"]') : dialog.current;
    const controls = Array.from(focusRoot?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, a[href], iframe, [tabindex="0"]') ?? [])
      .filter(element => element.getClientRects().length > 0 && !element.closest('[inert]') && !element.closest('details:not([open]) > :not(summary)'));
    const first = controls[0], last = controls.at(-1);
    if (!controls.includes(document.activeElement as HTMLElement)) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
    else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
  function resizePanel(width: number) {
    const available = (workspace.current?.clientWidth ?? 1040) - 4 - 320;
    setEditorWidth(Math.max(MIN_SIDE_WIDTH, Math.min(MAX_SIDE_WIDTH, available, width)));
  }
  function separator() {
    const width = editorWidth;
    return <div className="printerConfig__separator" role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label={t.resizeEditor} aria-valuenow={width}
      aria-valuemin={MIN_SIDE_WIDTH} aria-valuemax={MAX_SIDE_WIDTH}
      onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, width }; }}
      onPointerMove={event => { const start = drag.current; if (start) resizePanel(start.width - (event.clientX - start.x)); }}
      onPointerUp={event => { drag.current = undefined; if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
      onPointerCancel={() => { drag.current = undefined; }}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault(); resizePanel(width + (event.key === 'ArrowRight' ? -10 : 10));
        } else if (event.key === 'Home') { event.preventDefault(); resizePanel(DEFAULT_SIDE_WIDTH); }
      }} />;
  }
  function showValue(param: PrinterParam | undefined, absent: string) {
    return param ? (param.value === '' ? t.emptyValue : param.value) : absent;
  }
  function renderEditor(param: PrinterParam) {
    const value = drafts[param.key] ?? param.value;
    const issue = validatePrinterValue(param, value, language);
    const editable = isPrinterParamEditable(param);
    const options = param.type === 'Sta' ? language?.states[param.attributes.stateType] : undefined;
    const constraints = [
      param.attributes.min !== undefined ? t.minimumLabel + ': ' + param.attributes.min : '',
      param.attributes.max !== undefined ? t.maximumLabel + ': ' + param.attributes.max : '',
      param.attributes.interval !== undefined ? t.increment + ': ' + param.attributes.interval : '',
    ].filter(Boolean).join(' · ');
    const inputProps = {
      id: 'printerParamValue', disabled: Boolean(busy) || !editable,
      value, 'aria-invalid': editable && Boolean(issue),
      'aria-describedby': [constraints && 'printerParamConstraints', (!editable || issue) && 'printerParamHelp'].filter(Boolean).join(' '),
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => updateValue(param, event.target.value),
    };
    return <section className="printerConfig__editor" aria-labelledby="printerParamTitle">
      <h3 id="printerParamTitle">{param.path.at(-1)}</h3>
      {language?.labels[param.path.at(-1)!] && <p className="printerConfig__muted">{language.labels[param.path.at(-1)!]}</p>}
      <code className="printerConfig__path" title={param.path.join('/')}>{param.path.join(' / ')}</code>
      <dl className="printerConfig__sourceValues">
        {live && <div><dt title={live.name}>{!liveCurrent ? t.lastPrinter : t.atPrinter}</dt><dd data-printer-value>{showValue(printerParam, t.absentPrinter)}</dd></div>}
        {backup && <div><dt title={backup.name}>{t.atBackup}</dt><dd data-backup-value>{showValue(savedParam, t.absentBackup)}</dd></div>}
      </dl>
      <label id="printerParamValueLabel" htmlFor="printerParamValue">{t.newValue}</label>
      <div className="printerConfig__valueControl">
      {options?.length ? <MaterialSelect key={param.key} id="printerParamValue" labelId="printerParamValueLabel" value={value} options={options.map(option => ({ value: option.value, label: option.label + ' (' + option.value + ')' }))}
        disabled={inputProps.disabled} invalid={inputProps['aria-invalid']} describedBy={inputProps['aria-describedby']} onChange={next => updateValue(param, next)} />
        : param.type === 'Str' && /[\r\n]/.test(param.value) ? <textarea {...inputProps} className="textarea" rows={Math.min(6, Math.max(2, value.split('\n').length))} spellCheck={false} />
        : <input {...inputProps} className="input" type="text" inputMode={param.type === 'Num' || param.type === 'Sta' ? 'numeric' : 'text'} spellCheck={false} />}
      <button className="btn btn--tonal btn--icon printerConfig__revert" type="button" aria-label={t.revert} title={t.revert} disabled={Boolean(busy) || !Object.hasOwn(drafts, param.key)} onClick={() => updateValue(param, param.value)}><PrinterIcon name="undo" /></button>
      </div>
      <div className="printerConfig__valueMeta">
      {constraints && <p id="printerParamConstraints" className="printerConfig__muted printerConfig__constraints">{constraints}</p>}
      <span className={'printerConfig__parameterState' + (editable && issue ? ' is-invalid' : Object.hasOwn(drafts, param.key) ? ' is-modified' : '')}>
        {!editable ? t.viewOnly : issue ? t.invalidValue : Object.hasOwn(drafts, param.key) ? t.changed : t.unchanged}
      </span>
      </div>
      {(!editable || issue) && <p id="printerParamHelp" className={editable && issue ? 'printerConfig__fieldError' : 'printerConfig__muted'}>
        {!editable ? t.readonly : issue ? t[issue] : t.editHint}
      </p>}
      {backup && bridge && <div className="printerConfig__parameterActions"><button className="btn btn--text" type="button" disabled={Boolean(busy) || !endpointValid || !savedParam || savedParam.hasChildren || !['Num', 'Sta', 'Str'].includes(savedParam.type)}
        title={!savedParam ? t.absentBackup : t.restore} onClick={() => void restoreSelectedParameter()}>{t.restore}</button></div>}
      <details className="printerConfig__technical appDisclosure">
        <summary>{t.technical}</summary>
        <dl className="printerConfig__metadata">
          <div><dt>{t.fullPath}</dt><dd>{param.path.join('/')}</dd></div>
          <div><dt>{t.type}</dt><dd>{param.type}</dd></div>
          {Object.entries(param.attributes).map(([key, entry]) => <div key={key}>
            <dt>{key === 'def' ? t.default : key === 'stateType' ? t.options : key === 'flags' ? t.flags : key === 'min' ? t.min : key === 'max' ? t.max : key}</dt><dd>{entry}</dd>
          </div>)}
        </dl>
      </details>
    </section>;
  }

  const status = configurationStatus({ errorScope: error?.scope, busy, error: Boolean(error), notice, invalid, xmlPrimary, bridge: Boolean(bridge), liveCurrent, live: Boolean(live), changes: changes.length });
  const statusText = (key: string) => key ? t[key as keyof typeof t] : '';
  const errorLabel = statusText(status.errorLabel), busyStatus = statusText(status.busyStatus), noticeStatus = statusText(status.noticeStatus), disabledReason = statusText(status.disabledReason);
  const lastRead = live ? live.name + ' · ' + new Date(live.readAt).toLocaleString() : '';
  const sourceName = sourceKind === 'printer' ? live?.name : backup?.name;
  const otherCount = sourceKind === 'printer' ? backupChanges.length : printerChanges.length;
  const countForm = new Intl.PluralRules(t === words.ru ? 'ru' : 'en').select(changes.length);
  const countLabel = (countForm === 'one' ? t.pendingOne : countForm === 'few' ? t.pendingFew : t.pendingMany).replace('{count}', String(changes.length));
  const refreshing = view === 'jobs' ? jobsRefreshing : view === 'web' ? webLoading : busy === 'read' || busy === 'restore';
  const refreshLabel = view === 'web' ? (t === words.ru ? 'Обновить' : 'Reload')
    : view === 'jobs' ? (t === words.ru ? 'Обновить список' : 'Refresh list')
    : (t === words.ru ? 'Прочитать настройки' : 'Read settings');
  if (!open) return null;
  const settingsError = error && <div className="printerConfig__settingsError">
    <p className="printerConfig__fieldError" role="alert">{errorLabel}. {formatPrinterError(error.message, t === words.ru)}</p>
    <details className="printerConfig__errorDetails appDisclosure">
      <summary>{t === words.ru ? 'Подробности ошибки' : 'Error details'}</summary>
      <pre>{error.message}</pre>
    </details>
  </div>;
  return <div className="modal printerConfigModal" onKeyDown={keyDown}>
    <div className="modal__backdrop" onClick={() => { if (!busy && !replaceAction) setOpen(false); }} />
    <div ref={dialog} className="modal__card surface-card printerConfig" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="printerConfigTitle">
      <header className="modal__header printerConfig__header">
        <div className="printerConfig__identity"><h2 id="printerConfigTitle" className="modal__title">{t.title}</h2></div>
        {bridge && <div className="printerConfig__endpointSummary">
            <PrinterPicker endpoint={{ host: endpoint.host.trim(), port: Number(endpoint.port) }} profiles={profiles} russian={t === words.ru} disabled={Boolean(busy)} triggerRef={printerPicker} closeWhen={editingEndpoint || Boolean(tools) || fileMenuOpen} contextKey={view}
              onOpen={() => { setEditingEndpoint(false); closeFileMenu(); }}
              onSelect={profile => switchEndpoint({ host: profile.host, port: String(profile.port) })}
              onManage={() => { printerPicker.current?.focus({ preventScroll: true }); setTools('profiles'); }} />
            <button ref={endpointEditor} className="btn btn--text printerConfig__endpointEdit" type="button" aria-label={t.editConnection} title={t.editConnection} aria-expanded={editingEndpoint} aria-controls="printerAddressPopover" aria-haspopup="dialog" disabled={Boolean(busy)} onClick={() => { closeFileMenu(); setEditingEndpoint(value => !value); }}><PrinterIcon name="editConnection" /></button>
          </div>}
        <button className="btn btn--text modal__close" type="button" aria-label={t.close} disabled={Boolean(busy) || Boolean(replaceAction)} onClick={() => setOpen(false)}>
          <img className="iconButton__icon" src="/resourses/Icons/close_24dp.svg" alt="" aria-hidden="true" />
        </button>
      </header>
      <div className="printerConfig__navigation">
      {bridge?.listJobs && <div className="fieldFilter snLengthSelector printerConfig__views" role="group" aria-label={t.title}>
        <button className={'fieldFilter__button' + (view === 'settings' ? ' fieldFilter__button--active' : '')} type="button" disabled={Boolean(busy)} aria-label={t === words.ru ? 'Настройки' : 'Settings'} aria-pressed={view === 'settings'} onClick={() => { setEditingEndpoint(false); setView('settings'); }}>{t === words.ru ? 'Настройки' : 'Settings'}</button>
        <button className={'fieldFilter__button' + (view === 'jobs' ? ' fieldFilter__button--active' : '')} type="button" disabled={Boolean(busy)} aria-label={t === words.ru ? 'Шаблоны' : 'Templates'} aria-pressed={view === 'jobs'} onClick={() => { setEditingEndpoint(false); setView('jobs'); }}><span>{t === words.ru ? 'Шаблоны' : 'Templates'}</span>{printerJobs?.target === target && <span className="fieldFilter__count">{printerJobs.jobs.length}</span>}</button>
        <button className={'fieldFilter__button' + (view === 'web' ? ' fieldFilter__button--active' : '')} type="button" disabled={Boolean(busy)} aria-label={t === words.ru ? 'Веб-монитор' : 'Web monitor'} aria-pressed={view === 'web'} onClick={() => { setEditingEndpoint(false); setView('web'); }}>{t === words.ru ? 'Веб-монитор' : 'Web monitor'}</button>
      </div>}
        <div className="printerConfig__actions">
        {bridge && <PrinterButton className={'btn btn--text printerConfig__refresh' + (refreshing ? ' is-loading' : '')} type="submit" form="printerConnectionForm" aria-label={refreshLabel} title={refreshLabel} aria-busy={refreshing} disabled={Boolean(busy) || !(view === 'web' ? hostValid : endpointValid)}><PrinterIcon name="refresh" /></PrinterButton>}
          <details ref={fileMenu} className="printerConfig__fileMenu" onToggle={event => setFileMenuOpen(event.currentTarget.open)}>
            <summary className="btn btn--text" aria-label={t.more} title={t.more} aria-disabled={Boolean(busy)} aria-haspopup="menu" aria-expanded={fileMenuOpen} aria-controls="printerConfigFileMenu" onClick={event => { if (busy) event.preventDefault(); }}>
              <PrinterIcon name="more" />
            </summary>
            <div id="printerConfigFileMenu" className="inspectorPopover inspectorObjectMenu" role="menu" aria-label={t.more} onKeyDown={fileMenuKeyDown}>
              {view === 'settings' && <>
              <button className="inspectorMenuItem" role="menuitem" type="button" disabled={Boolean(busy)} onClick={() => { closeFileMenu(true); configInput.current?.click(); }}><PrinterIcon name="open" />{t.import}</button>
              <button className="inspectorMenuItem" role="menuitem" type="button" disabled={Boolean(busy) || !configuration || invalid} onClick={() => { closeFileMenu(true); exportBackup(); }}><PrinterIcon name="save" />{t.backup}</button>
              <button className="inspectorMenuItem" role="menuitem" type="button" disabled={Boolean(busy)} title={t.labelsHint} onClick={() => { closeFileMenu(true); languageInput.current?.click(); }}><PrinterIcon name="description" />{t.labels}</button>
              {changes.length > 0 && <button className="inspectorMenuItem" role="menuitem" type="button" disabled={Boolean(busy)} aria-expanded={review} aria-controls="printerChangeReview" onClick={() => { closeFileMenu(true); setReview(value => !value); }}><PrinterIcon name="description" />{t.review}</button>}
              {backup && <button className="inspectorMenuItem" role="menuitem" type="button" disabled={Boolean(busy) || !bridge || !endpointValid} onClick={() => { closeFileMenu(true); void prepareRestoreMany(); }}><PrinterIcon name="undo" />{t === words.ru ? 'Восстановить параметры' : 'Restore parameters'}</button>}
              </>}
              {view === 'jobs' && <>
                <button className="inspectorMenuItem" role="menuitem" type="button" disabled={Boolean(busy) || !endpointValid} onClick={() => { closeFileMenu(true); window.dispatchEvent(new CustomEvent('glyph:printer-jobs-command', { detail: 'backup' })); }}><PrinterIcon name="save" />{t === words.ru ? 'Создать копию' : 'Create backup'}</button>
                <button className="inspectorMenuItem" role="menuitem" type="button" disabled={Boolean(busy) || !endpointValid} onClick={() => { closeFileMenu(true); window.dispatchEvent(new CustomEvent('glyph:printer-jobs-command', { detail: 'restore' })); }}><PrinterIcon name="open" />{t === words.ru ? 'Восстановить из копии' : 'Restore backup'}</button>
              </>}
              <button className="inspectorMenuItem" role="menuitem" type="button" disabled={Boolean(busy)} onClick={() => { closeFileMenu(true); setTools('activity'); }}><PrinterIcon name="description" />{t === words.ru ? 'Журнал' : 'Activity'}</button>
            </div>
          </details>
        </div>
      </div>
      {bridge ? <>
        <form id="printerConnectionForm" hidden onSubmit={event => { event.preventDefault(); if (busy) return; setEditingEndpoint(false); if (view === 'web') { if (hostValid) setMonitorRefreshKey(value => value + 1); } else if (endpointValid) { if (view === 'jobs') setJobsRefreshKey(value => value + 1); else void readConfiguration(); } }} />
        <PrinterAddressPopover open={editingEndpoint} endpoint={endpoint} anchor={endpointEditor} russian={t === words.ru} busy={Boolean(busy)} validHost={isIpAddress}
          onClose={returnFocus => { setEditingEndpoint(false); if (returnFocus) endpointEditor.current?.focus({ preventScroll: true }); }}
          onSave={switchEndpoint} />
      </> : <p className="printerConfig__message">{t.desktop}</p>}
      {bridge && view !== 'web' && !endpointValid && <p className="printerConfig__fieldError">{t.endpoint}</p>}
      <PrinterWebMonitor host={endpoint.host.trim()} valid={hostValid} active={view === 'web'} refreshKey={monitorRefreshKey} russian={t === words.ru} onLoadingChange={setWebLoading} />
      {bridge?.listJobs && <PrinterJobsPanel key={target} endpoint={{ host: endpoint.host.trim(), port: Number(endpoint.port) }} valid={endpointValid} refreshKey={jobsRefreshKey}
        hidden={view !== 'jobs'} jobs={printerJobs?.target === target ? printerJobs.jobs : undefined} onJobsChange={jobs => { updateJobs(jobs); setError(previous => previous?.scope === 'jobs' ? undefined : previous); }}
        onBusyChange={value => setBusy(value ? 'jobs' : null)} onReadingChange={setJobsRefreshing} onOpened={() => setOpen(false)} />}
      {view === 'settings' && <>
      <input ref={configInput} type="file" accept=".xml,.ini,application/xml,text/xml" hidden aria-label={t.import}
        onChange={event => { void importXml(event.target.files?.[0]); event.target.value = ''; }} />
      <input ref={languageInput} type="file" accept=".xml,application/xml,text/xml" hidden aria-label={t.labels}
        onChange={event => { void importXml(event.target.files?.[0], true); event.target.value = ''; }} />
      {configuration ? <>
          {settingsError}
          <div className="printerConfig__filters">
            <SearchField className="printerConfig__searchField" inputClassName="printerConfig__search" value={search} onChange={setSearch} label={t.search} clearLabel={t.clearSearch} />
            <button className="btn printerConfig__changesFilter" type="button" aria-pressed={onlyChanges} onClick={() => setOnlyChanges(value => !value)}><span className="printerConfig__filterIcon" aria-hidden="true" /><span>{t.onlyChanges}</span></button>
          </div>
      <div ref={workspace} className="printerConfig__workspace"
        style={{ '--printerConfig-editor-width': editorWidth + 'px' } as React.CSSProperties}>
        <section className="printerConfig__parameters" aria-label={t.all}>
          <div className="printerConfig__list">
            <PrinterConfigTree rows={rows} selected={selected} drafts={drafts} language={language} labels={t} onSelect={setSelected}
              onToggle={key => (search.trim() || onlyChanges ? setFilteredCollapsed : setCollapsed)(previous => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next; })} />
            {!rows.length && <p className="printerConfig__emptyResults">{t.noResults}</p>}
          </div>
        </section>
        {separator()}
        {selectedParam ? renderEditor(selectedParam) : <section className="printerConfig__editor printerConfig__muted">{t.selectParameter}</section>}
      </div></> : <div className="printerConfig__empty">{settingsError ?? t.empty}</div>}
      <div className="printerConfig__footerDock">
      {review && changes.length > 0 && <section id="printerChangeReview" className="printerConfig__review" aria-label={t.pending}>
        {restoreSource && <p className="printerConfig__restoreSource">{t.restoreSource}: {restoreSource}</p>}
        <table><thead><tr><th>{t.parameter}</th><th>{t.old}</th><th>{t.next}</th></tr></thead><tbody>
          {changes.map(({ param, value, error: issue }) => <tr key={param.key}><th><code>{param.path.join('/')}</code></th><td><pre>{param.value === '' ? t.emptyValue : param.value}</pre></td><td><pre>{value === '' ? t.emptyValue : value}</pre>{issue && <span className="printerConfig__fieldError">{t[issue]}</span>}</td></tr>)}
        </tbody></table>
      </section>}
      <footer className="printerConfig__footer">
        <div className="printerConfig__footerState">
          <div className="printerConfig__footerSummary">
            <PrinterIcon name={sourceKind === 'backup' ? 'open' : 'printer'} />
            <div className="printerConfig__changeState"><strong className="printerConfig__changeSummary" data-pending-count={changes.length} title={changes.length ? countLabel : t.noChanges}>{changes.length ? countLabel : t.noChanges}</strong>{otherCount > 0 && <span className="printerConfig__muted printerConfig__otherChanges" title={t.pendingOther}>{t.pendingOther}</span>}</div>
            <div className="printerConfig__snapshot">
              {live && backup && <PrinterButton className={'btn ' + (sourceKind === 'printer' ? 'btn--tonal' : 'btn--text')} type="button" disabled={Boolean(busy)}
                aria-pressed={sourceKind === 'printer'} title={live.name} onClick={() => activateSource('printer')}>{t.live}{printerChanges.length ? ' · ' + printerChanges.length : ''}</PrinterButton>}
              {backup && live && <PrinterButton className={'btn ' + (sourceKind === 'backup' ? 'btn--tonal' : 'btn--text')} type="button" disabled={Boolean(busy)}
                aria-pressed={sourceKind === 'backup'} title={backup.name} onClick={() => activateSource('backup')}>{t.snapshot}{backupChanges.length ? ' · ' + backupChanges.length : ''}</PrinterButton>}
              <span className="printerConfig__sourceName printerConfig__footerSummaryValue" role="status" hidden={Boolean(live && backup && sourceKind === 'printer' && liveCurrent && !busy)} title={sourceKind === 'printer' ? lastRead : sourceName}>{busyStatus || (sourceKind === 'backup' ? backup?.name ?? t.noSource : liveCurrent && live ? t.live : live ? t.lastPrinter : t.notRead)}</span>
            </div>
          </div>
          {noticeStatus && <div className="printerConfig__status" role="status" title={noticeStatus}>{noticeStatus}</div>}
          {bridge && changes.length > 0 && disabledReason && !error && !busy && disabledReason !== t.notSent && disabledReason !== noticeStatus && <div className="printerConfig__muted">{disabledReason}</div>}
        </div>
        <div className="modal__actions printerConfig__footerActions">
          <button className="btn btn--text" type="button" disabled={Boolean(busy) || !changes.length} onClick={discard}>{t.discard}</button>
          <PrinterButton className="btn btn--primary" type="button" disabled={xmlPrimary ? Boolean(busy) || !configuration || invalid : !canApply} title={disabledReason} onClick={() => { if (xmlPrimary) exportBackup(); else void applyChanges(); }}>{xmlPrimary ? t.backup : busy === 'apply' ? t.applying : t.apply}</PrinterButton>
        </div>
      </footer>
      </div>
      </>}
      {tools && <PrinterWorkspaceTools mode={tools} endpoint={{ host: endpoint.host.trim(), port: Number(endpoint.port) }} profiles={profiles} russian={t === words.ru} onProfiles={setProfiles} onSelect={(profile: PrinterProfile) => { switchEndpoint({ host: profile.host, port: String(profile.port) }); setTools(undefined); }} onClose={() => setTools(undefined)} />}
      {restorePreview && <div className="printerTools__backdrop"><section className="modal__card surface-card appDialogControls printerTools" role="alertdialog" aria-modal="true" aria-label={t === words.ru ? 'Восстановить параметры' : 'Restore parameters'}>
        <header className="modal__topline"><h3 className="modal__title">{t === words.ru ? 'Восстановить параметры' : 'Restore parameters'}</h3><ModalCloseButton label={t.close} onClick={() => setRestorePreview(undefined)} /></header>
        <div className="printerConfig__restoreList">{restorePreview.entries.length ? restorePreview.entries.map(entry => <label className="printerConfig__restoreOption" key={entry.key}>
          <input className="appCheckbox" type="checkbox" disabled={Boolean(entry.issue)} checked={restoreKeys.includes(entry.key)} onChange={event => setRestoreKeys(previous => event.target.checked ? [...previous, entry.key] : previous.filter(key => key !== entry.key))} />
          <span>{entry.path.join(' / ')}<small>{entry.current?.value ?? '—'} → {entry.value}</small>{entry.issue && <small className="printerConfig__fieldError">{entry.issue === 'missing' ? t.restoreMissing : entry.issue === 'type' ? t.restoreType : entry.issue === 'readonly' ? t.restoreReadonly : t.restoreInvalid}</small>}</span>
        </label>) : <p className="printerConfig__muted">{t === words.ru ? 'Все значения совпадают' : 'All values match'}</p>}</div>
        <div className="modal__actions"><button className="btn btn--text" type="button" onClick={() => setRestorePreview(undefined)}>{t.cancel}</button><button className="btn btn--primary" type="button" disabled={!restoreKeys.length} onClick={stageRestoreMany}>{t === words.ru ? 'Подготовить' : 'Prepare'}{restoreKeys.length ? ' · ' + restoreKeys.length : ''}</button></div>
      </section></div>}
      {replaceAction && <div className="printerTools__backdrop" onPointerDown={event => { if (event.target === event.currentTarget) setReplaceAction(undefined); }}><section className="modal__card surface-card appDialogControls printerTools printerConfig__replace" role="alertdialog" aria-modal="true" aria-label={t.replaceTitle}>
        <header className="modal__topline">
          <h3 className="modal__title">{t.replaceTitle}</h3>
          <ModalCloseButton label={t.close} onClick={() => setReplaceAction(undefined)} />
        </header>
        <p>{t.source}: {replaceAction.kind === 'read' ? t.live : t.snapshot}</p><p>{t.replaceText}</p>
        <div className="modal__actions"><button className="btn btn--text" type="button" onClick={() => setReplaceAction(undefined)}>{t.cancel}</button>
          <button className="btn btn--tonal btn--danger" type="button" onClick={() => { if (replaceAction.kind === 'read') void readConfiguration(true); else void importXml(replaceAction.file, false, true); }}>{t.replace}</button></div>
      </section></div>}
    </div>
  </div>;
}
