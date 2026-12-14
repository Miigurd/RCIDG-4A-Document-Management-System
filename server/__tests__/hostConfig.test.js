const fs = require('node:fs');
const { loadHostConfig } = require('../lib/hostConfig');

test.each(['restore', 'upgrade'])('%s refuses a missing database before SQLite creates it', async mode => {
  process.env.DMS_DATA_MODE = mode;
  try {
    await jest.isolateModulesAsync(async () => {
      const { initDb } = require('../lib/db');
      await expect(initDb()).rejects.toThrow(/existing SQLite database/);
      expect(fs.existsSync(process.env.SQLITE_PATH)).toBe(false);
    });
  } finally {
    delete process.env.DMS_DATA_MODE;
  }
});

test('the public office profile contains only the validated ID and display name', () => {
  process.env.DMS_OFFICE_ID = 'batangas';
  try {
    expect(loadHostConfig().office).toEqual({ officeId: 'batangas', displayName: 'CIDG Batangas' });
    process.env.DMS_OFFICE_ID = 'unknown';
    expect(loadHostConfig).toThrow(/DMS_OFFICE_ID/);
  } finally {
    delete process.env.DMS_OFFICE_ID;
  }
});
