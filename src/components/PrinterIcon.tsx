const assets = { fullscreen: 'printer/fullscreen_24dp.svg', fullscreenExit: 'printer/fullscreen_exit_24dp.svg', openInNew: 'printer/open_in_new_24dp.svg', description: 'printer/description_24dp.svg', open: 'upload_file_24dp.svg', save: 'printer/save_24dp.svg', search: 'search_24dp.svg', undo: 'undo_24dp.svg', more: 'more_vert_24dp.svg', refresh: 'printer/sync_24dp.svg', send: 'printer/send_24dp.svg', file: 'upload_file_24dp.svg', delete: 'delete_24dp.svg', download: 'arrow_downward_24dp.svg', editConnection: 'edit_24dp.svg' };
export function PrinterIcon({ name }: { name: keyof typeof assets | 'edit' | 'printer' }) {
  if (name === 'edit' || name === 'printer') return <svg className="iconButton__icon printerConfig__icon" viewBox={name === 'edit' ? '0 -960 960 960' : '0 0 24 24'} fill="currentColor" aria-hidden="true" focusable="false"><path d={name === 'edit'
    ? 'M200-200h57l391-391-57-57-391 391v57Zm-80 80v-170l584-584q24-24 57-24t57 24l56 56q24 24 24 57t-24 57L290-120H120Z'
    : 'M18 7V3H6v4H4a3 3 0 0 0-3 3v7h5v4h12v-4h5v-7a3 3 0 0 0-3-3h-2ZM8 5h8v2H8V5Zm8 14H8v-6h8v6Zm5-4h-3v-4H6v4H3v-5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v5Zm-3-5h2v2h-2v-2Z'} /></svg>;
  return <img className="iconButton__icon printerConfig__icon" src={'/resourses/Icons/' + assets[name]} alt="" aria-hidden="true" />;
}
