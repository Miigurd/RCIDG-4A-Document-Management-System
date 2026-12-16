const path = require('path');
const fs = require('fs');
const { startupUrl, transportOptions } = require('./lib/transport');
const live = process.argv.includes('--live');
if (live) process.env.NODE_ENV = 'production';
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const ExcelJS = require('exceljs');
const { rateLimit } = require('express-rate-limit');
const helmet = require('helmet');
const { Server } = require('socket.io');
function reportConfigError(error) {
  console.error(error.message);
  Promise.resolve(reportLaunchResult('startup-failed')).finally(() => process.exit(1));
}
if (live) process.once('uncaughtException', reportConfigError);
const config = require('./lib/hostConfig').loadHostConfig();
const { controlNumberPrefix, requireOfficeFeature } = require('./lib/officePolicy');
if (live) process.off('uncaughtException', reportConfigError);

const { db, initDb, isSqlite } = require('./lib/db');
const { seedUsers, retireDefaultPasswords } = require('./lib/seedUsers');

const security = require('./lib/accountSecurity');
const app = express();

// Security Headers
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  crossOriginOpenerPolicy: false,   // disable — requires HTTPS on non-localhost
  strictTransportSecurity: process.env.DMS_NETWORK_MODE === 'zerotier',
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'ws:', 'wss:'],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameSrc: ["'self'"],
      // upgrade-insecure-requests intentionally omitted — app runs on HTTP
    },
  },
}));

// CORS Configuration
const corsOptions = {
  origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000'],
  credentials: true,
  optionsSuccessStatus: 200
};
app.use(cors(corsOptions));
app.use(express.json());

// Silence Chrome DevTools auto-probe (harmless browser request)
app.get('/.well-known/appspecific/com.chrome.devtools.json', (req, res) => res.json({}));

// Async Error Handler
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// Rate Limiting
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  skipSuccessfulRequests: true,
  max: Number(process.env.LOGIN_RATE_LIMIT || 10), // env-overridable; set LOGIN_RATE_LIMIT=50 in .env for testing
  message: { error: 'Too many login attempts, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});

const credentialAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => String(req.user?.username || req.body?.username || '').trim().toLowerCase().slice(0, 200),
  skip: (req) => !req.user?.username && typeof req.body?.username !== 'string',
  message: { error: 'Too many attempts for this account. Try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: Number(process.env.API_RATE_LIMIT || 500), // env-overridable; generous default for single-office use
  standardHeaders: true,
  legacyHeaders: false,
});

// Apply API rate limiter globally — skip the login endpoint (has its own stricter limiter)
app.use((req, res, next) => {
  if (req.path === '/auth/login') return next();
  return apiLimiter(req, res, next);
});

const { uploadDir } = config;
app.get('/config/office', (req, res) => res.set('Cache-Control', 'no-store').json(config.office));

// Convert D-Mon-YY / DD-Mon-YY / DD-Mon-YYYY → YYYY-MM-DD; leaves ISO dates and blanks untouched
const MONTH_NUM = {
  jan:'01',feb:'02',mar:'03',apr:'04',may:'05',jun:'06',
  jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12',
};
function displayDate(value) {
  return String(value ?? '').replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$2/$3/$1');
}

function normalizeDate(value) {
  const us = value?.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (us) return us[3] + '-' + us[1] + '-' + us[2];
  if (!value || /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return value;
  const m = value.trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/);
  if (!m) return value;
  const day  = m[1].padStart(2, '0');
  const mon  = MONTH_NUM[m[2].toLowerCase()];
  if (!mon) return value;
  const rawY = parseInt(m[3], 10);
  const year = rawY < 100 ? 2000 + rawY : rawY;
  return `${year}-${mon}-${day}`;
}

function getMonthFolder(dateString) {
  const sourceDate = dateString ? new Date(`${dateString}T00:00:00`) : new Date();
  const safeDate = Number.isNaN(sourceDate.getTime()) ? new Date() : sourceDate;
  return safeDate.toLocaleString('en-US', { month: 'long' }).toLowerCase();
}

function sanitizeFolderName(value, fallback) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-');
  return normalized || fallback;
}

function resolveStoredFilePath(subjectFileUrl) {
  const relativeUrl = String(subjectFileUrl || '')
    .replace(/^\/uploads\/?/, '')
    .replace(/^\/+/, '');
  const normalizedRelative = path.normalize(relativeUrl).replace(/^([.]{2}[\\/])+/, '');
  const resolvedPath = path.resolve(uploadDir, normalizedRelative);
  if (!resolvedPath.startsWith(path.resolve(uploadDir) + path.sep)) {
    return null;
  }
  return resolvedPath;
}

const maxFileSizeMb = Number(process.env.MAX_FILE_SIZE_MB || 50);
const upload = multer({
  dest: uploadDir,
  limits: { fileSize: maxFileSizeMb * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['.pdf', '.docx'];
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!allowed.includes(ext)) {
      cb(new Error('Only PDF and DOCX files are allowed'));
      return;
    }
    cb(null, true);
  },
});

const jwtSecret = process.env.JWT_SECRET || 'change-me';

if (jwtSecret === 'change-me') {
  console.warn('WARNING: JWT_SECRET is using the default insecure value. Set JWT_SECRET in your .env file.');
}

const DEFAULT_FROM = {
  INVES: 'IND',
  OPN: 'OMD',
  INTEL: 'ID',
  ADM: 'ARMD',
  PCR: 'PCRS',
  ISO: 'ISO',
  PSMU: 'PSMU',
};

const DEFAULT_RECEIVED_BY = {
  INVES: ['NUP Tala'],
  OPN: ['NUP Aldrin', 'PCPL Bueno', 'PAT Duyag'],
  INTEL: ['NUP Joyce', 'PCPL Jose'],
  ADM: ['NUP San Pedro', 'PMSG Foncardas'],
  PCR: [],
  ISO: ['NUP Tala'],
  PSMU: [],
};

function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      sid: user.sid,
      session_version: user.session_version,
      username: user.username,
      role: user.role,
      section: user.section,
    },
    jwtSecret,
    { noTimestamp: true },
  );
}

function invalidSession() {
  return Object.assign(new Error('Session expired'), { code: 'INVALID_SESSION' });
}
async function verifiedSession(token) {
  let claims;
  try {
    claims = jwt.verify(token, jwtSecret);
  } catch {
    throw invalidSession();
  }
  const u = claims.id && (await db.getUserById(claims.id));
  if (
    !security.canSignIn(u) ||
    !security.sessionActive(u) || claims.sid !== u.active_session ||
    claims.session_version !== u.session_version ||
    claims.role !== u.role ||
    claims.username !== u.username ||
    claims.section !== u.section
  )
    throw invalidSession();
  return claims;
}
async function broadcastRecord(event, data) {
  if (!io) return;
  for (const socket of io.of('/').sockets.values()) {
    try {
      const account = await verifiedSession(socket.handshake.auth.token);
      if (account.role === 'SECTION' && !parseSections(account.section).map(normalizeSection).includes(normalizeSection(data.section))) continue;
      socket.emit(event, data);
    } catch (error) {
      if (error.code === 'INVALID_SESSION') socket.disconnect(true);
    }
  }
}
function disconnectUser(id) {
  io?.in('user:' + id).disconnectSockets(true);
}

async function authMiddleware(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    req.user = await verifiedSession(token);
    res.set('Cache-Control', 'no-store');
    req.user.rawSection = req.user.section;
    req.user.sections = parseSections(req.user.section).map(normalizeSection);
    req.user.section = serializeSections(req.user.sections);
    return next();
  } catch (err) {
    if (err.code !== 'INVALID_SESSION') return next(err);
    return res.status(401).json({ error: 'Invalid token' });
  }
}

function requireRole(roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    return next();
  };
}

/** Block VIEWER role from any write operation */
function denyViewer(req, res, next) {
  if (req.user?.role === 'VIEWER') {
    return res.status(403).json({ error: 'Viewers cannot modify records' });
  }
  return next();
}

// Parse the section field from the DB/JWT — may be a plain string or a JSON array string
function parseSections(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  const t = String(value).trim();
  if (t.startsWith('[')) {
    try { return JSON.parse(t); } catch { return [t]; }
  }
  return t ? [t] : [];
}

// Serialize sections: single section stays as plain string; multiple become JSON array
function serializeSections(arr) {
  if (!arr || arr.length === 0) return null;
  return arr.length === 1 ? arr[0] : JSON.stringify(arr);
}

function normalizeSection(section) {
  return section === 'PMSU' ? 'PSMU' : section;
}

function validateInput(schema) {
  return (req, res, next) => {
    const data = { ...req.body, ...req.query, ...req.params };
    const errors = [];
    
    for (const [field, rules] of Object.entries(schema)) {
      const value = data[field];
      
      if (rules.required && (value === undefined || value === null || value === '')) {
        errors.push(`${field} is required`);
        continue;
      }
      
      if (value && rules.type === 'string' && typeof value !== 'string') {
        errors.push(`${field} must be a string`);
      }
      
      if (value && rules.type === 'number' && typeof value !== 'number') {
        errors.push(`${field} must be a number`);
      }
      
      if (value && rules.maxLength && value.length > rules.maxLength) {
        errors.push(`${field} must be at most ${rules.maxLength} characters`);
      }
      
      if (value && rules.pattern && !rules.pattern.test(value)) {
        errors.push(`${field} has invalid format`);
      }
      
      if (value && rules.enum && !rules.enum.includes(value)) {
        errors.push(`${field} must be one of: ${rules.enum.join(', ')}`);
      }
    }
    
    if (errors.length > 0) {
      return res.status(400).json({ error: errors.join('. ') });
    }
    
    next();
  };
}

function sanitizeInput(data) {
  const sanitized = {};
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === 'string') {
      sanitized[key] = value.trim();
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

function validateDisposition(payload, current = {}) {
  // Partial updates retain omitted or null fields, just like db.updateRecord.
  const filled = key => String(payload[key] ?? current[key] ?? '').trim() !== '';
  const errors = [];
  if (filled('referredTo') !== filled('dateReferred')) {
    errors.push('Complete both Referred to and Date Referred, or leave both blank');
  }
  const isDrafted = String(payload.actionTaken ?? current.actionTaken ?? '').trim().toUpperCase() === 'DRAFTED';
  const sent = ['actionTaken', 'concernedUnits', 'dateSent'];
  if (!isDrafted && sent.some(filled) && !sent.every(filled)) {
    errors.push('Complete Action Taken, Concerned Units and Date Sent together, or leave all three blank');
  }
  return errors;
}

function validateDates(payload) {
  const errors = [];
  const { dateReceived, targetDate, dateSent } = payload;
  
  if (dateReceived && !/^\d{4}-\d{2}-\d{2}$/.test(dateReceived)) {
    errors.push('Date received must be in YYYY-MM-DD format');
  }
  
  // Non-date strings (e.g. 'daily', 'N/A', 'after 3 days') are allowed as text descriptions — no validation needed
  
  // Non-date strings for dateSent (e.g. 'weekly', 'N/A') are allowed as text descriptions — no validation needed
  
  // Validate date logic only if dates are in proper format
  if (dateReceived && targetDate && /^\d{4}-\d{2}-\d{2}$/.test(dateReceived) && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    const received = new Date(dateReceived);
    const target = new Date(targetDate);
    
    if (target < received) {
      errors.push('Target date cannot be earlier than date received');
    }
  }
  
  if (dateReceived && dateSent && /^\d{4}-\d{2}-\d{2}$/.test(dateReceived) && /^\d{4}-\d{2}-\d{2}$/.test(dateSent)) {
    const received = new Date(dateReceived);
    const sent = new Date(dateSent);
    
    if (sent < received) {
      errors.push('Date sent cannot be earlier than date received');
    }
  }
  
  return errors;
}

function normalizeRemarks(payload) {
  // If "Others" is selected, store only the raw custom text (no "sent through" prefix)
  if (payload.remarksCustom && payload.remarksCustomText && String(payload.remarksCustomText).trim()) {
    return String(payload.remarksCustomText).trim();
  }

  const selected = [];
  if (payload.remarksEmail) selected.push('email');
  if (payload.remarksViber) selected.push('viber');
  if (payload.remarksHardCopy) selected.push('hardcopy');

  if (selected.length === 0) return '';
  return `sent through ${selected.join('/ ')}`;
}

function coerceRemarksText(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  // Already in the desired format.
  if (raw.toLowerCase().startsWith('sent through')) return raw;

  // Strip brackets from previously formatted values.
  if (raw.startsWith('[') && raw.endsWith(']')) {
    const inner = raw.slice(1, -1).trim();
    if (inner.toLowerCase().startsWith('sent through')) return inner;
  }

  // Backward-compat: older records were stored like: "Email / Viber" or "Hard Copy".
  if (!/^(email|viber|hard ?copy)(\s*\/\s*(email|viber|hard ?copy))*$/i.test(raw)) return raw;
  const tokens = raw
    .split('/')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .map((part) => {
      if (part === 'hard copy' || part === 'hardcopy') return 'hardcopy';
      if (part === 'email') return 'email';
      if (part === 'viber') return 'viber';
      return '';
    })
    .filter(Boolean);

  if (tokens.length === 0) return '';
  const order = { email: 1, viber: 2, hardcopy: 3 };
  const uniqueSorted = Array.from(new Set(tokens)).sort((a, b) => order[a] - order[b]);
  return `sent through ${uniqueSorted.join('/ ')}`;
}

// ── Field-length validation ──────────────────────────────────────────────────
const FIELD_MAX_LENGTHS = {
  subjectText: 500,
  fromValue: 100,
  receivedBy: 100,
  referredTo: 100,
  concernedUnits: 200,
  actionTaken: 50,
};

function validateFieldLengths(payload) {
  const errors = [];
  for (const [field, max] of Object.entries(FIELD_MAX_LENGTHS)) {
    const val = payload[field];
    if (val && typeof val === 'string' && val.length > max) {
      errors.push(`${field} must be at most ${max} characters`);
    }
  }
  return errors;
}

// PSMU uses YYYY-MMDD. Other sections use YYMMDD.
function formatSectionCtrlNo(prefix, section, dateStr, seq) {
  const compactDate = dateStr.replace(/-/g, '');
  const date = section === 'PSMU'
    ? `${compactDate.slice(0, 4)}-${compactDate.slice(4)}`
    : compactDate.slice(2);
  const padded = String(seq).padStart(2, '0');
  const suffix = section ? `-${section}` : '-MC';
  return `${prefix}${suffix}-${date}-${padded}`;
}

// MC control number format: PREFIX-MC-YYYY-MMDD-NN
function formatMcCtrlNo(prefix, dateStr, seq) {
  const [yyyy, mm, dd] = String(dateStr || '').split('-');
  const date = yyyy && mm && dd ? `${yyyy}-${mm}${dd}` : String(dateStr || '');
  const padded = String(seq).padStart(2, '0');
  return `${prefix}-MC-${date}-${padded}`;
}

function validAccountSection(value) {
  if (typeof value !== 'string') return false;
  const sections = parseSections(value);
  return Array.isArray(sections) && sections.length > 0 && sections.every(name => Object.hasOwn(DEFAULT_FROM, normalizeSection(name)));
}
security.install({
  validAccountSection, app, auth: authMiddleware, mc: requireRole(['MC']),
  limiter: [loginLimiter, credentialAccountLimiter], sign: signToken, disconnect: disconnectUser,
});

app.get('/auth/verify', authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

// Compatibility for clients that request a refresh.
app.post('/auth/refresh', authMiddleware, (req, res) => {
  const freshToken = signToken({ ...req.user, section: req.user.rawSection });
  res.json({ token: freshToken });
});

app.get('/users/me', authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

app.get('/sections', (_req, res) => {
  res.json({ sections: ['INVES', 'INTEL', 'ADM', 'OPN', 'PCR', 'ISO', 'PSMU'] });
});

async function getNextControlNumbers(section, dateReceived, preview = false, sectionOverride = '') {
  const getCounter = preview ? db.getNextCounterPreview : db.getNextCounter;
  const mcSeq = await getCounter({ scope: 'MC', section: null, dateReceived });
  const prefix = controlNumberPrefix(config.office.officeId);
  const mcCtrlNo = formatMcCtrlNo(prefix, dateReceived, mcSeq);
  const sectionCtrlNo = sectionOverride || formatSectionCtrlNo(
    prefix, section, dateReceived, await getCounter({ scope: 'SECTION', section, dateReceived }),
  );
  return { mcCtrlNo, sectionCtrlNo };
}

app.post('/control-numbers/next', authMiddleware, requireRole(['MC']), async (req, res) => {
  const { section, dateReceived } = req.body;
  if (!section) return res.status(400).json({ error: 'Section is required' });
  if (!dateReceived) return res.status(400).json({ error: 'Date received is required' });
  const result = await getNextControlNumbers(section, dateReceived, false);
  res.json(result);
});

app.post('/control-numbers/preview', authMiddleware, async (req, res) => {
  const { section, dateReceived } = req.body;
  if (!section) return res.status(400).json({ error: 'Section is required' });
  if (!dateReceived) return res.status(400).json({ error: 'Date received is required' });
  if (req.user.role === 'SECTION' && !req.user.sections.includes(section)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const result = await getNextControlNumbers(section, dateReceived, true);
  res.json(result);
});

// Keep uploads temporary until the versioned record write succeeds.
function withRecordFiles(save) {
  return asyncHandler(async (req, res) => {
    req.files ||= [];
    try {
      if (req.is('multipart/form-data')) {
        try {
          req.body = JSON.parse(req.body.record || '{}');
        } catch {
          return res.status(400).json({ error: 'Invalid record data' });
        }
      }
      if (!req.body || typeof req.body !== 'object') req.body = {};
      delete req.body.attachments;
      delete req.body.subjectFileUrl;
      await save(req, res);
    } finally {
      if (!req.filesSaved) {
        for (const file of req.files) removeStoredFile(file.path);
      }
    }
  });
}

function removeStoredFile(filePath) {
  if (!filePath) return;
  try {
    fs.unlinkSync(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Failed to remove attachment:', error);
  }
}

async function fileDigest(filePath) {
  const hash = require('node:crypto').createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function duplicateUpload(files, kept = []) {
  if (!files.length) return;
  const hashes = new Set();
  for (const file of kept) {
    const stored = resolveStoredFilePath(file.url);
    if (!file.digest && stored && fs.existsSync(stored)) file.digest = await fileDigest(stored);
    if (file.digest) hashes.add(file.digest);
  }
  for (const file of files) {
    file.digest = await fileDigest(file.path);
    if (hashes.has(file.digest)) return file.originalname + ' has the same contents as another attachment. Remove the duplicate and try again.';
    hashes.add(file.digest);
  }
}

function storeFiles(files, record) {
  if (!files.length) return [];
  const month = sanitizeFolderName(getMonthFolder(record.dateReceived), 'unknown-month');
  const section = sanitizeFolderName(record.section, 'general');
  const dir = path.join(uploadDir, month, section);
  fs.mkdirSync(dir, { recursive: true });
  return files.map(file => {
    const stored = file.filename + path.extname(file.originalname).toLowerCase();
    const destination = path.join(dir, stored);
    fs.renameSync(file.path, destination);
    file.path = destination;
    const decoded = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const name = (decoded.includes('\uFFFD') ? file.originalname : decoded).replace(/[\x00-\x1f]/g, '');
    return { name, digest: file.digest, url: '/uploads/' + [month, section, stored].join('/') };
  });
}

function selectedAttachment(req, record) {
  return req.query.file === undefined ? record.attachments[0]
    : record.attachments.find(file => file.url === req.query.file);
}

app.post('/records', authMiddleware, denyViewer, upload.array('file'), withRecordFiles(async (req, res) => {
  const payload = sanitizeInput(req.body);
  
  if (req.user.role === 'SECTION' && !req.user.sections.includes(payload.section)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  
  if (!payload.section || !payload.dateReceived) {
    return res.status(400).json({ error: 'Section and date received are required' });
  }

  const lengthErrors = validateFieldLengths(payload);
  if (lengthErrors.length > 0) {
    return res.status(400).json({ error: lengthErrors.join('. ') });
  }

  const errors = [...validateDates(payload), ...validateDisposition(payload)];
  if (errors.length > 0) {
    return res.status(400).json({ error: errors.join('. ') });
  }
  
  const duplicate = await duplicateUpload(req.files);
  if (duplicate) return res.status(400).json({ error: duplicate });
  const sectionOverride = typeof payload.sectionCtrlNo === 'string' ? payload.sectionCtrlNo : '';
  const { mcCtrlNo, sectionCtrlNo } = await getNextControlNumbers(payload.section, payload.dateReceived, false, sectionOverride);
  const remarksText = normalizeRemarks(payload);
  
  // Calculate initial status
  const initialStatus = db.calculateStatus({ ...payload, dateSent: payload.dateSent });
  
  const record = await db.createRecord({ 
    ...payload, 
    mcCtrlNo, 
    sectionCtrlNo, 
    remarks: remarksText,
    status: initialStatus,
    attachments: storeFiles(req.files, payload),
  });
  req.filesSaved = true;
  
  // Create audit log for record creation
  await db.createAuditLog({
    recordId: record.id,
    action: 'CREATE',
    fieldName: null,
    oldValue: null,
    newValue: JSON.stringify(record),
    section: record.section,
    sectionCtrlNo: record.sectionCtrlNo,
    mcCtrlNo: record.mcCtrlNo,
    performedBy: req.user.username,
    ipAddress: req.ip,
    userAgent: req.get('user-agent')
  });
  
  const recordWithRemarks = { ...record, remarksText };
  
  // Emit real-time event (includes creator username so clients can ignore their own actions)
  if (io) {
    await broadcastRecord('record_created', { ...recordWithRemarks, _actionBy: req.user.username });
  }
  
  res.json(recordWithRemarks);
}));

async function visibleRecords(req, query = req.query) {
  const { section, startDate, endDate, actionTaken, search } = query;
  const filters = {};
  if (req.user.role === 'SECTION') {
    const allowed = req.user.sections;
    if (!allowed.length || (section && section !== 'ALL' && !allowed.includes(section))) return [];
    filters.sections = section && section !== 'ALL' ? [section] : allowed;
  } else if (section && section !== 'ALL') {
    filters.section = section;
  }
  const rows = await db.listRecords(filters);
  const term = typeof search === 'string' ? search.trim().toLowerCase() : '';
  return rows.filter(row => {
    if ((startDate && row.dateReceived < startDate) || (endDate && row.dateReceived > endDate)) return false;
    if (actionTaken && row.actionTaken !== actionTaken) return false;
    return !term || [row.mcCtrlNo, row.sectionCtrlNo, row.section, row.subjectText, ...row.attachments.map(file => file.name), row.fromValue,
      row.receivedBy, row.actionTaken, row.remarks, row.concernedUnits].some(value =>
        String(value ?? '').toLowerCase().includes(term));
  });
}

app.post('/assistant/ask', authMiddleware, requireOfficeFeature(config.office, 'assistant'),
  requireRole(['MC', 'SECTION', 'VIEWER']),
  asyncHandler(require('./lib/assistant').createHandler({
    read: req => visibleRecords(req, {}),
    sections: Object.keys(DEFAULT_FROM),
    audit: (user, outcome) => db.securityTransaction(q =>
      security.audit(q, user.username, 'DMS Assistant', outcome)),
  })));

app.get('/records/stats', authMiddleware, asyncHandler(async (req, res) => {
  const rows = await visibleRecords(req);
  const bySection = Object.create(null);
  const byActionTaken = Object.create(null);
  for (const row of rows) {
    bySection[row.section] = (bySection[row.section] || 0) + 1;
    const action = row.actionTaken || 'Unspecified';
    byActionTaken[action] = (byActionTaken[action] || 0) + 1;
  }
  res.json({ totalRecords: rows.length, bySection, byActionTaken });
}));

app.get('/records', authMiddleware, async (req, res) => {
  const allRecords = await visibleRecords(req);

  // Return all records without pagination limit
  res.json({
    records: allRecords.map((row) => ({
      ...row,
      remarksText: coerceRemarksText(row.remarks)
    })),
    pagination: {
      total: allRecords.length,
      page: 1,
      limit: allRecords.length,
      totalPages: 1
    }
  });
});

// Validate control numbers for missing or duplicate entries
app.get('/records/validate-control-numbers', authMiddleware, asyncHandler(async (req, res) => {
  const { section, dateReceived } = req.query;
  
  if (!section) {
    return res.status(400).json({ error: 'Section parameter is required' });
  }
  
  if (!dateReceived) {
    return res.status(400).json({ error: 'dateReceived parameter is required' });
  }
  
  // Check permissions
  if (req.user.role === 'SECTION' && !req.user.sections.includes(section)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  
  const validation = await db.validateControlNumbers(section, dateReceived);
  
  return res.json({
    section,
    dateReceived,
    ...validation,
    status: validation.hasProblems ? 'issues_found' : 'ok'
  });
}));

// Reset counters for a specific section/date (admin only)
app.post('/records/reset-counters', authMiddleware, requireRole(['MC']), asyncHandler(async (req, res) => {
  const { section, dateReceived } = req.body;
  
  if (!section) {
    return res.status(400).json({ error: 'Section is required' });
  }
  
  if (!dateReceived) {
    return res.status(400).json({ error: 'dateReceived is required' });
  }
  
  const result = await db.resetCountersForSection(section, dateReceived);
  const validation = await db.validateControlNumbers(section, dateReceived);
  
  return res.json({
    ok: true,
    section,
    dateReceived,
    resetResult: result,
    validation
  });
}));

// Check for duplicate records before saving (same subject text within ±30 days)
app.get('/records/check-duplicate', authMiddleware, asyncHandler(async (req, res) => {
  const { subjectText, fromValue, dateReceived, section, excludeId } = req.query;

  if (!subjectText || !subjectText.trim()) {
    return res.json({ hasDuplicates: false, matches: [] });
  }

  // Section users can only check their own section(s)
  const resolvedSection = section || (req.user.role === 'SECTION' ? req.user.sections[0] : null);
  if (req.user.role === 'SECTION' && (!resolvedSection || !req.user.sections.includes(resolvedSection))) {
    return res.status(403).json({ error: 'Choose a section assigned to your account.' });
  }

  const matches = await db.findDuplicates({
    subjectText: subjectText.trim(),
    fromValue,
    dateReceived,
    section: resolvedSection,
    excludeId: excludeId ? Number(excludeId) : undefined,
  });

  return res.json({ hasDuplicates: matches.length > 0, matches });
}));

app.get('/records/:id', authMiddleware, async (req, res) => {
  const record = await db.getRecord(req.params.id);
  if (!record) return res.status(404).json({ error: 'Not found' });
  if (req.user.role === 'SECTION' && !req.user.sections.includes(record.section)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  res.json(record);
});

const updateWithFiles = withRecordFiles(async (req, res) => {
  try {
    const record = await db.getRecord(req.params.id);
    if (!record) return res.status(404).json({ error: 'Not found' });
    if (req.user.role === 'SECTION' && !req.user.sections.includes(record.section)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    
    const fileOnly = req.method !== 'PUT';
    const payload = fileOnly ? {} : sanitizeInput(req.body);
    if (typeof payload.sectionCtrlNo !== 'string' || !payload.sectionCtrlNo) delete payload.sectionCtrlNo;
    if (req.method === 'POST' && !req.files.length) {
      return res.status(400).json({ error: 'No file uploaded' });
    }
    if (req.method === 'DELETE') {
      const file = selectedAttachment(req, record);
      if (!file) return res.status(404).json({ error: 'No file to remove' });
      payload.removeFiles = [file.url];
    }
    if (req.user.role === 'SECTION' && payload.section && !req.user.sections.includes(payload.section)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const remove = payload.removeFiles ?? [];
    if (!Array.isArray(remove) || remove.some(url => !record.attachments.some(file => file.url === url))) {
      return res.status(400).json({ error: 'Unknown attachment' });
    }
    const kept = record.attachments.filter(file => !remove.includes(file.url));
    const lengthErrors = validateFieldLengths(payload);
    if (lengthErrors.length > 0) {
      return res.status(400).json({ error: lengthErrors.join('. ') });
    }
    const errors = [...validateDates(payload), ...(fileOnly ? [] : validateDisposition(payload, record))];
    if (errors.length > 0) {
      return res.status(400).json({ error: errors.join('. ') });
    }
    
    const editsRemarks = ['remarksCustom', 'remarksEmail', 'remarksViber', 'remarksHardCopy', 'remarksCustomText']
      .some(key => Object.hasOwn(payload, key));
    const remarksText = editsRemarks ? normalizeRemarks(payload) : record.remarks;
    
    // Calculate new status based on updates
    const newStatus = fileOnly ? record.status : db.calculateStatus({
      ...record, 
      ...payload,
    });
    
    // Track field changes for audit log
    const fieldsToTrack = [
      'sectionCtrlNo', 'section', 'dateReceived', 'subjectText', 'fromValue', 'targetDate',
      'receivedBy', 'referredTo', 'dateReferred', 'actionTaken', 'remarks', 'concernedUnits', 'dateSent', 'status'
    ];
    
    const changes = [];
    fieldsToTrack.forEach(field => {
      let oldValue = record[field];
      let newValue = field === 'remarks' ? remarksText : 
                     field === 'status' ? newStatus : 
                     payload[field];
      
      if (newValue !== undefined && oldValue !== newValue) {
        changes.push({
          fieldName: field,
          oldValue: String(oldValue || ''),
          newValue: String(newValue || '')
        });
      }
    });
    
    const duplicate = await duplicateUpload(req.files, kept);
    if (duplicate) return res.status(400).json({ error: duplicate });
    const attachments = [...kept, ...storeFiles(req.files, { ...record, ...payload })];
    if (remove.length || req.files.length) {
      const names = files => files.map(file => file.name).join(', ');
      changes.push({ fieldName: 'attachments', oldValue: names(record.attachments), newValue: names(attachments) });
    }
    const updated = await db.updateRecord(req.params.id, {
      ...payload,
      version: payload.version ?? record.version,
      updatedBy: req.user.username,
      attachments,
      remarks: remarksText, 
      status: newStatus 
    });
    
    if (!updated) return res.status(404).json({ error: 'Not found' });
    req.filesSaved = true;
    remove.forEach(url => removeStoredFile(resolveStoredFilePath(url)));

    // Create audit logs for each changed field
    for (const change of changes) {
      await db.createAuditLog({
        recordId: record.id,
        action: 'UPDATE',
        fieldName: change.fieldName,
        oldValue: change.oldValue,
        newValue: change.newValue,
        section: record.section,
        sectionCtrlNo: record.sectionCtrlNo,
        mcCtrlNo: record.mcCtrlNo,
        performedBy: req.user.username,
        ipAddress: req.ip,
        userAgent: req.get('user-agent')
      });
    }
    
    const updatedWithRemarks = { ...updated, remarksText };
    
    // Emit real-time event (includes updater username so clients can ignore their own actions)
    if (io) {
      await broadcastRecord('record_updated', { ...updatedWithRemarks, _actionBy: req.user.username });
    }
    
    res.json(updatedWithRemarks);
  } catch (error) {
    // Handle version conflict specifically
    if (error.code === 'VERSION_CONFLICT') {
      return res.status(409).json({ 
        error: error.message,
        code: 'VERSION_CONFLICT',
        currentVersion: error.currentVersion,
        clientVersion: error.clientVersion
      });
    }
    // Re-throw other errors to be caught by global error handler
    throw error;
  }
});

app.put('/records/:id', authMiddleware, denyViewer, upload.array('file'), updateWithFiles);
app.post('/records/:id/upload', authMiddleware, denyViewer, upload.array('file'), updateWithFiles);
app.delete('/records/:id/file', authMiddleware, denyViewer, updateWithFiles);

app.delete('/records/:id', authMiddleware, denyViewer, asyncHandler(async (req, res) => {
  const record = await db.getRecord(req.params.id);
  if (!record) return res.status(404).json({ error: 'Not found' });
  if (req.user.role === 'SECTION' && !req.user.sections.includes(record.section)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  
  // Create audit log for deletion
  await db.createAuditLog({
    recordId: record.id,
    action: 'DELETE',
    fieldName: null,
    oldValue: JSON.stringify(record),
    newValue: null,
    section: record.section,
    sectionCtrlNo: record.sectionCtrlNo,
    mcCtrlNo: record.mcCtrlNo,
    performedBy: req.user.username,
    ipAddress: req.ip,
    userAgent: req.get('user-agent')
  });
  
  // Store section and date before deleting
  const { section, dateReceived } = record;
  
  await db.deleteRecord(req.params.id);
  record.attachments.forEach(file => removeStoredFile(resolveStoredFilePath(file.url)));
  
  // Reset counters for this section/date to avoid gaps
  try {
    const resetResult = await db.resetCountersForSection(section, dateReceived);
    console.log(`Counters reset for ${section} on ${dateReceived}:`, resetResult);
    
    // Validate for any issues
    const validation = await db.validateControlNumbers(section, dateReceived);
    if (validation.hasProblems) {
      console.warn('Control number issues detected:', validation);
    }
    
    // Emit real-time event (includes deleter username so clients can ignore their own actions)
    if (io) {
      await broadcastRecord('record_deleted', { id: record.id, section, dateReceived, _actionBy: req.user.username });
    }
    
    return res.json({ 
      ok: true, 
      countersReset: resetResult,
      validation: validation.hasProblems ? validation : undefined
    });
  } catch (resetError) {
    console.error('Error resetting counters:', resetError);
    // 207 Multi-Status: the deletion succeeded but counter reset failed
    return res.status(207).json({
      ok: true,
      warning: 'Record deleted but counter reset failed',
      resetError: resetError.message,
    });
  }
}));

app.get('/records/:id/file', authMiddleware, asyncHandler(async (req, res) => {
  const record = await db.getRecord(req.params.id);
  if (!record) return res.status(404).json({ error: 'Not found' });
  if (req.user.role === 'SECTION' && !req.user.sections.includes(record.section)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const file = selectedAttachment(req, record);
  if (!file) return res.status(404).json({ error: 'No file' });

  const filePath = resolveStoredFilePath(file.url);
  if (!filePath || !fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found' });

  const ext = path.extname(filePath).toLowerCase();
  const contentTypeByExt = {
    '.pdf': 'application/pdf',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
  const contentType = contentTypeByExt[ext] || 'application/octet-stream';
  res.attachment(file.name);
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', res.getHeader('Content-Disposition').replace(/^attachment/, 'inline'));
  res.sendFile(filePath);
}));

app.post('/export', authMiddleware, requireOfficeFeature(config.office, 'excelExport'), async (req, res) => {
  const { section } = req.body;
  let recordFilter = {};
  if (req.user.role === 'SECTION') {
    const us = req.user.sections;
    if (us.length === 1) recordFilter = { section: us[0] };
    else if (us.length > 1) recordFilter = { sections: us };
  } else if (section) {
    recordFilter = { section };
  }
  const records = await db.listRecords(recordFilter);

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Records');
  sheet.columns = [
    { header: 'MC Ctrl No.', key: 'mcCtrlNo', width: 18 },
    { header: 'Section Ctrl No.', key: 'sectionCtrlNo', width: 22 },
    { header: 'Section', key: 'section', width: 10 },
    { header: 'Date Received', key: 'dateReceived', width: 16 },
    { header: 'Subject', key: 'subjectText', width: 30 },
    { header: 'From', key: 'fromValue', width: 12 },
    { header: 'Target Date', key: 'targetDate', width: 16 },
    { header: 'Received By', key: 'receivedBy', width: 18 },
    { header: 'Referred to', key: 'referredTo', width: 18 },
    { header: 'Date Referred', key: 'dateReferred', width: 16 },
    { header: 'Action Taken', key: 'actionTaken', width: 14 },
    { header: 'Remarks', key: 'remarks', width: 20 },
    { header: 'Concerned Units', key: 'concernedUnits', width: 20 },
    { header: 'Date Sent', key: 'dateSent', width: 16 },
  ];

  const firstAttachmentColumn = sheet.columns.length + 1;
  records.forEach((row) => {
    const line = sheet.addRow({
      ...row, remarks: coerceRemarksText(row.remarks),
      dateReceived: displayDate(row.dateReceived), targetDate: displayDate(row.targetDate),
      dateReferred: displayDate(row.dateReferred), dateSent: displayDate(row.dateSent),
    });
    row.attachments.forEach((file, index) => {
      const column = sheet.getColumn(firstAttachmentColumn + index);
      column.header = 'Attachment ' + (index + 1);
      column.width = 32;
      line.getCell(column.number).value = { text: file.name, hyperlink: file.url };
    });
  });

  const buffer = await workbook.xlsx.writeBuffer();
  res.setHeader('Content-Disposition', 'attachment; filename=records.xlsx');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buffer);
});

// Get audit logs for a specific record
app.get('/records/:id/audit-logs', authMiddleware, asyncHandler(async (req, res) => {
  const record = await db.getRecord(req.params.id);
  if (!record) return res.status(404).json({ error: 'Not found' });
  if (req.user.role === 'SECTION' && !req.user.sections.includes(record.section)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  
  const logs = await db.getAuditLogsForRecord(req.params.id);
  res.json({ logs });
}));

// Get all audit logs — MC sees all; SECTION users see only their section(s)
app.get('/audit-logs', authMiddleware, asyncHandler(async (req, res) => {
  const { limit = '500', offset = '0' } = req.query;
  const logs = await db.getAllAuditLogs(parseInt(limit, 10), parseInt(offset, 10));
  if (req.user.role === 'SECTION') {
    const userSections = req.user.sections;
    return res.json({ logs: logs.filter(l => userSections.includes(l.section)) });
  }
  res.json({ logs });
}));

// Clear all audit logs (MC only)
app.post('/audit-logs/clear', authMiddleware, requireRole(['MC']), asyncHandler(async (req, res) => {
  const confirm = req.body?.confirm;
  if (confirm !== true) {
    return res.status(400).json({ error: 'Confirmation required. Send {"confirm": true}.' });
  }
  const result = await db.clearAuditLogs();
  res.json({ ok: true, ...result });
}));

// ── CSV Import ───────────────────────────────────────────────────────────────
// POST /import/csv  { csvContent: "<raw CSV text>", section: "INVES" }
// MC role only. Skips rows whose mcCtrlNo already exists.
app.post('/import/csv', authMiddleware, requireRole(['MC']), asyncHandler(async (req, res) => {
  const { csvContent, section } = req.body || {};
  if (!csvContent) return res.status(400).json({ error: 'csvContent is required' });
  if (!section)    return res.status(400).json({ error: 'section is required' });

  // Parse CSV helpers
  function parseCSVLine(line) {
    const result = []; let cur = ''; let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) { result.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    result.push(cur.trim());
    return result;
  }

  const raw = csvContent.replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter(l => l.trim());
  const sectionUpper = section.toUpperCase();
  const headers = parseCSVLine(lines[0] || '').map((header) => header.toLowerCase());
  const hasReferralColumns = headers[8] === 'referred to' && headers[9] === 'date referred';
  const referralColumnCount = hasReferralColumns ? 2 : 0;

  // Collect rows matching the requested section
  const rows = lines
    .map(l => parseCSVLine(l))
    .filter(cols => cols.length > 2 && normalizeSection(cols[2].trim().toUpperCase()) === sectionUpper);

  // Get existing ctrl nos to skip duplicates
  const existing = await db.listRecords({ section });
  const existingSet = new Set(existing.map(r => r.mcCtrlNo).filter(Boolean));

  const inserted = []; const skipped = []; const errors = [];

  for (const cols of rows) {
    const mcCtrlNo       = cols[0]  || '';
    const sectionCtrlNo  = cols[1]  || '';
    const sec            = sectionUpper === 'PSMU' ? sectionUpper : (cols[2] || section);
    const dateReceived   = normalizeDate(cols[3]  || '');
    const subjectText    = cols[4]  || '';
    const fromValue      = cols[5]  || '';
    const targetDate     = normalizeDate(cols[6]  || '');
    const receivedBy     = cols[7]  || '';
    const referredTo     = hasReferralColumns ? (cols[8] || '') : '';
    const dateReferred   = hasReferralColumns ? normalizeDate(cols[9] || '') : '';
    const actionTaken    = cols[8 + referralColumnCount] || '';
    const remarks        = cols[9 + referralColumnCount] || '';
    const concernedUnits = cols[10 + referralColumnCount] || '';
    const dateSent       = normalizeDate(cols[11 + referralColumnCount] || '');

    if (!mcCtrlNo) { skipped.push(`(blank mcCtrlNo) ${subjectText.slice(0, 60)}`); continue; }
    if (existingSet.has(mcCtrlNo)) { skipped.push(`${mcCtrlNo} (already exists)`); continue; }

    try {
      const record = await db.createRecord({
        mcCtrlNo, sectionCtrlNo, section: sec,
        dateReceived, subjectText, subjectFileUrl: null,
        fromValue, fromType: 'USER',
        targetDate, targetDateMode: 'DATE',
        receivedBy, referredTo, dateReferred, actionTaken,
        remarks, concernedUnits, dateSent,
        createdBy: req.user.username, updatedBy: req.user.username,
      });
      await db.createAuditLog({
        recordId: record.id, action: 'CREATE', fieldName: null,
        oldValue: null, newValue: JSON.stringify(record),
        section: record.section, sectionCtrlNo: record.sectionCtrlNo, mcCtrlNo: record.mcCtrlNo,
        performedBy: req.user.username, ipAddress: req.ip, userAgent: req.get('user-agent'),
      });
      existingSet.add(mcCtrlNo);
      inserted.push(mcCtrlNo);
    } catch (err) {
      errors.push(`${mcCtrlNo}: ${err.message}`);
    }
  }

  res.json({
    ok: true,
    total: rows.length,
    inserted: inserted.length,
    skipped: skipped.length,
    errors: errors.length,
    insertedList: inserted,
    skippedList: skipped,
    errorList: errors,
  });
}));

// Export to CSV
app.post('/export/csv', authMiddleware, asyncHandler(async (req, res) => {
  const { section } = req.body;
  let recordFilter = {};
  if (req.user.role === 'SECTION') {
    const us = req.user.sections;
    if (us.length === 1) recordFilter = { section: us[0] };
    else if (us.length > 1) recordFilter = { sections: us };
  } else if (section) {
    recordFilter = { section };
  }
  const records = await db.listRecords(recordFilter);

  const headers = [
    'MC Ctrl No.', 'Section Ctrl No.', 'Section', 'Date Received', 'Subject',
    'From', 'Target Date', 'Received By', 'Referred to', 'Date Referred', 'Action Taken', 'Remarks',
    'Concerned Units', 'Date Sent', 'Attachments'
  ];

  const csvRows = [];
  csvRows.push(headers.join(','));

  records.forEach((row) => {
    const values = [
      row.mcCtrlNo, row.sectionCtrlNo, row.section, displayDate(row.dateReceived),
      row.subjectText, row.fromValue, displayDate(row.targetDate), row.receivedBy,
      row.referredTo, displayDate(row.dateReferred), row.actionTaken,
      coerceRemarksText(row.remarks), row.concernedUnits, displayDate(row.dateSent),
      row.attachments.map(file => file.name).join(' | '),
    ];
    csvRows.push(values.map(value => '"' + String(value ?? '').replace(/"/g, '""').replace(/^[=+@-]/, c => "'" + c) + '"').join(','));
  });

  const csvContent = csvRows.join('\n');
  res.setHeader('Content-Disposition', 'attachment; filename=records.csv');
  res.setHeader('Content-Type', 'text/csv');
  res.send(csvContent);
}));

app.get('/config/defaults', authMiddleware, (_req, res) => {
  res.json({ from: DEFAULT_FROM, receivedBy: DEFAULT_RECEIVED_BY });
});

// ── User Management (MC-only CRUD) ────────────────────────────────────────────

// GET /users/list — for login dropdowns (authenticated, no passwords exposed)
app.get('/users/list', authMiddleware, asyncHandler(async (_req, res) => {
  const rows = await db.listUsers();
  const users = rows
    .filter(security.enabled)
    .map((u) => ({
      id: u.id,
      label: u.section ? `${u.username} (${u.section})` : `${u.username} (${u.role})`,
      username: u.username,
      role: u.role,
      section: u.section || null,
    }));
  res.json({ users });
}));

// GET /users — full list for admin panel (MC only)
app.get('/users', authMiddleware, requireRole(['MC']), asyncHandler(async (_req, res) => {
  const users = await db.listUsers();
  const online = new Set(Array.from(io?.of('/').sockets.values() || [], socket => socket.user.id));
  res.json({ users: users.map(user => ({ ...user, online: online.has(user.id) })) });
}));

app.put(
  '/users/:id',
  authMiddleware,
  requireRole(['MC']),
  asyncHandler(async (req, res) => {
    const { username, role, section, isActive, password } = req.body;
    if (
      password !== undefined ||
      (role !== undefined && !['MC', 'SECTION', 'VIEWER'].includes(role)) ||
      (username !== undefined && (typeof username !== 'string' || !username.trim())) ||
      (isActive !== undefined && ![true, false, 0, 1].includes(isActive))
    )
      return res.status(400).json({ error: 'Invalid account update' });
    const id = Number(req.params.id);
    const result = await db.securityTransaction(async (q) => {
      const actor = await security.lockedUser(q, 'id', req.user.id);
      if (
        !security.enabled(actor) ||
        actor.role !== 'MC' ||
        actor.session_version !== req.user.session_version
      )
        return { error: 'Sign in again' };
      const target = await security.lockedUser(q, 'id', id);
      if (!target) return null;
      const name = username?.trim() ?? target.username;
      const nextRole = role ?? target.role;
      const nextSection = nextRole === 'SECTION' ? (section ?? target.section) : null;
      const statusOnly = isActive !== undefined &&
        username === undefined && role === undefined && section === undefined;
      if (nextRole === 'SECTION' && !statusOnly && !validAccountSection(nextSection))
        return { error: 'Section is required' };
      const enabled = isActive === undefined ? security.active(target) : Boolean(isActive);
      if (id === req.user.id && (!enabled || nextRole !== target.role))
        return { error: 'Cannot disable or change your own role' };
      const pending = nextRole === 'MC' && !target.totp_secret ? 1 : target.pending;
      await q(
        'UPDATE users SET username=?,role=?,section=?,isActive=?,pending=?,updatedAt=?,session_version=session_version+1 WHERE id=?',
        [name, nextRole, nextSection, enabled, pending, new Date().toISOString(), id],
      );
      await q('DELETE FROM account_codes WHERE user_id=?', [id]);
      await security.audit(
        q,
        req.user.username,
        name,
        `account updated (role ${target.role} to ${nextRole}, enabled ${enabled})`,
      );
      return { user: security.summary(await security.lockedUser(q, 'id', id)) };
    });
    if (!result || result.error)
      return res.status(result ? 400 : 404).json(result || { error: 'User not found' });
    disconnectUser(id);
    res.json(result);
  }),
);

// DELETE /users/:id — permanently remove user (MC only)
app.delete(
  '/users/:id',
  authMiddleware,
  requireRole(['MC']),
  asyncHandler(async (req, res) => {
    const target = await db.getUserById(Number(req.params.id));
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (target.username === req.user.username) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }
    await db.securityTransaction(async (q) => {
      const actor = await security.lockedUser(q, 'id', req.user.id);
      if (
        !security.enabled(actor) ||
        actor.role !== 'MC' ||
        actor.session_version !== req.user.session_version
      )
        throw Object.assign(new Error('Sign in again'), { status: 401 });
      await q('DELETE FROM account_codes WHERE user_id=?', [target.id]);
    await q('DELETE FROM login_challenges WHERE user_id=?', [target.id]);
      await q('DELETE FROM users WHERE id=?', [target.id]);
      await security.audit(q, req.user.username, target.username, 'account deleted');
    });
    disconnectUser(target.id);
    res.json({ ok: true });
  }),
);

// Older links must obey the same section restrictions as the record endpoint.
app.use('/uploads', authMiddleware, asyncHandler(async (req, res, next) => {
  if (req.user.role === 'SECTION') {
    const rows = await db.listRecords({ sections: req.user.sections });
    const allowed = rows.some(row => row.attachments.some(file => file.url === '/uploads' + req.path));
    if (!allowed) return res.status(403).json({ error: 'Forbidden' });
  }
  next();
}), express.static(uploadDir));

// Global Error Handler (must be last) 
app.use((err, req, res, next) => {
  console.error('Error:', err);
  
  // Multer file size error
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: `File too large. Maximum size is ${maxFileSizeMb}MB` });
  }
  
  // Multer file type error
  if (err.message?.includes('Only PDF and DOCX files are allowed')) {
    return res.status(400).json({ error: err.message });
  }
  
  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({ error: 'Invalid token' });
  }
  
  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({ error: 'Token expired' });
  }
  
  // Default error response
  const statusCode = err.statusCode || err.status || 500;
  const message = process.env.NODE_ENV === 'production' 
    ? 'Internal server error' 
    : err.message || 'Something went wrong';
  
  res.status(statusCode).json({ error: message });
});

// Initialize database and start server
let server;
let io;

function reportLaunchResult(result) {
  if (!live || !process.env.DMS_LAUNCH_PIPE) return;
  return new Promise(resolve => {
    const notice = require('node:net').connect(process.env.DMS_LAUNCH_PIPE);
    notice.once('connect', () => notice.end(result));
    // A watch restart may run after the launcher has closed its pipe.
    notice.on('error', () => {});
    notice.once('close', resolve);
  });
}

async function startServer() {
  const { host, origin, createListener } = transportOptions(process.env, __dirname);
  // Reserve the address before migrating data. Serve requests only after initialization.
  const starting = (req, res) => res.writeHead(503, { Connection: 'close' }).end();
  const listener = createListener?.(starting);
  const buildPath = process.env.DMS_BUILD_DIR || path.join(__dirname, '..', 'build');
  if (!live && ['zerotier', 'zerotier-http'].includes(process.env.DMS_NETWORK_MODE) && !fs.existsSync(path.join(buildPath, 'index.html'))) {
    throw new Error('Build the frontend with npm run build before starting ZeroTier deployment.');
  }
  const port = Number(process.env.PORT || 5000);
  const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)
    : ['http://localhost:3000', 'http://localhost:5000'];
  
  server = listener || require('node:http').createServer(starting);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  try {
    await initDb();
    fs.mkdirSync(uploadDir, { recursive: true });
    if (isSqlite) console.log('SQLite database:', config.sqlitePath);
    const demoUsers = process.env.NODE_ENV === 'development' && process.env.DMS_SEED_DEMO_USERS === 'true';
    if (process.env.NODE_ENV === 'test' || demoUsers) await seedUsers({ pending: demoUsers });
    else await retireDefaultPasswords();
  } catch (error) {
    server.close();
    throw error;
  }
  server.off('request', starting);
  server.on('request', app);

  // Serve React build files in production (after all API routes)
  const sendLiveIndex = live && require('../scripts/live-frontend')(app, express);
  const serveBuild = !live && fs.existsSync(buildPath);
  if (serveBuild) {
    app.use(
      express.static(buildPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-store');
          }
        },
      })
    );
  }
  if (live || serveBuild) {
    // Send all non-API requests to React app
    // NOTE: Express 5 (path-to-regexp) does not accept the legacy "*" route.
    // Use a regex catch-all instead.
    app.get(/.*/, (req, res, next) => {
      if (req.path.startsWith('/uploads/')) return next();
      if (req.path.startsWith('/auth/') || req.path.startsWith('/records') || req.path.startsWith('/users') || req.path.startsWith('/audit-logs') || req.path.startsWith('/control-numbers') || req.path.startsWith('/export') || req.path.startsWith('/config')) {
        return next();
      }
      res.setHeader('Cache-Control', 'no-store');
      if (live) return sendLiveIndex(req, res, next);
      res.sendFile(path.join(buildPath, 'index.html'));
    });
  }
  
  const boundPort = server.address().port;
  const launchUrl = startupUrl(host, boundPort, origin);
  console.log(`API listening on port ${boundPort} using ${isSqlite ? 'SQLite' : 'Postgres'}`);
  console.log(launchUrl ? `DMS URL: ${launchUrl}` : 'DMS URL unavailable. No ZeroTier IPv4 address matches the listener.');
  reportLaunchResult(launchUrl || 'NO_ZEROTIER_URL');

  // Initialize Socket.IO
  io = new Server(server, {
    allowRequest: (req, done) => {
      const restricted = process.env.DMS_NETWORK_MODE === 'zerotier-http';
      done(null, !restricted || !req.headers.origin || allowedOrigins.includes(req.headers.origin));
    },
    cors: {
      origin: allowedOrigins,
      credentials: true
    }
  });
  
  // Socket.IO authentication middleware
  io.use(async (socket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) {
      return next(new Error('Authentication required'));
    }
    
    try {
      const decoded = await verifiedSession(token);
      socket.user = decoded;
      next();
    } catch (err) {
      next(new Error(err.code === 'INVALID_SESSION' ? 'Invalid token' : 'Session check unavailable'));
    }
  });
  
  // Socket.IO connection handling
  io.on('connection', (socket) => {
    security.trackConnection(socket);
    socket.join('user:' + socket.user.id);
    trackEditors(socket);
    const check = () => verifiedSession(socket.handshake.auth.token).catch(error => {
      if (error.code === 'INVALID_SESSION') socket.disconnect(true);
    });
    const checkSession = setInterval(check, 15000);
    checkSession.unref();
    socket.once('disconnect', () => clearInterval(checkSession));
    check();
    console.log(`User connected: ${socket.user.username} (${socket.user.role})`);
    
    socket.on('disconnect', () => {
      console.log(`User disconnected: ${socket.user.username}`);
    });
  });
  
  return server;
}

// Only authenticated editors of the same record receive the presence list.
function trackEditors(socket) {
  let room;
  let generation = 0;
  function publish(key) {
    const ids = io.of('/').adapter.rooms.get(key);
    if (!ids) return;
    const names = Array.from(ids, id => io.of('/').sockets.get(id)?.user.username).filter(Boolean);
    io.to(key).emit('record_editors', { id: key.slice(5), names: [...new Set(names)] });
  }
  function leave() {
    generation++;
    if (!room) return;
    socket.leave(room);
    publish(room);
    room = null;
  }
  socket.on('disconnecting', leave);
  socket.on('editing', async id => {
    leave();
    if (!Number.isSafeInteger(id) || id < 1 || socket.user.role === 'VIEWER') return;
    const request = generation;
    try {
      const user = await verifiedSession(socket.handshake.auth.token);
      const record = await db.getRecord(id);
      if (!record || !socket.connected || generation !== request) return;
      if (user.role === 'SECTION' && !parseSections(user.section).map(normalizeSection).includes(normalizeSection(record.section))) return;
      room = 'edit:' + id;
      socket.join(room);
      publish(room);
    } catch (error) {
      if (error.code === 'INVALID_SESSION') socket.disconnect(true);
    }
  });
}

// ── Graceful Shutdown ────────────────────────────────────────────────────────
function gracefulShutdown(signal) {
  console.log(`\nReceived ${signal}. Shutting down gracefully…`);
  if (server) {
    io?.emit('server_shutdown');
    io?.disconnectSockets(true);
    server.close(async () => {
      console.log('HTTP server closed.');
      try {
        await db.closeDb();
        console.log('Database connection closed.');
      } catch (err) {
        console.error('Error closing database:', err);
      }
      process.exit(0);
    });
    // Force exit after 10 s if the server takes too long to drain
    setTimeout(() => {
      console.error('Forced shutdown after timeout.');
      process.exit(1);
    }, 10_000).unref();
  } else {
    process.exit(0);
  }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Only start server if not in test mode
if (process.env.NODE_ENV !== 'test') {
  startServer().then(() => {
    if (!process.argv.includes('--installed-host') || !process.send) return;
    process.on('message', message => {
      if (message === 'dms-host-stop') gracefulShutdown('launcher shutdown');
    });
    process.send('dms-host-ready');
  }).catch(async error => {
    console.error(error.code === 'EADDRINUSE'
      ? `The DMS cannot start because ${error.address}:${error.port} is in use. Stop the other listener or choose a different port.`
      : error.message);
    await reportLaunchResult('startup-failed');
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await db.closeDb();
    process.exitCode = 1;
  });
}

// Export for testing
module.exports = { app, server, io, startServer };
