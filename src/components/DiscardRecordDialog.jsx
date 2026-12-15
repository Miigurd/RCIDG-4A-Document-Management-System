import { useEffect, useId, useRef } from 'react';

export default function DiscardRecordDialog({ onKeepEditing, onDiscard }) {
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
      className="modal__card account-dialog discard-record-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <h3 id={titleId}>Discard unsaved changes?</h3>
      <p id={descriptionId}>Your unsaved changes will be lost if you close this form.</p>
      <div className="modal__actions">
        <button ref={keepEditing} type="button" className="secondary" onClick={dismiss}>
          Keep Editing
        </button>
        <button type="button" className="danger" onClick={() => {
          dialog.current.close();
          onDiscard();
        }}>
          Discard Changes
        </button>
      </div>
    </dialog>
  );
}
