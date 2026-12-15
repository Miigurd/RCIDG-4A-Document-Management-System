import { useRef } from 'react';

export default function SearchField({ value, onChange, ...props }) {
  const input = useRef(null);
  return (
    <div className="search-field">
      <input {...props} ref={input} className="toolbar__input" value={value}
        onChange={event => onChange(event.target.value)} />
      {value && (
        <button type="button" aria-label="Clear search" className="search-field__clear"
          onClick={() => { onChange(''); input.current.focus(); }}>×</button>
      )}
    </div>
  );
}
