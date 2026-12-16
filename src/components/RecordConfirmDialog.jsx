import { useEffect, useId, useRef } from 'react';
import { toDisplayDate } from '../utils';

export default function RecordConfirmDialog({ onEscape, title, description, confirmLabel, cancelLabel, danger, matches, onKeepEditing, onConfirm, onSaveDraft }) {
  const dialog = useRef(null);
  const keepEditing = useRef(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    keepEditing.current.focus();
    return () => {
      if (element.open) element.close();
    };
  }, []);

  const dismiss = () => {
    dialog.current.close();
    onKeepEditing();
  };

  return (
    <dialog
      ref={dialog}
      className="modal__card account-dialog record-confirm-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        if (onEscape) onEscape();
        else dismiss();
      }}
    >
      <h3 id={titleId}>{title || (matches ? 'Possible duplicate detected' : 'Discard unsaved changes?')}</h3>
      <p id={descriptionId}>
        {description || (matches
          ? 'The same subject appears in the following records. Save this as a separate record?'
          : 'Your unsaved changes will be lost if you close this form.')}
      </p>
      {matches && (
        <ul className="duplicate-matches" aria-label="Matching records">
          {matches.map(match => (
            <li key={match.id}>
              <strong>{match.mcCtrlNo || 'ID ' + match.id}</strong>
              <time dateTime={match.dateReceived}>{toDisplayDate(match.dateReceived)}</time>
              <span>{match.subjectText}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="modal__actions">
        <button ref={keepEditing} type="button" className="secondary" onClick={dismiss}>
          {cancelLabel || 'Keep Editing'}
        </button>
        {onSaveDraft && <button type="button" onClick={onSaveDraft}>Save Draft</button>}
        <button type="button" className={matches || danger === false ? undefined : 'danger'} onClick={() => {
          dialog.current.close();
          onConfirm();
        }}>
          {confirmLabel || (matches ? 'Save Anyway' : 'Discard Changes')}
        </button>
      </div>
    </dialog>
  );
}
