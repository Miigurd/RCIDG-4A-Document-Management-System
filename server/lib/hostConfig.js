const path = require('node:path');
const { applyNetworkMode } = require('./transport');

const serverDir = path.resolve(__dirname, '..');
const offices = {
  batangas: 'CIDG Batangas',
  cavite: 'CIDG Cavite',
  laguna: 'CIDG Laguna',
  quezon: 'CIDG Quezon',
  rizal: 'CIDG Rizal',
};

function storageSettings(env) {
  const mode = env.DMS_DATA_MODE || '';
  if (mode && !['fresh', 'restore', 'upgrade'].includes(mode)) {
    throw new Error('DMS_DATA_MODE must be fresh, restore or upgrade.');
  }
  return {
    sqlitePath: path.resolve(serverDir, env.SQLITE_PATH || './data/dms.sqlite'),
    uploadDir: path.resolve(serverDir, env.UPLOAD_DIR || './uploads'),
    requireExisting: mode === 'restore' || mode === 'upgrade',
  };
}

function loadHostConfig() {
  const env = process.env;
  if (env.NODE_ENV !== 'test') {
    require('dotenv').config({ path: path.join(serverDir, '.env'), quiet: true });
  }
  applyNetworkMode(env, process.argv);
  const officeId = env.DMS_OFFICE_ID || null;
  const httpHost = env.DMS_NETWORK_MODE === 'zerotier-http';
  if ((officeId || httpHost) && !Object.hasOwn(offices, officeId)) {
    throw new Error('Set DMS_OFFICE_ID to one of ' + Object.keys(offices).join(', ') + '.');
  }
  if (httpHost && (!env.DB_MODE || env.DB_MODE === 'sqlite') && !env.DMS_DATA_MODE) {
    throw new Error('Set DMS_DATA_MODE to fresh, restore or upgrade for SQLite.');
  }
  if (env.NODE_ENV === 'production' && (!env.JWT_SECRET?.trim() || env.JWT_SECRET === 'change-me')) {
    throw new Error('Set JWT_SECRET before running in production.');
  }
  require('./totp').encryptionKey();
  return {
    ...storageSettings(env),
    office: { officeId, displayName: offices[officeId] || 'RCIDG 4A' },
    owner: env.DMS_SYSTEM_OWNER?.trim().toLowerCase(),
    officers: (env.DMS_RECOVERY_OFFICERS || '').split(',').map(name => name.trim().toLowerCase()).filter(Boolean),
  };
}

module.exports = { loadHostConfig, storageSettings, offices };
