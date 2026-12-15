import { useRef } from 'react';
import { isCalendarDate, toDisplayDate, toIsoDate } from '../utils';

// Keep the OS-localized date editor out of the text field. Only the calendar
// uses a native date input, and the API still receives ISO calendar dates.
export default function DateField({ type, value, onChange, ...props }) {
  const input = useRef(null);
  const picker = useRef(null);
  if (type !== 'date') return <input {...props} type={type} value={value} onChange={onChange} />;

  const complete = isCalendarDate(value);
  const display = toDisplayDate(value);
  const invalid = Boolean(value && !complete);
  const update = next => onChange({ target: { value: next } });

  function typeDate(event) {
    let next = event.target.value;
    if (isCalendarDate(next)) return update(next);
    if (!/^[\d/]*$/.test(next)) return;
    if (/^\d{8}$/.test(next)) next = next.replace(/^(\d\d)(\d\d)/, '$1/$2/');
    if (next.startsWith(display) && next.length > display.length && /\d$/.test(next)) {
      next = next.replace(/^(\d{2})(\d)$/, '$1/$2').replace(/^(\d{2}\/\d{2})(\d)$/, '$1/$2');
    }
    if (!/^\d{0,2}(?:\/\d{0,2}(?:\/\d{0,4})?)?$/.test(next)) return;
    const iso = toIsoDate(next);
    update(isCalendarDate(iso) ? iso : next);
  }

  return (
    <span className="date-field">
      <input {...props} ref={input} type="text" inputMode="numeric" autoComplete="off"
        placeholder="MM/DD/YYYY" value={display} onChange={typeDate}
        aria-invalid={props['aria-invalid'] || invalid}
        onKeyDown={event => {
          if (event.altKey && event.key === 'ArrowDown' && picker.current.showPicker) {
            event.preventDefault();
            picker.current.showPicker();
          }
        }}
      />
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="5" width="18" height="16" rx="3" />
        <path d="M7 2v6m10-6v6M3 11h18" />
      </svg>
      <input ref={picker} type="date" className="date-picker" tabIndex={-1}
        aria-label="Open calendar" disabled={props.disabled} value={complete ? value : ''}
        onClick={event => {
          if (event.currentTarget.showPicker) {
            event.preventDefault();
            event.currentTarget.showPicker();
          }
        }}
        onChange={event => {
          update(event.target.value);
          input.current.focus({ preventScroll: true });
        }}
      />
      {invalid && <small className="date-error">Use MM/DD/YYYY</small>}
    </span>
  );
}
