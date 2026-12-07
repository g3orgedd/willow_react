import { useRef } from 'react';

type SearchFieldProps = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  clearLabel: string;
  className?: string;
  inputClassName?: string;
};

// Shares the left-panel search's icon, field and clear-button styles.
export function SearchField({ value, onChange, label, clearLabel, className = '', inputClassName = '' }: SearchFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  return <div className={'panelSearchSlot leftPanelSearch__field appSearchField ' + className}>
    <img className="panelSearchIcon" src="/resourses/Icons/search_24dp.svg" alt="" aria-hidden="true" />
    <input ref={input} className={'input panelSearch ' + inputClassName} type="search" value={value} aria-label={label} placeholder={label}
      onChange={event => onChange(event.target.value)} onKeyDown={event => {
        if (event.key === 'Escape' && value && !event.nativeEvent.isComposing) {
          event.preventDefault(); event.stopPropagation(); onChange('');
        }
      }} />
    <button className="btn btn--text leftPanelSearch__close appSearchField__clear" type="button" hidden={!value} aria-label={clearLabel} title={clearLabel}
      onClick={() => { onChange(''); input.current?.focus({ preventScroll: true }); }}>
      <img className="btnIcon" src="/resourses/Icons/close_24dp.svg" alt="" aria-hidden="true" />
    </button>
  </div>;
}
