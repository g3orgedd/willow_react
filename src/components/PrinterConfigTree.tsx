import { useRef, useState } from 'react';
import type { PrinterConfigRow, PrinterLanguage } from '../utils/printerConfig';
import { getPrinterParamDisplayValue } from '../utils/printerConfig';

export function PrinterConfigTree({ rows, selected, drafts, language, labels, onSelect, onToggle }: {
  rows: PrinterConfigRow[]; selected: string; drafts: Record<string, string>; language?: PrinterLanguage;
  labels: { parameter: string; value: string; emptyValue: string; pending: string; all: string };
  onSelect(key: string): void; onToggle(key: string): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState('');
  const id = (row: PrinterConfigRow) => row.node.kind + ':' + row.node.key;
  const active = rows.find(row => id(row) === focused) ?? rows.find(row => row.node.kind === 'parameter' && row.node.key === selected) ?? rows[0];
  function focus(row: PrinterConfigRow | undefined) {
    if (!row) return;
    setFocused(id(row));
    const element = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-tree-key]') ?? [])
      .find(candidate => candidate.dataset.treeKey === id(row));
    element?.focus({ preventScroll: true });
    const list = root.current?.parentElement;
    if (list && element) {
      const area = list.getBoundingClientRect(), target = element.getBoundingClientRect();
      const headingHeight = root.current?.querySelector('.printerConfig__listHeading')?.getBoundingClientRect().height ?? 0;
      if (target.top < area.top + headingHeight) list.scrollTop += target.top - area.top - headingHeight;
      else if (target.bottom > area.bottom) list.scrollTop += target.bottom - area.bottom;
    }
  }
  return <div ref={root} className="printerConfig__tree" role="treegrid" aria-label={labels.all} aria-colcount={2} aria-rowcount={rows.length + 1}>
    <div className="printerConfig__listHeading" role="row" aria-rowindex={1}>
      <span role="columnheader">{labels.parameter}</span><span role="columnheader">{labels.value}</span>
    </div>
    {rows.map((row, index) => {
      const { node } = row;
      const isGroup = node.kind === 'group';
      const value = node.kind === 'parameter' ? drafts[node.key] ?? node.param.value : '';
      const displayValue = node.kind === 'parameter' ? getPrinterParamDisplayValue(node.param, value, language) : '';
      const modified = node.kind === 'parameter' && value !== node.param.value;
      return <div key={id(row)} role="row" aria-rowindex={index + 2} aria-level={row.depth + 1}
        aria-expanded={isGroup ? row.expanded : undefined} aria-selected={isGroup ? undefined : node.key === selected}
        className={'printerConfig__treeRow' + (isGroup ? ' printerConfig__groupRow' : ' printerConfig__row') + (!isGroup && node.key === selected ? ' is-selected' : '')}
        style={{ marginInlineStart: Math.min(row.depth, 6) * 12 + (isGroup ? 0 : 22) }}
        data-tree-key={id(row)} data-param-key={isGroup ? undefined : node.key} tabIndex={active === row ? 0 : -1}
        onFocus={() => setFocused(id(row))}
        onClick={() => { setFocused(id(row)); if (isGroup) onToggle(node.key); else onSelect(node.key); }}
        onKeyDown={event => {
          if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          if (event.key === 'ArrowDown') focus(rows[index + 1]);
          else if (event.key === 'ArrowUp') focus(rows[index - 1]);
          else if (event.key === 'Home') focus(rows[0]);
          else if (event.key === 'End') focus(rows.at(-1));
          else if (event.key === 'ArrowRight' && isGroup) { if (!row.expanded) onToggle(node.key); else focus(rows[index + 1]); }
          else if (event.key === 'ArrowLeft') {
            if (isGroup && row.expanded) onToggle(node.key);
            else focus(rows.find(candidate => candidate.node.kind === 'group' && candidate.node.key === row.parent));
          } else if (event.key === 'Enter' || event.key === ' ') { if (isGroup) onToggle(node.key); else onSelect(node.key); }
        }}>
        <span className="printerConfig__treeName" role="gridcell"
          title={node.path.join(' / ') + (language?.labels[node.path.at(-1)!] ? '\n' + language.labels[node.path.at(-1)!] : '')}>
          {isGroup ? <img className={'iconButton__icon printerConfig__chevron' + (row.expanded ? ' is-expanded' : '')}
            src="/resourses/Icons/keyboard_arrow_right.svg" alt="" aria-hidden="true" /> : null}
          <span className="printerConfig__rowName">{node.path.at(-1)}</span>
        </span>
        <span className="printerConfig__rowValue" role="gridcell" title={isGroup ? undefined : displayValue}>
          {modified && <span className="printerConfig__changed" aria-label={labels.pending}>●</span>}
          {!isGroup && (value === '' ? labels.emptyValue : displayValue)}
        </span>
      </div>;
    })}
  </div>;
}
