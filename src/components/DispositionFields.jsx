import { REFERRAL_OPTIONS } from '../constants';
import { dispositionInputs } from '../disposition';
import DateField from './DateField';

export default function DispositionFields({ record, errors, onChange, fromOpts, remarksText, modified = () => undefined }) {
  const disposition = dispositionInputs(record, errors);
  return (
    <div className="form-section">
      <div className="form-section__title">Disposition</div>
      <small className="disposition-hint">
        Both groups are optional. For a referral, fill in Referred to and Date Referred.
        For an action, fill in Action Taken, Concerned Units and Date Sent.
      </small>
      <fieldset className="disposition-group">
        <legend>Referral</legend>
        <div className="modal__grid">
          <label className="modal__span">
            <span className="disposition-label">Referred to</span>
            <select
              {...disposition('referredTo')}
              data-modified={modified('referredTo')} value={record.referredTo || ''}
              onChange={(e) => onChange('referredTo', e.target.value)}
            >
              <option value="">Select a unit</option>
              {REFERRAL_OPTIONS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
            </select>
          </label>
          <label>
            Date Referred Mode
            <select
              data-modified={modified('dateReferredMode')} value={record.dateReferredMode}
              onChange={(e) => {
                onChange('dateReferredMode', e.target.value);
                onChange('dateReferred', '');
              }}
            >
              <option value="DATE">Date Picker</option>
              <option value="TEXT">User Input</option>
            </select>
          </label>
          <label>
            <span className="disposition-label">Date Referred</span>
            <DateField
              type={record.dateReferredMode === 'TEXT' ? 'text' : 'date'}
              placeholder={record.dateReferredMode === 'TEXT' ? 'Enter date referred' : undefined}
              {...disposition('dateReferred')}
              data-modified={modified('dateReferred')} value={record.dateReferred || ''}
              onChange={(e) => onChange('dateReferred', e.target.value)}
            />
          </label>
        </div>
      </fieldset>
      <fieldset className="disposition-group">
        <legend>Action</legend>
        <div className="modal__grid">
          <label>
            <span className="disposition-label">Action Taken</span>
            <select
              {...disposition('actionTaken')}
              data-modified={modified('actionTaken')} value={record.actionTaken || ''}
              onChange={(e) => onChange('actionTaken', e.target.value)}
            >
              <option value="">Select Action</option>
              <option value="DRAFTED">Drafted</option>
              <option value="DISSEMINATED">Disseminated</option>
              <option value="FILED">Filed</option>
              <option value="User Input">User Input</option>
            </select>
          </label>
          <label>
            <span className="disposition-label">Concerned Units</span>
            <select aria-label="Concerned Units"
              {...disposition('concernedUnits')}
              data-modified={modified('concernedUnits')} value={record.concernedUnits || ''}
              onChange={(e) => onChange('concernedUnits', e.target.value)}
            >
              <option value="">Select a Unit</option>
              {fromOpts.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
          {record.actionTaken === 'User Input' && (
            <label className="modal__span">
              <span className="disposition-label">Action Taken (Custom)</span>
              <input
                type="text"
                placeholder="Enter action taken"
                {...disposition('actionTakenCustom')}
                data-modified={modified('actionTakenCustom')} value={record.actionTakenCustom || ''}
                onChange={(e) => onChange('actionTakenCustom', e.target.value)}
              />
            </label>
          )}
          {record.concernedUnits === 'User Input' && (
            <label className="modal__span">
              <span className="disposition-label">Concerned Units (Custom)</span>
              <input
                type="text"
                placeholder="Enter concerned units"
                {...disposition('concernedUnitsCustom')}
                data-modified={modified('concernedUnitsCustom')} value={record.concernedUnitsCustom || ''}
                onChange={(e) => onChange('concernedUnitsCustom', e.target.value)}
              />
            </label>
          )}
          <label>
            Date Sent Mode
            <select
              data-modified={modified('dateSentMode')} value={record.dateSentMode || 'DATE'}
              onChange={(e) => {
                onChange('dateSentMode', e.target.value);
                onChange('dateSent', '');
              }}
            >
              <option value="DATE">Date Picker</option>
              <option value="TEXT">User Input</option>
            </select>
          </label>
          <label>
            <span className="disposition-label">Date Sent</span>
            <DateField
              type={(record.dateSentMode || 'DATE') === 'DATE' ? 'date' : 'text'}
              placeholder={(record.dateSentMode || 'DATE') === 'DATE' ? '' : 'Enter date sent'}
              {...disposition('dateSent')}
              data-modified={modified('dateSent')} value={record.dateSent || ''}
              onChange={(e) => onChange('dateSent', e.target.value)}
            />
          </label>
        </div>
      </fieldset>
      <div className="modal__grid">
        <div className="modal__span form-panel__checkboxes form-panel__checkboxes--modal">
          <span>Remarks (Sent Through)</span>
          {[
            { key: 'remarksEmail', label: 'Email' },
            { key: 'remarksViber', label: 'Viber' },
            { key: 'remarksHardCopy', label: 'Hard Copy' },
          ].map(({ key, label }) => (
            <label key={key}>
              <input
                type="checkbox"
                data-modified={modified(key)} checked={Boolean(record[key])}
                disabled={Boolean(record.remarksCustom)}
                onChange={(e) => onChange(key, e.target.checked)}
              />
              {label}
            </label>
          ))}
          <label>
            <input
              type="checkbox"
              data-modified={modified('remarksCustom')} checked={Boolean(record.remarksCustom)}
              onChange={(e) => {
                onChange('remarksCustom', e.target.checked);
                if (e.target.checked) {
                  onChange('remarksEmail', false);
                  onChange('remarksViber', false);
                  onChange('remarksHardCopy', false);
                } else {
                  onChange('remarksCustomText', '');
                }
              }}
            />
            Others
          </label>
          {record.remarksCustom && (
            <input
              type="text"
              placeholder="Enter custom remark"
              data-modified={modified('remarksCustomText')} value={record.remarksCustomText || ''}
              onChange={(e) => onChange('remarksCustomText', e.target.value)}
              className="modal__span"
            />
          )}
          <div className="form-panel__remarks">Output: {remarksText || '-'}</div>
        </div>
      </div>
    </div>
  );
}
