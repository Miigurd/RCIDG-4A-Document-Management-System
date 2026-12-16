import { useRecordShortcuts } from '../hooks/useRecordShortcuts';
import { isCalendarDate } from '../utils';
import DateField from './DateField';
import DispositionFields from './DispositionFields';
import RecordAttachments from './RecordAttachments';

import { useEffect, useMemo, useRef, useState } from 'react';
import { SECTIONS, SECTION_LABELS, RECEIVED_BY, DEFAULT_FROM, getFromOptions } from '../constants';
import { useFirstInvalidField } from '../hooks/useFirstInvalidField';
import RecordConfirmDialog from './RecordConfirmDialog';

function storeDraft(key, { newFiles, mcCtrlNo, sectionCtrlNo, ...fields }) {
  sessionStorage.setItem(key, JSON.stringify({ ...fields, reattach: newFiles.length }));
}

export default function RecordForm({
  isOpen, draftKey, sectionKey, assigned, onResume,
  onClose, onDraftSaved,
  isMc,
  recordForm, setRecordForm,
  recordDefaults, resetRecordForm,
  formErrors, setFormErrors,
  formErrorMessage,
  handleFieldChange,
  handleSaveRecord,
  previewCtrlNumbers,
  isSaving,
}) {
  const remarksText = useMemo(() => {
    if (recordForm.remarksCustom) return recordForm.remarksCustomText || '';
    const parts = [];
    if (recordForm.remarksEmail) parts.push('email');
    if (recordForm.remarksViber) parts.push('viber');
    if (recordForm.remarksHardCopy) parts.push('hardcopy');
    return parts.length ? `sent through ${parts.join('/ ')}` : '';
  }, [recordForm.remarksEmail, recordForm.remarksViber, recordForm.remarksHardCopy, recordForm.remarksCustom, recordForm.remarksCustomText]);

  const getFieldClass = (field) => (formErrors[field] ? 'input--error' : '');

  const fromOpts = getFromOptions(recordForm.section);

  const heading = useRef(null);
  const [duplicates, setDuplicates] = useState(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const form = useFirstInvalidField(isOpen, formErrors, formErrorMessage);

  useEffect(() => {
    if (!isOpen) return;
    const trigger = document.activeElement;
    heading.current?.focus({ preventScroll: true });
    return () => trigger?.focus({ preventScroll: true });
  }, [isOpen]);

  const [draft, setDraft] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(draftKey));
      return saved && SECTIONS.includes(saved.section) && (isMc || assigned.includes(saved.section)) ? saved : null;
    } catch { return null; }
  });
  const [notice, setNotice] = useState('');
  const dirty = Object.keys(recordDefaults).some(field =>
    field === 'newFiles' ? recordForm.newFiles.length > 0 : recordForm[field] !== recordDefaults[field]);
  const clearDraft = () => {
    try { sessionStorage.removeItem(draftKey); } catch {}
    setNotice('');
  };
  useEffect(() => {
    if (!isOpen || draft) return;
    try {
      if (!dirty) sessionStorage.removeItem(draftKey);
      else storeDraft(draftKey, recordForm);
    } catch { setNotice('Draft storage unavailable. Keep this tab open until you save.'); }
  }, [recordForm, draft, draftKey, dirty, isOpen]);

  const save = async (another, duplicateConfirmed = false) => {
    if (isSaving || draft || confirmDiscard) return;
    const matches = await handleSaveRecord(() => {
      clearDraft();
      try { localStorage.setItem(sectionKey, recordForm.section); } catch {}
      if (!another) return onClose();
      if (form.current) {
        form.current.scrollTop = 0;
        form.current.querySelector('.date-field input[type=text]')?.focus();
      }
    }, { duplicateConfirmed });
    if (matches) setDuplicates({ matches, another });
  };


  const discardForm = () => {
    clearDraft();
    setConfirmDiscard(false);
    resetRecordForm();
    onClose();
  };

  const saveDraft = () => {
    try {
      storeDraft(draftKey, recordForm);
    } catch {
      setConfirmDiscard(false);
      setNotice('Could not save the draft. Keep this tab open and try again.');
      form.current.scrollTop = 0;
      return;
    }
    resetRecordForm();
    onDraftSaved();
    onClose();
  };

  const closeForm = () => {
    if (isSaving) return;
    if (dirty) setConfirmDiscard(true);
    else discardForm();
  };

  useRecordShortcuts(isOpen && !isSaving && !duplicates && !draft && !confirmDiscard, closeForm, () => save(false));
  if (!isOpen) return null;

  return (
    <div className="modal" onClick={(event) => {
      if (event.target === event.currentTarget) closeForm();
    }}>
      <form
        ref={form}
        className="modal__card modal__card--wide new-record-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-record-title"
        noValidate
        onKeyDown={event => {
          // Prevent implicit submission from text fields. Keep native button and picker behavior.
          if (event.key === 'Enter' && !event.nativeEvent.isComposing &&
              event.target.matches('input[type="text"], input:not([type])')) event.preventDefault();
        }}
        onSubmit={async (event) => {
          event.preventDefault();
          if (isSaving || duplicates) return;
          save(false);
        }}
      >
        <div className="record-modal__header">
          <h3 id="new-record-title" ref={heading} tabIndex={-1}>Add New Record</h3>
          <button type="button" className="record-modal__close" aria-label="Close Add New Record" onClick={closeForm} disabled={isSaving}>
            ×
          </button>
        </div>
        {notice && <div className="record-notice" role="status">{notice}</div>}
        <small>* Required · Enter a subject or attach a file · Ctrl+Enter to save · Esc to cancel</small>
        {formErrorMessage && <div className="form-panel__error modal__error" role="alert">{formErrorMessage}</div>}

        {/* ── Group 1: Document Info ───────────────────── */}
        <div className="form-section">
          <div className="form-section__title">Document Info</div>
          <div className="modal__grid">
            <label>
              <span className="required-label">Section</span>
              <select
                aria-required="true" value={recordForm.section}
                disabled={!isMc}
                className={getFieldClass('section')}
                title="The operational section this document belongs to"
                aria-label="Section"
                onChange={(e) => {
                  const next = e.target.value;
                  setRecordForm((prev) => ({
                    ...prev,
                    section: next,
                    fromValue: DEFAULT_FROM[next],
                    fromCustom: '',
                    concernedUnits: '',
                    concernedUnitsCustom: '',
                    receivedBy: RECEIVED_BY[next]?.[0] || 'User Input',
                    receivedByCustom: '',
                  }));
                  setFormErrors((prev) => {
                    const { section: _s, fromValue: _f, concernedUnits: _c, receivedBy: _r, ...rest } = prev;
                    return rest;
                  });
                  if (recordForm.dateReceived) {
                    previewCtrlNumbers(recordForm.dateReceived, next);
                  } else {
                    setRecordForm((prev) => ({ ...prev, mcCtrlNo: '', sectionCtrlNo: '' }));
                  }
                }}
              >
                {SECTIONS.map((s) => (
                  <option key={s} value={s}>{SECTION_LABELS[s] ? `${s} — ${SECTION_LABELS[s]}` : s}</option>
                ))}
              </select>
            </label>

            <label>
              <span className="required-label">Date Received</span>
              <DateField
                type="date"
                aria-required="true" value={recordForm.dateReceived}
                className={getFieldClass('dateReceived')}
                onChange={(e) => {
                  const v = e.target.value;
                  handleFieldChange('dateReceived', v);
                  if (!isCalendarDate(v)) { setRecordForm((prev) => ({ ...prev, mcCtrlNo: '', sectionCtrlNo: '' })); return; }
                  previewCtrlNumbers(v, recordForm.section);
                }}
              />
            </label>

            <label>
              MC Ctrl No.
              <input type="text" value={recordForm.mcCtrlNo} readOnly className={getFieldClass('mcCtrlNo')} />
            </label>
            <label>
              Section Ctrl No.
              <input type="text" value={recordForm.sectionCtrlNo} readOnly className={getFieldClass('sectionCtrlNo')} />
            </label>

            <label className="modal__span">
              <span className="required-label">Subject</span>
              <input
                type="text"
                aria-required={!recordForm.newFiles.length} value={recordForm.subjectText}
                className={getFieldClass('subjectText')}
                title="Brief description of the document (max 500 characters)"
                aria-label="Subject"
                maxLength={500}
                onChange={(e) => handleFieldChange('subjectText', e.target.value)}
              />
            </label>

            <RecordAttachments record={recordForm} onChange={handleFieldChange} disabled={isSaving} />
          </div>
        </div>

        {/* ── Group 2: Routing ─────────────────────────── */}
        <div className="form-section">
          <div className="form-section__title">Routing</div>
          <div className="modal__grid">
            <label>
              <span className="required-label">From</span>
              <select
                aria-required="true" value={recordForm.fromValue}
                className={getFieldClass('fromValue')}
                onChange={(e) => handleFieldChange('fromValue', e.target.value)}
              >
                {fromOpts.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>

            {recordForm.fromValue === 'User Input' && (
              <label>
                <span className="required-label">From (Custom)</span>
                <input
                  type="text"
                  placeholder="Enter custom from"
                  aria-required="true" value={recordForm.fromCustom}
                  className={getFieldClass('fromCustom')}
                  onChange={(e) => handleFieldChange('fromCustom', e.target.value)}
                />
              </label>
            )}

            <label>
              Target Date Mode
              <select
                value={recordForm.targetDateMode}
                onChange={(e) =>
                  setRecordForm((prev) => ({ ...prev, targetDateMode: e.target.value, targetDate: '' }))
                }
              >
                <option value="DATE">Date Picker</option>
                <option value="TEXT">User Input</option>
              </select>
            </label>

            <label>
              <span className="required-label">Target Date</span>
              <DateField
                type={recordForm.targetDateMode === 'DATE' ? 'date' : 'text'}
                placeholder={recordForm.targetDateMode === 'DATE' ? '' : 'Enter target date'}
                aria-required="true" value={recordForm.targetDate}
                className={getFieldClass('targetDate')}
                title="Deadline for action or disposition of this document"
                aria-label="Target Date"
                onChange={(e) => handleFieldChange('targetDate', e.target.value)}
              />
            </label>

            <label>
              <span className="required-label">Received By</span>
              <select
                aria-required="true" value={recordForm.receivedBy}
                className={getFieldClass('receivedBy')}
                onChange={(e) => handleFieldChange('receivedBy', e.target.value)}
              >
                {(RECEIVED_BY[recordForm.section] || []).map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
                <option value="User Input">User Input</option>
              </select>
            </label>

            {recordForm.receivedBy === 'User Input' && (
              <label>
                <span className="required-label">Received By (Custom)</span>
                <input
                  type="text"
                  placeholder="Enter name"
                  aria-required="true" value={recordForm.receivedByCustom}
                  className={getFieldClass('receivedByCustom')}
                  onChange={(e) => handleFieldChange('receivedByCustom', e.target.value)}
                />
              </label>
            )}
          </div>
        </div>

        <DispositionFields record={recordForm} errors={formErrors} onChange={handleFieldChange}
          remarksText={remarksText} fromOpts={fromOpts} />

        <div className="modal__actions">
          <button type="button" className="secondary new-record-modal__clear" disabled={isSaving} onClick={() => {
            clearDraft();
            resetRecordForm();
            form.current.scrollTop = 0;
            heading.current.focus({ preventScroll: true });
          }}>
            Clear
          </button>
          <button type="button" className="secondary" onClick={closeForm} disabled={isSaving}>
            Cancel
          </button>
          <button type="button" className="secondary" disabled={isSaving} onClick={() => save(true)}>Save &amp; Add Another</button>
          <button type="submit" disabled={isSaving}>
            {isSaving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </form>
      {draft && <RecordConfirmDialog title={'Resume your ' + draft.section + ' draft?'}
        description={'Restore unsaved fields in ' + SECTION_LABELS[draft.section] + '. ' +
          (draft.reattach ? 'Please attach your files again.' : '')}
        onEscape={onClose} cancelLabel="Resume Draft" confirmLabel="Discard Draft"
        onConfirm={() => { clearDraft(); setDraft(null); }}
        onKeepEditing={() => {
          const { reattach, ...fields } = draft;
          onResume(fields.section);
          resetRecordForm(fields.section);
          setRecordForm({ ...recordDefaults, ...fields, newFiles: [] });
          if (fields.dateReceived) previewCtrlNumbers(fields.dateReceived, fields.section);
          setNotice(reattach ? 'Draft restored. Please reattach your files.' : 'Draft restored.');
          setDraft(null);
        }} />}
      {duplicates && (
        <RecordConfirmDialog
          matches={duplicates.matches}
          onKeepEditing={() => setDuplicates(null)}
          onConfirm={() => {
            setDuplicates(null);
            save(duplicates.another, true);
          }}
        />
      )}
      {confirmDiscard && (
        <RecordConfirmDialog title="Save a draft before closing?"
          description={'Resume your draft in this tab from Add New Record before signing out.' +
            (recordForm.newFiles.length ? ' Files are not saved. Please attach them again when you resume.' : '')}
          onSaveDraft={saveDraft} onKeepEditing={() => setConfirmDiscard(false)} onConfirm={discardForm} />
      )}
    </div>
  );
}
