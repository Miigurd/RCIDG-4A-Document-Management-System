import { dispositionErrors } from '../disposition';
import { useState, useEffect, useCallback, useRef } from 'react';
import { io } from 'socket.io-client';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import pnpLogo   from '../assets/pnp-logo.png';
import cidgLogoSvg from '../assets/cidg-logo.svg';
import {
  API_BASE,
  INITIAL_RECORD,
  DEFAULT_FROM,
  RECEIVED_BY,
  TABLE_COLUMNS,
  getFromOptions,
} from '../constants';
import { isCalendarDate, makeApiFetch, recordFiles, parseRemarksFlags, toDisplayDate } from '../utils';

function recordBody(files, payload) {
  const json = JSON.stringify(payload);
  if (!files.length) return json;
  const body = new FormData();
  body.append('record', json);
  files.forEach(file => body.append('file', file));
  return body;
}

function dateErrors(form) {
  const errors = {};
  for (const key of ['dateReceived', 'targetDate', 'dateReferred', 'dateSent']) {
    if (form[key] && form[key + 'Mode'] !== 'TEXT' && !isCalendarDate(form[key])) {
      errors[key] = 'Enter a valid MM/DD/YYYY date.';
    }
  }
  return errors;
}

function compareRecords(a, b) {
  const da = a?.dateReceived || '';
  const db = b?.dateReceived || '';
  const byDate = da.localeCompare(db);
  if (byDate !== 0) return byDate;
  const ia = Number.isFinite(Number(a?.id)) ? Number(a.id) : 0;
  const ib = Number.isFinite(Number(b?.id)) ? Number(b.id) : 0;
  return ia - ib;
}

function mergeRecord(rows, next) {
  const previous = rows.find(row => row.id === next.id);
  if (previous?.version > next.version) return rows;
  return sortRecords(previous ? rows.map(row => row.id === next.id ? next : row) : [...rows, next]);
}

function sortRecords(list) {
  return Array.isArray(list) ? [...list].sort(compareRecords) : [];
}

export function reportLetterhead(office) {
  return {
    title: office.displayName,
    address: office.features?.regionalLetterhead === true
      ? 'Camp BGen Vicente P. Lim, Calamba City, Laguna'
      : null,
  };
}

export function useRecords({ authToken, currentUser, isMc, showToast, office }) {
  const [records, setRecords] = useState([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoadingRecords, setIsLoadingRecords] = useState(false);

  // ── Create form ────────────────────────────────────────────────────────────
  const [recordForm, setRecordForm] = useState(INITIAL_RECORD);
  const [formErrors, setFormErrors] = useState({});
  const [formErrorMessage, setFormErrorMessage] = useState('');
  const previewRequest = useRef(0);
  const [recordDefaults, setDefaults] = useState(INITIAL_RECORD);
  const resetRecordForm = (section = recordForm.section || INITIAL_RECORD.section) => {
    previewRequest.current += 1;
    const defaults = { ...INITIAL_RECORD, section, fromValue: DEFAULT_FROM[section],
      receivedBy: RECEIVED_BY[section]?.[0] || 'User Input' };
    setDefaults(defaults);
    setRecordForm(defaults);
    setFormErrors({});
    setFormErrorMessage('');
  };

  // ── Edit modal state ───────────────────────────────────────────────────────
  const [editModal, setEditModal] = useState({ open: false, recordId: null });
  const [editForm, setEditForm] = useState(INITIAL_RECORD);
  const [editBaseline, setEditBaseline] = useState(null);
  const [editFormErrors, setEditFormErrors] = useState({});
  const [editFormErrorMessage, setEditFormErrorMessage] = useState('');

  // Replay writes received while a list request was in flight over its snapshot.
  const pendingChanges = useRef(null);
  const applyChange = useCallback(change => {
    pendingChanges.current?.push(change);
    setRecords(change);
  }, []);
  const fetchSequence = useRef(0);
  const refreshRecords = useCallback(
    async (showFeedback = false) => {
      const sequence = ++fetchSequence.current;
      pendingChanges.current = null;
      if (!authToken) {
        setSyncError('');
        setIsLoadingRecords(false);
        setRecords([]);
        return;
      }
      pendingChanges.current = [];
      setIsLoadingRecords(true);
      try {
        const data = await makeApiFetch(authToken)('/records');
        if (sequence !== fetchSequence.current) return;
        setRecords(pendingChanges.current.reduce((rows, change) => change(rows), sortRecords(data.records || [])));
        setSyncError('');
        if (showFeedback) {
          showToast('info', 'Records Refreshed', 'Table has been updated from server.');
        }
      } catch (error) {
        if (sequence !== fetchSequence.current) return;
        setSyncError('Could not refresh records. ' + error.message);
        if (showFeedback) {
          showToast('error', 'Refresh Failed', error.message);
        }
      } finally {
        if (sequence === fetchSequence.current) {
          pendingChanges.current = null;
          setIsLoadingRecords(false);
        }
      }
    },
    [authToken, showToast]
  );

  // ── Ensure Received By is a real value ────────────────────────────────────
  // The <select> will *display* the first option even if state is "".
  // But validation checks state, so we must initialize it.
  useEffect(() => {
    if (!recordForm.receivedBy) {
      setRecordForm((prev) => (prev.receivedBy ? prev : {
        ...prev,
        receivedBy: RECEIVED_BY[prev.section]?.[0] || 'User Input',
      }));
      setFormErrors((prev) => {
        const { receivedBy: _rb, ...rest } = prev;
        return rest;
      });
      setFormErrorMessage('');
    }
  }, [recordForm.section, recordForm.receivedBy]);

  // ── Load records on login ──────────────────────────────────────────────────
  useEffect(() => {
    refreshRecords(false);
  }, [refreshRecords]);

  const socketRef = useRef(null);
  const editingId = editModal.open && currentUser?.role !== 'VIEWER' ? editModal.recordId : null;
  const editingRef = useRef(null);
  const [editors, setEditors] = useState([]);
  const [syncError, setSyncError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const latest = editModal.open && records.find(row => row.id === editModal.recordId);
  const newer = latest && latest.version > editBaseline?.version ? latest : null;

  useEffect(() => {
    editingRef.current = editingId;
    setConflict(false);
    setEditors([]);
    socketRef.current?.emit?.('editing', editingId);
  }, [editingId]);

  useEffect(() => {
    if (!authToken) return;
    const socket = io(API_BASE, { auth: { token: authToken }, reconnection: true });
    socketRef.current = socket;
    const self = currentUser.username;
    const expire = () => window.dispatchEvent(new CustomEvent('dms-session-expired', { detail: authToken }));
    let retry;
    let connectedBefore = false;
    const notifyLog = () => window.dispatchEvent(new Event('dms-record-change'));
    const sync = () => refreshRecords(false);
    socket.on('server_shutdown', expire);
    socket.on('disconnect', reason => {
      setEditors([]);
      if (reason === 'io server disconnect') expire();
      else if (reason !== 'io client disconnect') setSyncError('Reconnecting to DMS. Records may be out of date.');
    });
    socket.on('connect_error', error => {
      if (error.message === 'Invalid token') return expire();
      setSyncError('Live updates unavailable. Reconnecting…');
      if (!socket.active) retry = setTimeout(() => socket.connect(), 3000);
    });
    socket.on('connect', () => {
      clearTimeout(retry);
      if (editingRef.current) socket.emit('editing', editingRef.current);
      if (connectedBefore || !pendingChanges.current) sync();
      if (connectedBefore) notifyLog();
      connectedBefore = true;
    });
    socket.on('record_editors', ({ id, names }) => {
      if (String(editingRef.current) === String(id)) setEditors(names.filter(name => name !== self));
    });
    const receive = (row, created) => {
      notifyLog();
      applyChange(prev => mergeRecord(prev, row));
      if (row._actionBy !== self) {
        showToast(created ? 'success' : 'info', created ? 'New Record' : 'Record Updated',
          row.mcCtrlNo + (created ? ' was created by ' : ' was modified by ') + (row._actionBy || 'another user'));
      }
    };
    socket.on('record_created', row => receive(row, true));
    socket.on('record_updated', row => receive(row, false));
    socket.on('record_deleted', ({ id, _actionBy }) => {
      notifyLog();
      applyChange(prev => prev.filter(row => String(row.id) !== String(id)));
      if (_actionBy !== self) showToast('warning', 'Record Deleted', 'A record was removed by ' + _actionBy);
    });

    // Catch missed events after waking and refresh date-dependent statuses at midnight.
    let timer;
    const schedule = () => {
      const midnight = new Date();
      midnight.setHours(24, 0, 1, 0);
      timer = setTimeout(() => { sync(); schedule(); }, midnight.getTime() - Date.now());
    };
    schedule();
    window.addEventListener('online', sync);
    window.addEventListener('focus', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('focus', sync);
      clearTimeout(timer);
      clearTimeout(retry);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [authToken, currentUser, refreshRecords, showToast, applyChange]);

  // ── Field change helpers ───────────────────────────────────────────────────
  const clearFieldError = (field) =>
    setFormErrors((prev) => { const { [field]: _, ...rest } = prev; return rest; });

  const clearEditFieldError = (field) =>
    setEditFormErrors((prev) => { const { [field]: _, ...rest } = prev; return rest; });

  const handleFieldChange = (field, value) => {
    setRecordForm((prev) => ({ ...prev, [field]: value }));
    clearFieldError(field === 'newFiles' ? 'subjectText' : field);
    setFormErrorMessage('');
  };

  const handleEditFieldChange = (field, value) => {
    setEditForm((prev) => ({ ...prev, [field]: value }));
    clearEditFieldError(['newFiles', 'removeFiles'].includes(field) ? 'subjectText' : field);
    setEditFormErrorMessage('');
  };

  // ── Preview control numbers ────────────────────────────────────────────────
  const previewCtrlNumbers = async (dateReceived, section) => {
    const request = ++previewRequest.current;
    if (!isCalendarDate(dateReceived) || !section || !authToken) return;
    try {
      const preview = await makeApiFetch(authToken)('/control-numbers/preview', {
        method: 'POST',
        body: JSON.stringify({ section, dateReceived }),
      });
      if (request !== previewRequest.current) return;
      setRecordForm((prev) => (prev.section === section && prev.dateReceived === dateReceived ? {
        ...prev,
        mcCtrlNo: preview.mcCtrlNo,
        sectionCtrlNo: preview.sectionCtrlNo,
      } : prev));
    } catch {
      // ignore preview errors silently
    }
  };

  // ── Create record ──────────────────────────────────────────────────────────
  const handleSaveRecord = async (onSuccess, { duplicateConfirmed = false } = {}) => {
    const errors = {};
    if (!recordForm.dateReceived) errors.dateReceived = 'Date received is required.';
    if (!recordForm.subjectText.trim() && !recordForm.newFiles.length) errors.subjectText = 'Provide a subject or upload a document.';
    if (!recordForm.fromValue) errors.fromValue = 'From field is required.';
    if (recordForm.fromValue === 'User Input' && !recordForm.fromCustom.trim()) errors.fromCustom = 'Please enter a custom from value.';
    if (!recordForm.targetDate) errors.targetDate = 'Target date is required.';
    if (!recordForm.receivedBy) errors.receivedBy = 'Received by is required.';
    if (recordForm.receivedBy === 'User Input' && !recordForm.receivedByCustom.trim()) errors.receivedByCustom = 'Please enter a name for received by.';
    const invalidDates = dateErrors(recordForm);
    Object.assign(errors, dispositionErrors(recordForm), invalidDates);
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      setFormErrorMessage(Object.keys(invalidDates).length ? 'Check the highlighted dates. Use MM/DD/YYYY.' : 'Please complete the required fields highlighted in red.');
      return;
    }

    setIsSaving(true);
    const apiFetch = makeApiFetch(authToken);
    try {
      if (!duplicateConfirmed && recordForm.subjectText.trim()) {
        const params = new URLSearchParams({
          subjectText: recordForm.subjectText.trim(),
          fromValue: recordForm.fromValue,
          dateReceived: recordForm.dateReceived,
          section: recordForm.section,
        });
        // Duplicate detection is advisory. Keep saving if the lookup is unavailable.
        const result = await apiFetch(`/records/check-duplicate?${params}`).catch(() => null);
        if (result?.hasDuplicates && result.matches?.length) return result.matches;
      }

      const { newFiles, sectionCtrlNoOverride, fromCustom: _fcNew, concernedUnitsCustom: _cucNew, receivedByCustom: _rbcNew, actionTakenCustom: _atcNew, dateSentMode: _dsmNew, dateReferredMode: _drmNew, ...payload } = recordForm;
      const resolvedFrom = recordForm.fromValue === 'User Input' ? recordForm.fromCustom : recordForm.fromValue;
      const resolvedConcernedUnits = recordForm.concernedUnits === 'User Input' ? recordForm.concernedUnitsCustom : recordForm.concernedUnits;
      const resolvedReceivedBy = recordForm.receivedBy === 'User Input' ? recordForm.receivedByCustom.trim() : recordForm.receivedBy;
      const resolvedActionTaken = recordForm.actionTaken === 'User Input' ? recordForm.actionTakenCustom : recordForm.actionTaken;
      const created = await apiFetch('/records', {
        method: 'POST',
        body: recordBody(newFiles, { ...payload, sectionCtrlNo: sectionCtrlNoOverride?.trim() || undefined, fromValue: resolvedFrom, concernedUnits: resolvedConcernedUnits, receivedBy: resolvedReceivedBy, actionTaken: resolvedActionTaken, createdBy: currentUser.username }),
      });
      applyChange(prev => mergeRecord(prev, created));
      showToast('success', 'Record Saved', `${created.mcCtrlNo} was created`);

      resetRecordForm();
      onSuccess?.();
    } catch (error) {
      setFormErrorMessage(error.message);
      showToast('error', 'Save Failed', error.message);
    } finally {
      setIsSaving(false);
    }
  };

  // ── Open edit modal ────────────────────────────────────────────────────────
  const handleOpenEdit = (row) => {
    setConflict(false);
    const flags = parseRemarksFlags(row.remarksText || row.remarks);
    const opts = getFromOptions(row.section);
    const knownActions = ['DRAFTED', 'DISSEMINATED', 'FILED'];

    const fromInOpts = opts.filter((o) => o !== 'User Input').includes(row.fromValue);
    const receivedInOpts = (RECEIVED_BY[row.section] || []).includes(row.receivedBy);
    const concernedInOpts = !row.concernedUnits || opts.filter((o) => o !== 'User Input').includes(row.concernedUnits);
    const actionInOpts = !row.actionTaken || knownActions.includes(row.actionTaken);
    const isDatePattern = /^\d{4}-\d{2}-\d{2}$/.test(row.targetDate || '');
    const isSentDatePattern = /^\d{4}-\d{2}-\d{2}$/.test(row.dateSent || '');
    const isReferredDatePattern = /^\d{4}-\d{2}-\d{2}$/.test(row.dateReferred || '');

    const baseline = {
      ...row,
      ...flags,
      attachments: recordFiles(row),
      newFiles: [],
      removeFiles: [],
      fromValue: fromInOpts ? row.fromValue : 'User Input',
      fromCustom: fromInOpts ? '' : (row.fromValue || ''),
      receivedBy: receivedInOpts ? row.receivedBy : 'User Input',
      receivedByCustom: receivedInOpts ? '' : (row.receivedBy || ''),
      referredTo: row.referredTo || '',
      dateReferredMode: row.dateReferred && !isReferredDatePattern ? 'TEXT' : 'DATE',
      dateReferred: row.dateReferred || '',
      concernedUnits: concernedInOpts ? (row.concernedUnits || '') : 'User Input',
      concernedUnitsCustom: concernedInOpts ? '' : (row.concernedUnits || ''),
      actionTaken: actionInOpts ? (row.actionTaken || '') : 'User Input',
      actionTakenCustom: actionInOpts ? '' : (row.actionTaken || ''),
      targetDateMode: isDatePattern ? 'DATE' : 'TEXT',
      dateSentMode: row.dateSent ? (isSentDatePattern ? 'DATE' : 'TEXT') : 'DATE',
    };
    setEditForm(baseline);
    setEditBaseline(baseline);
    setEditFormErrors({});
    setEditFormErrorMessage('');
    setEditModal({ open: true, recordId: row.id });
  };

  // ── Update record ──────────────────────────────────────────────────────────
  const handleUpdateRecord = async () => {
    if (!editModal.recordId) return;
    if (newer) {
      setConflict(true);
      return;
    }
    const errors = {};
    if (!editForm.dateReceived) errors.dateReceived = 'Date received is required.';
    if (!editForm.subjectText?.trim() && !editForm.newFiles.length && editForm.attachments.length === editForm.removeFiles.length) errors.subjectText = 'Provide a subject or upload a document.';
    if (!editForm.fromValue) errors.fromValue = 'From field is required.';
    if (editForm.fromValue === 'User Input' && !editForm.fromCustom?.trim()) errors.fromCustom = 'Please enter a custom from value.';
    if (!editForm.targetDate) errors.targetDate = 'Target date is required.';
    if (!editForm.receivedBy) errors.receivedBy = 'Received by is required.';
    if (editForm.receivedBy === 'User Input' && !editForm.receivedByCustom?.trim()) errors.receivedByCustom = 'Please enter a name for received by.';
    const invalidDates = dateErrors(editForm);
    Object.assign(errors, dispositionErrors(editForm), invalidDates);
    if (Object.keys(errors).length > 0) {
      setEditFormErrors(errors);
      setEditFormErrorMessage(Object.keys(invalidDates).length ? 'Check the highlighted dates. Use MM/DD/YYYY.' : 'Please complete the required edit fields highlighted in red.');
      return;
    }

    setIsSaving(true);
    setEditFormErrorMessage('');
    const apiFetch = makeApiFetch(authToken);
    try {
      const { newFiles, attachments: _saved, subjectFileUrl: _legacy, fromCustom: _fcEdit, actionTakenCustom: _atcEdit, receivedByCustom: _rbcEdit, concernedUnitsCustom: _cucEdit, targetDateMode: _tdmEdit, dateSentMode: _dsmEdit, dateReferredMode: _drmEdit, ...payload } = editForm;
      const resolvedEditFrom = editForm.fromValue === 'User Input' ? editForm.fromCustom : editForm.fromValue;
      const resolvedEditActionTaken = editForm.actionTaken === 'User Input' ? (editForm.actionTakenCustom || '') : editForm.actionTaken;
      const resolvedEditReceivedBy = editForm.receivedBy === 'User Input' ? (editForm.receivedByCustom || '') : editForm.receivedBy;
      const resolvedEditConcernedUnits = editForm.concernedUnits === 'User Input' ? (editForm.concernedUnitsCustom || '') : editForm.concernedUnits;
      const updated = await apiFetch(`/records/${editModal.recordId}`, {
        method: 'PUT',
        body: recordBody(newFiles, { ...payload, fromValue: resolvedEditFrom, actionTaken: resolvedEditActionTaken, receivedBy: resolvedEditReceivedBy, concernedUnits: resolvedEditConcernedUnits, updatedBy: currentUser.username, version: editForm.version }),
      });
      applyChange(prev => mergeRecord(prev, updated));
      showToast('success', 'Changes Saved', updated.mcCtrlNo + ' was updated.');

      setEditFormErrors({});
      setEditModal({ open: false, recordId: null });
      setEditBaseline(null);
    } catch (error) {
      if (error.code === 'VERSION_CONFLICT' || error.message.includes('modified by another user') || error.message.includes('VERSION_CONFLICT')) {
        setConflict(true);
        refreshRecords(false);
      } else {
        showToast('error', 'Update Failed', error.message);
        setEditFormErrorMessage(error.message);
      }
    } finally {
      setIsSaving(false);
    }
  };

  // ── Delete record ──────────────────────────────────────────────────────────
  const handleDeleteRecord = async () => {
    if (!editModal.recordId) return;
    setDeleting(true);
    setIsSaving(true);
    setEditFormErrorMessage('');
    try {
      await makeApiFetch(authToken)(`/records/${editModal.recordId}`, { method: 'DELETE' });
      applyChange((prev) => prev.filter((r) => r.id !== editModal.recordId));
      setEditModal({ open: false, recordId: null });
      setEditBaseline(null);
      showToast('success', 'Record Deleted', 'The record has been removed.');
    } catch (error) {
      showToast('error', 'Delete Failed', error.message);
      setEditFormErrorMessage(error.message);
    } finally {
      setDeleting(false);
      setIsSaving(false);
    }
  };

  // ── Export PDF (client-side) ───────────────────────────────────────────────
  // jsPDF's built-in Helvetica only supports Latin-1. Any combining Unicode chars
  // (accents, diacritics, etc.) cause it to fall back to character-by-character rendering.
  // Normalize + strip combining marks so text renders cleanly.
  const pdfSafe = (val) => {
    if (!val) return '';
    return String(val)
      .normalize('NFD')                        // decompose é → e + ́
      .replace(/[\u0300-\u036f]/g, '')         // strip combining diacritical marks
      // eslint-disable-next-line no-control-regex
      .replace(/[^\u0000-\u00FF]/g, '?');          // replace remaining non-latin1 with ?
  };

  const handleExportPdf = async (displayRecords, activeSection, filterMonth, filterYear, signatories) => {
    // Convert CIDG SVG → PNG data URL via canvas (jsPDF only supports raster images)
    const svgToPng = (svgUrl) => new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const scale = 4;
        const canvas = document.createElement('canvas');
        canvas.width = 80 * scale; canvas.height = 80 * scale;
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => resolve(null);
      img.src = svgUrl;
    });
    const cidgPng = await svgToPng(cidgLogoSvg);

    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pageW    = doc.internal.pageSize.getWidth();   // 297 mm
    const pageH    = doc.internal.pageSize.getHeight();  // 210 mm
    const margin   = 12;
    const contentW = pageW - margin * 2;

    // ── Design tokens ────────────────────────────────────────────────────────
    const NAVY      = [27,  79, 138];
    const NAVY_LITE = [235, 241, 255];
    const NAVY_DARK = [15,  50, 100];
    const GRAY_MID  = [110, 110, 110];
    const GRAY_DARK = [40,  40,  40];
    const WHITE     = [255, 255, 255];

    // ── Month / period helpers ────────────────────────────────────────────────
    const MONTH_NAMES = ['','January','February','March','April','May','June',
                         'July','August','September','October','November','December'];
    const monthLabel  = filterMonth ? (MONTH_NAMES[parseInt(filterMonth, 10)] || filterMonth) : '';
    const periodStr   = [monthLabel, filterYear].filter(Boolean).join(' ') || 'All_Records';

    // ── Layout constants ──────────────────────────────────────────────────────
    const LOGO_SIZE    = 24;   // mm — square logo
    const HEADER_TOP   = 6;    // mm from top of page
    // Provide extra breathing room between letterhead and report title
    const TITLE_Y      = HEADER_TOP + LOGO_SIZE + 10;         // report title baseline
    const DIVIDER_Y    = TITLE_Y + 3.5;
    const TABLE_START  = DIVIDER_Y + 4;                       // keep table below header
    const FOOTER_Y     = pageH - 6;                           // 204 mm

    // ── Per-page header ───────────────────────────────────────────────────────
    const drawHeader = () => {
      const cx = pageW / 2;

      // Logos
      const logoInset = 14; // pull logos closer to the centered header text
      const leftLogoX = margin + logoInset;
      const rightLogoX = pageW - margin - logoInset - LOGO_SIZE;

      try { doc.addImage(pnpLogo, 'PNG', leftLogoX, HEADER_TOP, LOGO_SIZE, LOGO_SIZE); } catch (_) {}
      if (cidgPng) {
        try { doc.addImage(cidgPng, 'PNG', rightLogoX, HEADER_TOP, LOGO_SIZE, LOGO_SIZE); } catch (_) {}
      }

      // Centered letterhead text (matches the screenshot)
      const textGap = 0.5; // small gap between logo and text block
      const textL = leftLogoX + LOGO_SIZE + textGap;
      const textR = rightLogoX - textGap;
      const textCx = (textL + textR) / 2;

      let y = HEADER_TOP + 4.6;
      const lineH = 4.4;

      doc.setTextColor(...GRAY_MID);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.text('Republic of the Philippines', textCx, y, { align: 'center' });

      y += lineH;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text('NATIONAL POLICE COMMISSION', textCx, y, { align: 'center' });

      y += lineH;
      doc.setTextColor(...GRAY_DARK);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.text('PHILIPPINE NATIONAL POLICE', textCx, y, { align: 'center' });

      y += lineH;
      doc.setFontSize(12);
      doc.text('CRIMINAL INVESTIGATION AND DETECTION GROUP', textCx, y, { align: 'center' });

      y += lineH;
      doc.setFontSize(12);
      const { title, address } = reportLetterhead(office);
      doc.text(title, textCx, y, { align: 'center' });

      y += lineH;
      doc.setTextColor(...GRAY_MID);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      if (address) doc.text(address, textCx, y, { align: 'center' });

      // Report title (kept separate from letterhead)
      doc.setTextColor(...GRAY_DARK);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text('MESSAGE CENTER MASTER LIST OF COMMUNICATIONS', cx, TITLE_Y, { align: 'center' });

      // Thin divider before table
      doc.setDrawColor(...GRAY_MID);
      doc.setLineWidth(0.35);
      doc.line(margin, DIVIDER_Y, pageW - margin, DIVIDER_Y);
    };

    // ── Per-page footer ───────────────────────────────────────────────────────
    const drawFooter = () => {
      doc.setDrawColor(...GRAY_MID);
      doc.setLineWidth(0.2);
      doc.line(margin, FOOTER_Y - 2, pageW - margin, FOOTER_Y - 2);
      const now = new Date();
      const generated = now.toLocaleString('en-US', {
        month: '2-digit', day: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
      });
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(6);
      doc.setTextColor(...GRAY_MID);
      doc.text(`Generated: ${generated}`, pageW - margin, FOOTER_Y, { align: 'right' });
    };

    // ── Table ─────────────────────────────────────────────────────────────────
    const pdfColumns = TABLE_COLUMNS.filter((c) => c !== 'Status');
    autoTable(doc, {
      startY: TABLE_START,
      margin: { left: margin, right: margin, top: TABLE_START, bottom: 14 },
      head: [pdfColumns],
      body: displayRecords.map((row) => [
        pdfSafe(row.mcCtrlNo),
        pdfSafe(row.sectionCtrlNo),
        pdfSafe(row.section),
        pdfSafe(toDisplayDate(row.dateReceived)),
        pdfSafe([row.subjectText, ...recordFiles(row).map(file => file.name)].filter(Boolean).join('\n')),
        pdfSafe(row.fromValue),
        pdfSafe(toDisplayDate(row.targetDate) || row.targetDate),
        pdfSafe(row.receivedBy),
        pdfSafe(row.referredTo),
        pdfSafe(toDisplayDate(row.dateReferred)),
        pdfSafe(row.actionTaken),
        pdfSafe(row.remarksText),
        pdfSafe(row.concernedUnits),
        pdfSafe(toDisplayDate(row.dateSent)),
      ]),
      styles: {
        fontSize: 6.8,
        cellPadding: { top: 2, bottom: 2, left: 1.8, right: 1.8 },
        overflow: 'linebreak',
        valign: 'top',
        textColor: GRAY_DARK,
        lineColor: [200, 212, 232],
        lineWidth: 0.15,
      },
      headStyles: {
        fillColor: NAVY,
        textColor: WHITE,
        fontStyle: 'bold',
        fontSize: 7,
        halign: 'center',
        valign: 'middle',
        lineColor: NAVY_DARK,
        lineWidth: 0.3,
        cellPadding: { top: 2.5, bottom: 2.5, left: 1.8, right: 1.8 },
      },
      alternateRowStyles: { fillColor: NAVY_LITE },
      columnStyles: {
        0: { cellWidth: 23, halign: 'center' }, // MC Ctrl No
        1: { cellWidth: 23, halign: 'center' }, // Section Ctrl No
        2: { cellWidth: 14, halign: 'center' }, // Section
        3: { cellWidth: 18, halign: 'center' }, // Date Received
        4: { cellWidth: 39 }, // Subject
        5: { cellWidth: 15, halign: 'center' }, // From
        6: { cellWidth: 17, halign: 'center' }, // Target Date
        7: { cellWidth: 17, halign: 'center' }, // Received By
        8: { cellWidth: 19, halign: 'center' }, // Referred to
        9: { cellWidth: 18, halign: 'center' }, // Date Referred
        10: { cellWidth: 17, halign: 'center' }, // Action Taken
        11: { cellWidth: 18 }, // Remarks
        12: { cellWidth: 17, halign: 'center' }, // Concerned Units
        13: { cellWidth: 18, halign: 'center' }, // Date Sent
      },
      didDrawPage: (data) => {
        drawHeader();
        drawFooter();
        // Push table content below the header on every page
        if (data.pageNumber > 1) {
          // autoTable handles this via margin.top but we set it via startY for p1
        }
      },
    });


    // ── Signatory block (signature lines only) ───────────────────────────────
    const blockW  = contentW / 3;
    let   signY   = (doc.lastAutoTable?.finalY || TABLE_START) + 10;
    if (signY > FOOTER_Y - 38) {
      doc.addPage();
      drawHeader();
      drawFooter();
      signY = TABLE_START;
    }

    // Use provided signatory names for signature lines, render names above the line
    const SIGN_LABELS = ['Prepared by:', 'Noted by:', 'Approved by:'];
    const positions = [
      'Admin PNCO',
      'Chief, Admin Section',
      'Regional Chief',
    ];
    const names = [
      signatories?.adminPnco || '',
      signatories?.chiefAdmin || '',
      signatories?.regionalChief || '',
    ];
    for (let i = 0; i < 3; i++) {
      const bx  = margin + blockW * i;
      const bcx = bx + blockW / 2;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...NAVY);
      doc.text(SIGN_LABELS[i], bx + 4, signY + 2);

      const lineY = signY + 14;
      doc.setDrawColor(...GRAY_MID);
      doc.setLineWidth(0.35);
      doc.line(bx + 6, lineY, bx + blockW - 6, lineY);

      // Name below the line (if provided)
      if (names[i]) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(...GRAY_DARK);
        doc.text(names[i], bcx, lineY + 5, { align: 'center' });
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(...GRAY_MID);
      doc.text(positions[i], bcx, lineY + 10, { align: 'center' });
    }

    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6.5);
    doc.setTextColor(...GRAY_MID);
    doc.text(`Total records: ${displayRecords.length}`, margin, signY + 30);

    const fileName = `DMS_Records_${periodStr.replace(/\s+/g, '_')}.pdf`;
    doc.save(fileName);
  };

  // ── Export CSV/Excel (server-side) ─────────────────────────────────────────
  async function downloadBlob(url, method, body, filename) {
    const response = await fetch(`${API_BASE}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || 'Could not download the export. Check your connection and retry.');
    }
    const blob = await response.blob();
    const href = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href; a.download = filename;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(href);
  }

  const [exporting, setExporting] = useState('');
  const runExport = (format, action) => async (...args) => {
    if (exporting) return;
    setExporting(format);
    try {
      await action(...args);
      showToast('success', 'Export Complete', format + ' file downloaded successfully');
    } catch (error) {
      showToast('error', 'Export Failed', error.message);
    } finally {
      setExporting('');
    }
  };
  const handleExportCsv = () => downloadBlob('/export/csv', 'POST', { section: isMc ? null : currentUser.section }, 'records.csv');
  const handleExportExcel = () => downloadBlob('/export', 'POST', { section: isMc ? null : currentUser.section }, 'records.xlsx');

  return {
    records, setRecords, latest, editors, newer, conflict, setConflict, deleting, syncError,
    isSaving,
    isLoadingRecords,
    recordForm, setRecordForm, recordDefaults, resetRecordForm,
    formErrors, setFormErrors,
    formErrorMessage, setFormErrorMessage,
    editModal, setEditModal,
    editForm, setEditForm,
    editBaseline, setEditBaseline,
    editFormErrors, setEditFormErrors,
    editFormErrorMessage, setEditFormErrorMessage,
    handleFieldChange,
    handleEditFieldChange,
    previewCtrlNumbers,
    handleSaveRecord,
    handleOpenEdit,
    handleUpdateRecord,
    handleDeleteRecord,
    exporting,
    handleExportPdf: runExport('PDF', handleExportPdf),
    handleExportCsv: runExport('CSV', handleExportCsv),
    handleExportExcel: runExport('Excel', handleExportExcel),
    refreshRecords,
  };
}
