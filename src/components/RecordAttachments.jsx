import { useState } from 'react';
import { getRecordFileHref } from '../utils';

const fileKey = name => name.trim().normalize().toLowerCase();

export default function RecordAttachments({ record, onChange, token, disabled, readOnly }) {
  const { attachments = [], newFiles = [], removeFiles = [] } = record;
  const [error, setError] = useState('');

  const [dragging, setDragging] = useState(false);
  const [opening, setOpening] = useState('');

  // A normal link cannot send the in-memory credential. Fetch the document
  // first, then open the PDF locally or download the original document.
  const openFile = async (name, url) => {
    setOpening(url);
    const preview = /\.pdf$/i.test(name) ? window.open('about:blank', '_blank') : null;
    if (preview) preview.opener = null;
    setError('');
    try {
      const response = await fetch(getRecordFileHref(record.id, url), {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error();
      const href = URL.createObjectURL(await response.blob());
      setTimeout(() => URL.revokeObjectURL(href), 60000);
      if (preview) {
        preview.location.replace(href);
      } else {
        const link = document.createElement('a');
        link.href = href;
        link.download = name;
        link.click();
      }
    } catch {
      preview?.close();
      setError('Could not open ' + name + '. Please try again.');
    } finally { setOpening(''); }
  };

  const addFiles = files => {
    if (disabled || readOnly) return;
    const invalid = files.find(file => !/\.(pdf|docx)$/i.test(file.name));
    if (invalid) {
      setError(invalid.name + ' is unsupported. Select only PDF or DOCX files and try again.');
      return;
    }
    const next = [...newFiles];
    const names = new Set([
      ...attachments.filter(file => !removeFiles.includes(file.url)),
      ...newFiles,
    ].map(file => fileKey(file.name)));
    const duplicates = [];
    for (const file of files) {
      const key = fileKey(file.name);
      if (names.has(key)) {
        duplicates.push(file.name);
      } else {
        names.add(key);
        next.push(file);
      }
    }
    setError(duplicates.length ? 'Already selected or attached: ' + duplicates.join(', ') : '');
    if (next.length !== newFiles.length) onChange('newFiles', next);
  };

  return (
    <div className="modal__span record-attachment">
      <strong>Attachments</strong>
      <div aria-live="polite">
        {attachments.map(({ name, url }) => {
          const removed = removeFiles.includes(url);
          return (
            <div key={url} className="record-attachment__row">
              <button type="button" className="table__link" disabled={Boolean(opening)} onClick={() => openFile(name, url)}>
                {opening === url ? 'Opening… ' : ''}{name}
              </button>
              {removed && <small>Removed on save</small>}
              {!readOnly && (
                <button type="button" disabled={disabled}
                  aria-label={(removed ? 'Undo removal of ' : 'Remove ') + name}
                  onClick={() => {
                    if (removed && newFiles.some(file => fileKey(file.name) === fileKey(name))) {
                      setError('Remove the new copy of ' + name + ' before undoing this removal.');
                      return;
                    }
                    setError('');
                    onChange('removeFiles', removed
                      ? removeFiles.filter(value => value !== url) : [...removeFiles, url]);
                  }}>
                  {removed ? 'Undo' : 'Remove'}
                </button>
              )}
            </div>
          );
        })}
        {newFiles.map((file, index) => (
          <div key={index} className="record-attachment__row">
            <span>{file.name}</span>
            <small>New</small>
            <button type="button" disabled={disabled} aria-label={'Remove new file ' + file.name}
              onClick={() => {
                setError('');
                onChange('newFiles', newFiles.filter((_, i) => i !== index));
              }}>
              Remove
            </button>
          </div>
        ))}
        {readOnly && !attachments.length && 'No attachments'}
      </div>
      {!readOnly && (
        <label className="record-attachment__picker" data-dragging={dragging}
          onDragOver={event => { event.preventDefault(); if (!disabled) setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={event => {
            event.preventDefault();
            setDragging(false);
            addFiles(Array.from(event.dataTransfer.files));
          }}>
          <input className="record-attachment__input" type="file" accept=".pdf,.docx"
            aria-label="Add New File" multiple disabled={disabled} onChange={event => {
              addFiles(Array.from(event.target.files));
              event.target.value = '';
            }} />
          <span className="record-attachment__choose">+ Add New File</span>
          <small>Drag and drop or select PDF or DOCX files</small>
        </label>
      )}
      {error && <span className="record-attachment__error" role="alert">{error}</span>}
    </div>
  );
}
