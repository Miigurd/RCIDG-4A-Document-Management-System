import { useRecordShortcuts } from '../hooks/useRecordShortcuts';
import DateField from './DateField';
import DispositionFields from './DispositionFields';
import { recordFiles, toDisplayDate } from '../utils';
import { useEffect, useMemo, useState } from 'react';
import { SECTIONS, SECTION_LABELS, RECEIVED_BY, INITIAL_RECORD, getFromOptions } from '../constants';
import { useFirstInvalidField } from '../hooks/useFirstInvalidField';
import RecordConfirmDialog from './RecordConfirmDialog';
import RecordAttachments from './RecordAttachments';

export default function EditModal({
  authToken, latest, newer, editors, conflict, setConflict, reload, deleting,
  isMc,
  isViewer,
  editModal, setEditModal,
  editForm, setEditForm,
  editBaseline, setEditBaseline,
  editFormErrors, setEditFormErrors,
  editFormErrorMessage, setEditFormErrorMessage,
  handleEditFieldChange,
  handleUpdateRecord,
  handleDeleteRecord,
  isSaving,
}) {
  const getEditFieldClass = (field) => (editFormErrors[field] ? 'input--error' : '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const form = useFirstInvalidField(editModal.open, editFormErrors, editFormErrorMessage);

  const fromOpts = getFromOptions(editForm.section);

  const editRemarksText = useMemo(() => {
    if (editForm.remarksCustom) return editForm.remarksCustomText || '';
    const parts = [];
    if (editForm.remarksEmail) parts.push('email');
    if (editForm.remarksViber) parts.push('viber');
    if (editForm.remarksHardCopy) parts.push('hardcopy');
    return parts.length ? `sent through ${parts.join('/ ')}` : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editForm.remarksEmail, editForm.remarksViber, editForm.remarksHardCopy, editForm.remarksCustom, editForm.remarksCustomText]);

  const isEditDirty = useMemo(() => {
    if (!editBaseline) return false;
    if (editForm.newFiles.length || editForm.removeFiles.length) return true;
    const norm = (v) => (v == null ? '' : String(v));
    const fields = ['sectionCtrlNo', 'section', 'dateReceived', 'subjectText', 'fromValue', 'fromCustom',
      'targetDate', 'targetDateMode', 'receivedBy', 'receivedByCustom', 'referredTo', 'dateReferred', 'dateReferredMode',
      'actionTaken', 'actionTakenCustom', 'concernedUnits', 'concernedUnitsCustom',
      'dateSent', 'dateSentMode'];
    return (
      fields.some((f) => norm(editForm[f]) !== norm(editBaseline[f])) ||
      Boolean(editForm.remarksEmail) !== Boolean(editBaseline.remarksEmail) ||
      Boolean(editForm.remarksViber) !== Boolean(editBaseline.remarksViber) ||
      Boolean(editForm.remarksHardCopy) !== Boolean(editBaseline.remarksHardCopy) ||
      Boolean(editForm.remarksCustom) !== Boolean(editBaseline.remarksCustom) ||
      norm(editForm.remarksCustomText) !== norm(editBaseline.remarksCustomText)
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editForm, editBaseline]);

  useEffect(() => {
    if (!editModal.open) return;
    const trigger = document.activeElement;
    form.current?.focus({ preventScroll: true });
    return () => trigger?.focus({ preventScroll: true });
  }, [editModal.open, form]);

  const modified = key => (editForm[key] ?? '') !== (editBaseline?.[key] ?? '');
  const revert = () => {
    setEditForm(editBaseline);
    setEditFormErrors({});
    setEditFormErrorMessage('');
  };

  const discardForm = () => {
    setEditModal({ open: false, recordId: null });
    setEditForm(INITIAL_RECORD);
    setEditBaseline(null);
    setEditFormErrors({});
    setEditFormErrorMessage('');
    setConfirmDelete(false);
    setConfirmDiscard(false);
  };

  const closeModal = () => {
    if (isSaving) return;
    if (isEditDirty) setConfirmDiscard(true);
    else discardForm();
  };

  useRecordShortcuts(editModal.open && !isSaving && !conflict && !confirmDelete && !confirmDiscard,
    closeModal, !isViewer && isEditDirty && latest ? handleUpdateRecord : undefined);
  if (!editModal.open) return null;

  if (isViewer) {
    const row = latest || editForm;
    const fields = [
      ['MC Ctrl No.', row.mcCtrlNo], ['Section Ctrl No.', row.sectionCtrlNo],
      ['Section', SECTION_LABELS[row.section]], ['Status', row.status],
      ['Date Received', toDisplayDate(row.dateReceived)], ['Received By', row.receivedBy],
      ['Subject', row.subjectText], ['From', row.fromValue], ['Target Date', toDisplayDate(row.targetDate)],
      ['Referred to', row.referredTo], ['Date Referred', toDisplayDate(row.dateReferred)],
      ['Action Taken', row.actionTaken], ['Concerned Units', row.concernedUnits],
      ['Date Sent', toDisplayDate(row.dateSent)], ['Remarks', row.remarksText || row.remarks],
    ];
    return <div className="modal">
      <div ref={form} role="dialog" aria-modal="true" aria-label="View Record" tabIndex={-1}
        className="modal__card modal__card--wide">
        <div className="record-modal__header"><h3>View Record</h3>
          <button type="button" className="secondary" onClick={closeModal}>Close</button></div>
        {latest ? <>
          <dl className="record-details">{fields.map(([label, value]) =>
            <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>)}</dl>
          <RecordAttachments record={{ ...row, attachments: recordFiles(row) }} token={authToken} readOnly />
        </> : <p>This record is no longer available.</p>}
      </div>
    </div>;
  }

  return (
    <div className="modal">
      <div
        ref={form} tabIndex={-1}
        className="modal__card modal__card--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-record-title"
      >
        <div className="record-modal__header">
          <h3 id="edit-record-title">
            Edit Record
            {editForm.version && <span className="version-badge">v{editForm.version}</span>}
          </h3>
          <button type="button" className="record-modal__close" aria-label="Close Edit Record" onClick={closeModal} disabled={isSaving}>
            ×
          </button>
        </div>

        <div className="record-alerts" role="status">
          {editors.length > 0 && <div className="record-notice">Also editing this record: {editors.join(', ')}</div>}
          {!latest && <div className="record-notice">This record is no longer available. Copy your changes before closing.</div>}
          {newer && <div className="record-notice record-notice--updated">
            {newer._actionBy || newer.updatedBy || 'Another user'} updated this record. Your changes are still here.{' '}
            <button type="button" className="record-notice__reload" onClick={() => isEditDirty ? setConflict(true) : reload()}>Load latest</button>
          </div>}
        </div>
        {editFormErrorMessage && (
          <div className="form-panel__error modal__error" role="alert">{editFormErrorMessage}</div>
        )}

        {/* ── Group 1: Document Info ───────────────────── */}
        <div className="form-section">
          <div className="form-section__title">Document Info</div>
          <div className="modal__grid">
            <label>
              MC Ctrl No.
              <input data-modified={modified('mcCtrlNo')} value={editForm.mcCtrlNo || ''} readOnly />
            </label>
            <label>
              Section Ctrl No.
              <input
                data-modified={modified('sectionCtrlNo')}
                value={editForm.sectionCtrlNo || ''}
                placeholder={editBaseline?.sectionCtrlNo || ''}
                onChange={event => handleEditFieldChange('sectionCtrlNo', event.target.value)}
              />
            </label>

            <label>
              <span className="required-label">Section</span>
              <select data-modified={modified('section')} aria-required="true" value={editForm.section} disabled>
                {SECTIONS.map((s) => (
                  <option key={s} value={s}>{SECTION_LABELS[s] ? `${s} — ${SECTION_LABELS[s]}` : s}</option>
                ))}
              </select>
            </label>

            <label>
              <span className="required-label">Date Received</span>
              <DateField
                type="date"
                data-modified={modified('dateReceived')} aria-required="true" value={editForm.dateReceived || ''}
                className={getEditFieldClass('dateReceived')}
                onChange={(e) => handleEditFieldChange('dateReceived', e.target.value)}
              />
            </label>

            <label className="modal__span">
              <span className="required-label">Subject</span>
              <input
                type="text"
                data-modified={modified('subjectText')} aria-required={!editForm.newFiles.length && editForm.attachments.length === editForm.removeFiles.length} value={editForm.subjectText || ''}
                className={getEditFieldClass('subjectText')}
                maxLength={500}
                onChange={(e) => handleEditFieldChange('subjectText', e.target.value)}
              />
            </label>

            <RecordAttachments
              record={editForm}
              token={authToken}
              onChange={handleEditFieldChange}
              disabled={isSaving}
            />
          </div>
        </div>

        {/* ── Group 2: Routing ─────────────────────────── */}
        <div className="form-section">
          <div className="form-section__title">Routing</div>
          <div className="modal__grid">
            <label>
              <span className="required-label">From</span>
              <select
                data-modified={modified('fromValue')} aria-required="true" value={editForm.fromValue || ''}
                className={getEditFieldClass('fromValue')}
                onChange={(e) => handleEditFieldChange('fromValue', e.target.value)}
              >
                {fromOpts.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>

            <label>
              Target Date Mode
              <select
                data-modified={modified('targetDateMode')} value={editForm.targetDateMode || 'DATE'}
                onChange={(e) => handleEditFieldChange('targetDateMode', e.target.value)}
              >
                <option value="DATE">Date Picker</option>
                <option value="TEXT">User Input</option>
              </select>
            </label>

            {editForm.fromValue === 'User Input' && (
              <label className="modal__span">
                <span className="required-label">From (Custom)</span>
                <input
                  type="text"
                  placeholder="Enter custom from"
                  data-modified={modified('fromCustom')} aria-required="true" value={editForm.fromCustom || ''}
                  className={getEditFieldClass('fromCustom')}
                  onChange={(e) => handleEditFieldChange('fromCustom', e.target.value)}
                />
              </label>
            )}

            <label>
              <span className="required-label">Target Date</span>
              <DateField
                type={(editForm.targetDateMode || 'DATE') === 'DATE' ? 'date' : 'text'}
                placeholder={(editForm.targetDateMode || 'DATE') === 'DATE' ? '' : 'Enter target date'}
                data-modified={modified('targetDate')} aria-required="true" value={editForm.targetDate || ''}
                className={getEditFieldClass('targetDate')}
                onChange={(e) => handleEditFieldChange('targetDate', e.target.value)}
              />
            </label>

            <label>
              <span className="required-label">Received By</span>
              <select
                data-modified={modified('receivedBy')} aria-required="true" value={editForm.receivedBy || ''}
                className={getEditFieldClass('receivedBy')}
                onChange={(e) => handleEditFieldChange('receivedBy', e.target.value)}
              >
                {(RECEIVED_BY[editForm.section] || []).map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
                <option value="User Input">User Input</option>
              </select>
            </label>

            {editForm.receivedBy === 'User Input' && (
              <label className="modal__span">
                <span className="required-label">Received By (Custom)</span>
                <input
                  type="text"
                  placeholder="Enter name"
                  data-modified={modified('receivedByCustom')} aria-required="true" value={editForm.receivedByCustom || ''}
                  className={getEditFieldClass('receivedByCustom')}
                  onChange={(e) => handleEditFieldChange('receivedByCustom', e.target.value)}
                />
              </label>
            )}
          </div>
        </div>

        <DispositionFields record={editForm} errors={editFormErrors} onChange={handleEditFieldChange}
          remarksText={editRemarksText} modified={modified} fromOpts={fromOpts} />

        <div className="modal__actions modal__actions--spread">
          <div style={{ display: 'flex', gap: '10px' }}>
            <button type="button" className="danger" onClick={() => setConfirmDelete(true)}
              disabled={isSaving || !latest || Boolean(newer)}>{deleting ? 'Deleting…' : 'Delete'}</button>
            <button type="button" className="secondary" onClick={revert} disabled={isSaving || !isEditDirty}>
              Revert Changes
            </button>
          </div>
          <div className="modal__actions">
            <button type="button" className="secondary" onClick={closeModal} disabled={isSaving}>
              Cancel
            </button>
            <button
              type="button"
              onClick={handleUpdateRecord}
              disabled={isSaving || !isEditDirty || !latest}
            >
              {isSaving && !deleting ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </div>
      </div>
      {confirmDelete && <RecordConfirmDialog title="Delete this record?"
        description={'Permanently delete ' + (editForm.mcCtrlNo || 'this record') + ' and its attachments?'}
        confirmLabel="Yes, Delete" cancelLabel="Cancel" onKeepEditing={() => setConfirmDelete(false)}
        onConfirm={() => { setConfirmDelete(false); if (latest && !newer) handleDeleteRecord(); }} />}
      {conflict && <RecordConfirmDialog title="This record was updated"
        description={newer ? 'Loading the latest version will discard your unsaved changes.' : 'Your changes are preserved. Refresh to check for the latest version.'}
        confirmLabel={newer ? 'Discard and Reload' : 'Refresh'} danger={Boolean(newer)}
        onKeepEditing={() => setConflict(false)} onConfirm={reload} />}
      {confirmDiscard && (
        <RecordConfirmDialog onKeepEditing={() => setConfirmDiscard(false)} onConfirm={discardForm} />
      )}
    </div>
  );
}
