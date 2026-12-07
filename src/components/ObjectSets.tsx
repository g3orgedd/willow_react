import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PrinterIcon } from './PrinterIcon';
import './TemplateVersions.css';
import './ObjectSets.css';

type ObjectSetData = { fields: unknown[]; offsets: unknown[]; selected: string[] };
type ObjectSet = { id: string; name: string; data: ObjectSetData };
type ObjectSetRuntime = {
  getObjectSetEditorState?: () => { canInsert: boolean; selectionCount: number };
  captureObjectSet?: () => ObjectSetData;
  insertObjectSet?: (data: ObjectSetData) => void;
};

const storageKey = 'glyphXml.objectSets.v1';
const runtime = window as Window & ObjectSetRuntime;
const rust = () => (globalThis as typeof globalThis & { glyphRust?: { call(method: string, args: unknown): unknown } }).glyphRust;

function readObjectSets(): ObjectSet[] {
  if (rust()) return rust()!.call('objectSets.storageRead', { raw: localStorage.getItem(storageKey) }) as ObjectSet[];
  const sets: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
  if (!Array.isArray(sets)) throw new Error('storage');
  return sets.filter((set): set is ObjectSet => set && typeof set.id === 'string' && typeof set.name === 'string'
    && Array.isArray(set.data?.fields) && Array.isArray(set.data?.offsets) && Array.isArray(set.data?.selected));
}

function writeObjectSets(sets: ObjectSet[]) {
  if (rust()) {
    localStorage.setItem(storageKey, rust()!.call('objectSets.storageWrite', { serialized: JSON.stringify(sets) }) as string);
    return;
  }
  const serialized = JSON.stringify(sets);
  if (serialized.length > 1_000_000) throw new Error('storage');
  localStorage.setItem(storageKey, serialized);
}

const messages: Record<string, [ru: string, en: string]> = {
  duplicate: ['Набор с таким именем уже есть.', 'A set with this name already exists.'],
  selection: ['Выберите объекты на холсте.', 'Select objects on the canvas.'],
  template: ['Откройте шаблон.', 'Open a template.'],
  reference: ['В наборе отсутствует связанное поле или смещение даты.', 'A linked field or date offset is missing.'],
  unsupported: ['Набор содержит неподдерживаемые объекты.', 'The set contains unsupported objects.'],
  size: ['Набор не помещается в шаблон.', 'The set does not fit this template.'],
  storage: ['Не удалось сохранить наборы.', 'Could not save object sets.'],
};

export function ObjectSets() {
  const panel = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const saveAction = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [ru, setRu] = useState(false);
  const [sets, setSets] = useState<ObjectSet[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [editor, setEditor] = useState({ canInsert: false, selectionCount: 0 });
  const selected = sets.find(set => set.id === selectedId);

  useEffect(() => {
    const show = (event: Event) => {
      const button = (event as CustomEvent<HTMLButtonElement | null>).detail;
      if (!button) return;
      if (button === anchor) { close(); return; }
      setRu(document.documentElement.lang === 'ru');
      setSaving(false); setName(''); setError('');
      setEditor(runtime.getObjectSetEditorState?.() ?? { canInsert: false, selectionCount: 0 });
      try {
        const records = readObjectSets();
        setSets(records);
        setSelectedId(previous => records.some(set => set.id === previous) ? previous : records[0]?.id ?? '');
      } catch { setSets([]); setSelectedId(''); setError('storage'); }
      setAnchor(button);
    };
    const dismiss = () => setAnchor(null);
    window.addEventListener('glyph:open-object-sets', show);
    window.addEventListener('glyph:close-object-sets', dismiss);
    return () => {
      window.removeEventListener('glyph:open-object-sets', show);
      window.removeEventListener('glyph:close-object-sets', dismiss);
    };
  }, [anchor]);

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element || !anchor) return;
    const position = () => {
      if (!anchor.getClientRects().length || anchor.closest('[inert]')) { setAnchor(null); return; }
      const margin = 8;
      const gap = 6;
      const button = anchor.getBoundingClientRect();
      const rail = anchor.closest('#leftPanel[data-collapsed="true"]')?.getBoundingClientRect();
      const { width, height } = element.getBoundingClientRect();
      const below = button.bottom + gap;
      const above = button.top - gap - height;
      const left = rail ? rail.right + gap : button.left;
      const dropdownTop = below + height > innerHeight - margin && above >= margin ? above : below;
      const top = rail ? button.top : dropdownTop;
      element.style.left = `${Math.max(margin, Math.min(left, innerWidth - width - margin))}px`;
      element.style.top = `${Math.max(margin, Math.min(top, innerHeight - height - margin))}px`;
    };
    const dismissOutside = (event: Event) => {
      if (!(event.target instanceof Node) || element.contains(event.target) || anchor.contains(event.target)) return;
      setAnchor(null);
    };
    position();
    anchor.setAttribute('aria-expanded', 'true');
    element.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(element);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    window.addEventListener('pointerdown', dismissOutside, true);
    window.addEventListener('focusin', dismissOutside);
    return () => {
      anchor.setAttribute('aria-expanded', 'false');
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('pointerdown', dismissOutside, true);
      window.removeEventListener('focusin', dismissOutside);
    };
  }, [anchor]);

  useLayoutEffect(() => { if (saving) nameInput.current?.focus({ preventScroll: true }); }, [saving]);

  function close() {
    setAnchor(null);
    anchor?.focus({ preventScroll: true });
  }

  function cancelSave() {
    setSaving(false); setName(''); setError('');
    saveAction.current?.focus({ preventScroll: true });
  }

  function save() {
    const label = rust() ? rust()!.call('objectSets.storageLabel', { value: name }) as string : name.trim();
    if (!label || !runtime.captureObjectSet) return;
    try {
      const records = readObjectSets();
      if (rust()) rust()!.call('objectSets.storageCheckName', { folded: label.toLocaleLowerCase(), existingFolded: records.map(set => set.name.toLocaleLowerCase()) });
      else if (records.some(set => set.name.toLocaleLowerCase() === label.toLocaleLowerCase())) throw new Error('duplicate');
      const set = { id: crypto.randomUUID(), name: label, data: runtime.captureObjectSet() };
      const next = rust() ? rust()!.call('objectSets.storageAppend', { records, record: set }) as ObjectSet[] : [...records, set];
      writeObjectSets(next);
      setSets(next); setSelectedId(set.id); cancelSave();
    } catch (issue) { setError(issue instanceof Error && issue.message in messages ? issue.message : 'storage'); }
  }

  function remove() {
    if (!selected) return;
    try {
      const records = readObjectSets();
      const plan = rust() ? rust()!.call('objectSets.storageRemove', { records, id: selected.id }) as { records: ObjectSet[]; selectedId: string } : null;
      const index = plan ? -1 : records.findIndex(set => set.id === selected.id);
      const next = plan?.records ?? records.filter(set => set.id !== selected.id);
      writeObjectSets(next);
      setSets(next); setSelectedId(plan?.selectedId ?? (next[index] ?? next.at(-1))?.id ?? ''); setError('');
      panel.current?.focus({ preventScroll: true });
    } catch { setError('storage'); }
  }

  function insert() {
    if (!selected || !runtime.insertObjectSet) return;
    try {
      runtime.insertObjectSet(selected.data);
      close();
    } catch (issue) { setError(issue instanceof Error && issue.message in messages ? issue.message : 'unsupported'); }
  }

  const title = ru ? 'Наборы объектов' : 'Object sets';
  const deleteLabel = ru ? 'Удалить' : 'Delete';
  const plural = new Intl.PluralRules(ru ? 'ru' : 'en');
  const objectCount = (count: number) => {
    const form = plural.select(count);
    return `${count} ${ru ? form === 'one' ? 'объект' : form === 'few' ? 'объекта' : 'объектов' : form === 'one' ? 'object' : 'objects'}`;
  };
  if (!anchor) return null;

  return <div ref={panel} id="objectSetsPopover" className="inspectorPopover surface-card appDialogControls objectSets" role="dialog"
    aria-labelledby="objectSetsTitle" tabIndex={-1} onKeyDown={event => {
      if (event.key !== 'Tab') event.stopPropagation();
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
      event.preventDefault();
      if (saving) cancelSave();
      else close();
    }}>
    <h2 id="objectSetsTitle" className="inspectorPopover__title">{title}</h2>
    <div className="objectSets__list">
      {sets.length ? sets.map(set => (
        <button key={set.id} className={'templateVersions__row objectSets__row' + (set.id === selectedId ? ' is-selected' : '')}
          type="button" aria-pressed={set.id === selectedId} title={set.name} onClick={() => { setSelectedId(set.id); setError(''); }}>
          <PrinterIcon name="description" /><span className="objectSets__name">{set.name}</span><span className="objectSets__count">{objectCount(set.data.selected.length)}</span>
        </button>
      ))
        : <p className="objectSets__empty">{ru ? 'Нет наборов' : 'No sets'}</p>}
    </div>
    {saving && <form id="objectSetsForm" className="objectSets__save" onSubmit={event => { event.preventDefault(); save(); }}>
      <input ref={nameInput} className="input" type="text" value={name} maxLength={80}
        aria-label={ru ? 'Имя набора' : 'Set name'} placeholder={ru ? 'Имя набора' : 'Set name'} onChange={event => { setName(event.target.value); setError(''); }} />
    </form>}
    {error && <p className="printerConfig__fieldError" role="alert">{messages[error][ru ? 0 : 1]}</p>}
    <div className="modal__actions">
      <button ref={saveAction} className={saving ? 'btn btn--text' : 'btn btn--tonal'} type="button" disabled={!saving && !editor.selectionCount}
        onClick={saving ? cancelSave : () => { setSaving(true); setError(''); }}>
        {saving ? ru ? 'Отмена' : 'Cancel' : ru ? 'Сохранить набор' : 'Save set'}
      </button>
      <div className="objectSets__selectionActions">
        {!saving && <button className="btn btn--danger btn--icon objectSets__delete" type="button" disabled={!selected}
          aria-label={selected ? `${deleteLabel} «${selected.name}»` : deleteLabel} title={deleteLabel} onClick={remove}>
          <PrinterIcon name="delete" />
        </button>}
        <button className="btn btn--primary" type={saving ? 'submit' : 'button'} form={saving ? 'objectSetsForm' : undefined}
          disabled={saving ? !name.trim() : !selected || !editor.canInsert} onClick={saving ? undefined : insert}>
          {saving ? ru ? 'Сохранить' : 'Save' : ru ? 'Вставить' : 'Insert'}
        </button>
      </div>
    </div>
  </div>;
}
