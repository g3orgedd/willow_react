import { ModalCloseButton } from './ModalCloseButton';

type TextPresetCard = {
  id: string;
  name: string;
  value?: string;
  values?: string[];
  mode: 'fixed' | 'user';
  maxCharacters?: string;
  printed: boolean;
};

const TEXT_PRESET_CARDS: TextPresetCard[] = [
  { id: 'gtin', name: 'GTIN', value: '00000000000000', mode: 'user', maxCharacters: '14', printed: false },
  { id: 'gtin2', name: 'GTIN2', value: '00000000000000', mode: 'user', maxCharacters: '14', printed: false },
  { id: 'box_counter', name: 'BOX_COUNTER', value: '00000', mode: 'user', maxCharacters: '5', printed: false },
  { id: 'weight', name: 'WEIGHT', value: '000000', mode: 'user', maxCharacters: '6', printed: false },
  { id: 'kripto', name: 'KRIPTO', value: '0000', mode: 'user', maxCharacters: '4', printed: false },
  { id: 'kripto2', name: 'KRIPTO2', value: '00000000000000000000000000000000000000000000', mode: 'user', maxCharacters: '44', printed: false },
  { id: 'sn', name: 'SN', values: ['000000', '0000000000000'], mode: 'user', maxCharacters: '6 / 13', printed: false },
  { id: 'c1', name: 'C1', value: '~101', mode: 'fixed', maxCharacters: '4', printed: false },
  { id: 'c2', name: 'C2', value: '21', mode: 'fixed', maxCharacters: '2', printed: false },
  { id: 'c3', name: 'C3', values: ['~d02991', '~d02993'], mode: 'fixed', maxCharacters: '7', printed: false },
  { id: 'c4', name: 'C4', value: '~d02992', mode: 'fixed', maxCharacters: '7', printed: false },
  { id: 'product_date', name: 'PRODUCT_DATE', value: '0000000000', mode: 'user', printed: true },
  { id: 'packing_date', name: 'PACKING_DATE', value: '0000000000', mode: 'user', printed: true },
  { id: 'expiration_date', name: 'EXPIRATION_DATE', value: '0000000000', mode: 'user', printed: true },
  { id: 'party', name: 'PARTY', value: '00000000', mode: 'user', printed: true },
  { id: 'r_num', name: 'R_NUM', value: '000', mode: 'user', printed: true },
  { id: 'team', name: 'TEAM', value: '00', mode: 'user', printed: true },
];

const TEXT_PRESET_GROUPS = [
  { id: 'Printed', printed: true, title: 'Printed fields' },
  { id: 'Service', printed: false, title: 'Service fields' },
] as const;

export function TextFieldModal() {
  return (
    <div id="textFieldModal" className="modal modal--text-field hidden" aria-hidden="true">
      <div className="modal__backdrop" data-modal-close="1"></div>
      <div
        className="modal__card modal__card--text-field surface-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="textFieldModalTitle"
        aria-describedby="textFieldModalSubtitle"
      >
        <div className="modal__header textFieldModal__header">
          <div className="modal__topline">
            <div className="modal__title" id="textFieldModalTitle">Add text field</div>
            <ModalCloseButton dismissAction="btnCancelTextField" />
          </div>
          <div className="modal__subtitle" id="textFieldModalSubtitle">
            Add a regular fixed text field or select one or more ready-made fields.
          </div>
        </div>

        <div className="fieldFilter snLengthSelector textFieldModes" role="radiogroup" aria-labelledby="textFieldModalTitle">
          <label className="fieldFilter__button textFieldMode fieldFilter__button--active" htmlFor="textFieldModeFixed">
            <input id="textFieldModeFixed" name="textFieldMode" type="radio" value="fixed" defaultChecked />
            <span id="textFieldModeFixedTitle">Fixed text</span>
          </label>
          <label className="fieldFilter__button textFieldMode" htmlFor="textFieldModePresets">
            <input id="textFieldModePresets" name="textFieldMode" type="radio" value="presets" />
            <span id="textFieldModePresetsTitle">Ready-made fields</span>
          </label>
        </div>

        <p id="textFieldModeFixedDescription" className="textFieldModal__hint">
          Place an editable fixed text field on the template.
        </p>

        <div id="textFieldPresetList" className="textFieldCatalog" hidden>
          {TEXT_PRESET_GROUPS.map((group) => (
            <section className="textPresetGroup" key={group.id} aria-labelledby={`textFieldGroup${group.id}`}>
              <h3 className="textPresetGroup__title" id={`textFieldGroup${group.id}`}>{group.title}</h3>
              <div className="textPresetList">
                {TEXT_PRESET_CARDS.filter((preset) => preset.printed === group.printed).map((preset) => (
                  <div className="textPresetCard" data-text-preset-row={preset.id} key={preset.id}>
                    <label className="textPresetCard__main" htmlFor={`textPreset-${preset.id}`}>
                      <input
                        id={`textPreset-${preset.id}`}
                        className="textPresetCard__checkbox"
                        type="checkbox"
                        data-text-preset={preset.id}
                        aria-describedby={`textPresetMeta-${preset.id}`}
                      />
                      <span className="textPresetCard__copy">
                        <span className="textPresetCard__heading">
                          <strong>{preset.name}</strong>
                          {preset.maxCharacters ? (
                            <span className="textPresetCard__limit"><span className="textPresetMaxLabel">Max</span>: {preset.maxCharacters}</span>
                          ) : null}
                          <span className="textPresetCard__status" data-text-preset-status={preset.id}></span>
                        </span>
                        <code
                          className="textPresetCard__preview"
                          data-text-preset-preview={preset.id}
                          title={preset.value ?? preset.values?.join(' / ')}
                          tabIndex={(preset.value?.length ?? 0) > 24 ? 0 : undefined}
                        >{preset.value ?? preset.values?.join(' / ')}</code>
                        <span className="textPresetCard__meta" id={`textPresetMeta-${preset.id}`}>
                          <span className={preset.mode === 'user' ? 'textPresetTypeUser' : 'textPresetTypeFixed'}>
                            {preset.mode === 'user' ? 'User entered' : 'Fixed'}
                          </span>
                          <span className={preset.printed ? 'textPresetPrintPrinted' : 'textPresetPrintHidden'}>
                            {preset.printed ? 'Printed' : 'Not printed'}
                          </span>
                        </span>
                      </span>
                    </label>
                    {preset.values ? (
                      <div className="textPresetCard__variantRow" data-text-preset-variant={preset.id} hidden>
                        <select
                          className="select textPresetCard__variant"
                          data-text-preset-value={preset.id}
                          data-menu-width="210"
                          defaultValue=""
                          disabled
                          aria-label={`${preset.name} value`}
                        >
                          <option value="">Select value</option>
                          {preset.values.map((value) => <option value={value} key={value}>{value}</option>)}
                        </select>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="modal__actions textFieldModal__actions">
          <div className="textFieldModal__feedback">
            <div id="textFieldSelectionCount" className="textFieldModal__count" role="status" aria-live="polite" hidden></div>
            <div id="textFieldPresetError" className="textFieldModal__error" role="alert"></div>
          </div>
          <button id="btnCancelTextField" className="btn btn--text" type="button">Cancel</button>
          <button id="btnConfirmTextField" className="btn btn--primary" type="button">Add</button>
        </div>
      </div>
    </div>
  );
}
