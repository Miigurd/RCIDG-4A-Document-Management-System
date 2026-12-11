/**
 * Test Setup Configuration
 * Runs before all tests to configure the test environment
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dms-test-'));
process.env.SQLITE_PATH = path.join(directory, 'test.sqlite');
process.env.UPLOAD_DIR = path.join(directory, 'uploads');

afterAll(async () => {
  await require('../lib/db').db.closeDb();
  fs.rmSync(directory, { recursive: true, force: true });
});

// Set test environment variables
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-key-for-testing-only';
process.env.DMS_TOTP_KEY = require('node:crypto').randomBytes(32).toString('base64');
process.env.PORT = '0';
process.env.DB_MODE = 'sqlite';
process.env.ALLOWED_ORIGINS = 'http://localhost:3000';

// Increase timeout for database operations
jest.setTimeout(10000);

// Mock console methods to reduce test output noise
global.console = {
  ...console,
  log: jest.fn(),
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  // Keep error for debugging
  error: console.error,
};
