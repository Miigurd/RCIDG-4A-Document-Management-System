import { API_BASE } from './constants';

export async function copyCode(input) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(input.value);
      return 'Code copied.';
    }
    input.focus();
    input.select();
    if (document.execCommand?.('copy')) return 'Code copied.';
  } catch {
    input.focus();
    input.select();
  }
  return 'Code selected. Copy it manually.';
}

// ─── URL helpers ─────────────────────────────────────────────────────────────

export function recordFiles(record) {
  const url = record.subjectFileUrl;
  return record.attachments ?? (url ? [{ url, name: url.split('/').pop() }] : []);
}

export function getRecordFileHref(recordId, fileUrl) {
  return API_BASE + '/records/' + recordId + '/file?file=' + encodeURIComponent(fileUrl);
}

// ─── Date helpers ─────────────────────────────────────────────────────────────

/** YYYY-MM-DD → MM/DD/YYYY for display */
export function displayTimestamp(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-US', {
    month: '2-digit', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

export function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function toDisplayDate(isoDate) {
  if (!isoDate) return '';
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  return `${match[2]}/${match[3]}/${match[1]}`;
}

/** MM/DD/YYYY → YYYY-MM-DD for storage */
export function toIsoDate(displayDate) {
  if (!displayDate) return '';
  const match = displayDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return displayDate;
  return `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`;
}

// ─── Remarks helpers ──────────────────────────────────────────────────────────

export function parseRemarksFlags(remarksText) {
  const raw = String(remarksText || '').trim();
  if (!raw) return { remarksEmail: false, remarksViber: false, remarksHardCopy: false, remarksCustom: false, remarksCustomText: '' };

  // Only the full standard delivery format represents checkboxes. Preserve mixed text.
  if (!/^sent through (?:email|viber|hard ?copy)(?:\s*\/\s*(?:email|viber|hard ?copy))*$/i.test(raw)) {
    return { remarksEmail: false, remarksViber: false, remarksHardCopy: false, remarksCustom: true, remarksCustomText: raw };
  }

  const content = raw.replace(/^\s*sent through\s*/i, '');
  const tokens = content.split('/').map((p) => p.trim().toLowerCase()).filter(Boolean);
  return {
    remarksEmail: tokens.includes('email'),
    remarksViber: tokens.includes('viber'),
    remarksHardCopy: tokens.includes('hardcopy') || tokens.includes('hard copy'),
    remarksCustom: false,
    remarksCustomText: '',
  };
}

// ─── API fetch factory ────────────────────────────────────────────────────────

/**
 * Returns a fetch wrapper that always sends the current authToken.
 * Call inside a hook/component so the closure captures the latest token.
 */
export function makeApiFetch(authToken) {
  return async function apiFetch(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    const isFormData = options.body instanceof FormData;
    if (!isFormData) headers['Content-Type'] = 'application/json';
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const response = await fetch(`${API_BASE}${path}`, { ...options, headers }).catch(() => {
      throw new Error('Cannot reach the DMS server. Check your connection and try again.');
    });
    const data = await response.json().catch(() => ({}));
    if (authToken && response.status === 401) window.dispatchEvent(new CustomEvent('dms-session-expired',{detail:authToken}));
    if (!response.ok) throw Object.assign(new Error(data.error || 'Request failed'), { conflict: data.conflict, code: data.code });
    return data;
  };
}
